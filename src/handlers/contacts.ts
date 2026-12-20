import type { APIGatewayProxyEventV2 } from "aws-lambda";
import { TransactWriteCommand } from "@aws-sdk/lib-dynamodb";
import { z } from "zod";
import { conditional, deleteItem, getDocumentClient, putItem, queryItems, table, updateItem } from "../db/dynamodb.js";
import { requireAuth } from "../utils/auth.js";
import { handle, HttpError, json, parseJsonBody } from "../utils/http.js";
import { newId } from "../utils/ids.js";

const phone = z.string().regex(/^\+[1-9]\d{6,14}$/);
const contact = z.object({ name: z.string().trim().min(1).max(100), phone });
const noCache = { "Cache-Control": "private, no-store" };

export function contacts(event: APIGatewayProxyEventV2) {
  return handle(async () => {
    const ownerId = requireAuth(event).sub;
    const method = event.requestContext.http.method;
    const TableName = table("CONTACTS");
    if (method === "GET") {
      const items = await queryItems<{ id: string; name: string; phone: string }>({
        TableName, KeyConditionExpression: "ownerId = :owner", ExpressionAttributeValues: { ":owner": ownerId }
      });
      return json(200, { ownerId, items }, noCache);
    }
    if (method === "DELETE") {
      const data = parseJsonBody(event, z.object({ phone }));
      await deleteItem("CONTACTS", { ownerId, phone: data.phone });
      return json(200, { removed: true }, noCache);
    }
    try {
      if (method === "POST") {
        const item = { ...parseJsonBody(event, contact), ownerId, id: newId() };
        await putItem("CONTACTS", item, "phone");
        return json(201, item, noCache);
      }
      const { previousPhone, ...data } = parseJsonBody(event, contact.extend({ previousPhone: phone }));
      const Key = { ownerId, phone: previousPhone };
      if (previousPhone === data.phone) {
        const item = await updateItem<Record<string, unknown>>("CONTACTS", Key, { name: data.name });
        return json(200, item, noCache);
      }
      // A changed number starts with fresh sharing history.
      const item = { ...data, ownerId, id: newId() };
      await getDocumentClient().send(new TransactWriteCommand({ TransactItems: [
        { Delete: { TableName, Key, ConditionExpression: "attribute_exists(phone)" } },
        { Put: { TableName, Item: item, ConditionExpression: "attribute_not_exists(phone)" } }
      ] }));
      return json(200, item, noCache);
    } catch (error) {
      if (conditional(error) || (error instanceof Error && error.name === "TransactionCanceledException")) {
        throw new HttpError(409, "Number already exists or contact changed.");
      }
      throw error;
    }
  });
}
