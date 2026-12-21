import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from "aws-lambda";
import type { Post } from "../db/entities.js";
import { postCards, createPost, updatePost, deletePost, findPost, visitPost, hydrateSeries, sortRecords } from "../db/posts.js";
import { requireAuth } from "../utils/auth.js";
import { assertObjectId } from "../utils/ids.js";
import { handle, HttpError, json, parseJsonBody, pathParam, queryNumber } from "../utils/http.js";

import { createSummaryJob as createSummaryJobHandler } from "./summary.js";
import { createPostSchema, updatePostSchema, updatePostStatusSchema } from "../validation/post.js";

const allowedSort = new Set(["createdAt", "title", "visited", "liked", "postType"]);
type PostContentSection = { id?: string | null; _id?: unknown; header?: string | null; content?: string | null };

function buildSummaryContent(content: PostContentSection[] | undefined): string {
  return (content ?? [])
    .map((section) => {
      const parts = [section.header, section.content]
        .filter((part): part is string => typeof part === "string" && part.trim().length > 0);
      return parts.join("\n");
    })
    .filter((segment) => segment.trim().length > 0)
    .join("\n\n");
}

export async function maybeCreatePostJobs({
  content, summary, createSummaryJob = createSummaryJobHandler
}: {
  content?: PostContentSection[];
  summary?: string;
  createSummaryJob?: typeof createSummaryJobHandler;
}) {
  const text = buildSummaryContent(content);
  // A background job failure must not turn an already saved post into a failed save.
  const job = summary?.trim() || !text.trim() ? null : await createSummaryJob(text).catch(() => null);
  return { summaryJobId: job?.jobId ?? null, grammerJobId: null };
}

export async function list(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  return handle(async () => {
    const page = queryNumber(event.queryStringParameters?.page, 1, 1, 100000);
    const limit = queryNumber(event.queryStringParameters?.limit, 10, 1, 50);
    const search = event.queryStringParameters?.search?.trim();
    const expanded = event.queryStringParameters?.expanded === "true";
    const status = event.queryStringParameters?.status?.trim();
    const sortBy = event.queryStringParameters?.sortBy ?? "createdAt";
    const admin = event.queryStringParameters?.admin === "true";
    if (admin) requireAuth(event);
    const category = event.queryStringParameters?.postType;
    const items = (await postCards(admin ? status : "published")).filter(post => {
      if (category && post.postType !== category) return false;
      if (admin && search) {
        return [post.title, post.gist, post.postType, ...post.searchBy].some(value =>
          value?.toLowerCase().includes(search.toLowerCase()));
      }
      if (search && !post.searchBy.some(tag => tag.toLowerCase().includes(search.toLowerCase()))) return false;
      if (!expanded && post.series?.seriesId && post.series.part !== 1) return false;
      if (status === "published" && (post.status ?? "published") !== "published") return false;
      if ((status === "draft" || status === "archived") && post.status !== status) return false;
      return true;
    });
    sortRecords(items, (allowedSort.has(sortBy) ? sortBy : "createdAt") as keyof Post, event.queryStringParameters?.sortOrder === "asc");
    const total = items.length;
    const result = items.slice((page - 1) * limit, page * limit);
    // Only cache explicitly public lists. Admin requests always re-query the index.
    const cache = !admin && status === "published" ? "public, max-age=15" : "no-store";
    return json(200, {
      items: admin ? result : await hydrateSeries(result),
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
      expanded
    }, { "Cache-Control": cache });
  });
}

export async function get(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  return handle(async () => {
    const postId = assertObjectId(pathParam(event, "postId"), "postId");
    const admin = event.queryStringParameters?.admin === "true";
    if (admin) requireAuth(event);
    const post = admin ? await findPost(postId) : await visitPost(postId);
    if (!post) throw new HttpError(404, "Post not found.");

    const [hydratedPost] = await hydrateSeries([post]);
    return json(200, hydratedPost ?? post, { "Cache-Control": "private, no-store" });
  });
}

export async function create(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  return handle(async () => {
    requireAuth(event);
    const body = parseJsonBody(event, createPostSchema);
    const { summary, ...postPayload } = body;
    const post = await createPost(postPayload);
    const [hydratedPost] = await hydrateSeries([post]);
    const jobResponse = await maybeCreatePostJobs({
      content: post.content,
      summary
    });

    return json(201, {
      ...(hydratedPost ?? post),
      ...jobResponse
    });
  });
}

export async function update(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  return handle(async () => {
    requireAuth(event);
    const postId = assertObjectId(pathParam(event, "postId"), "postId");
    const body = parseJsonBody(event, updatePostSchema);
    const { summary, aiRequired, ...postPayload } = body;
    const post = await updatePost(postId, postPayload);


    const [hydratedPost] = await hydrateSeries([post]);
    
    const jobResponse = aiRequired ? await maybeCreatePostJobs({
      content: post.content,
      summary
    }) : {};

    return json(200, {
      ...(hydratedPost ?? post),
      ...jobResponse
    });
  });
}

export async function updateStatus(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  return handle(async () => {
    requireAuth(event);
    const postId = assertObjectId(pathParam(event, "postId"), "postId");
    const body = parseJsonBody(event, updatePostStatusSchema);
    const post = await updatePost(postId, { status: body.status });


    const [hydratedPost] = await hydrateSeries([post]);
    return json(200, hydratedPost ?? post);
  });
}

export async function remove(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
  return handle(async () => {
    requireAuth(event);
    const postId = assertObjectId(pathParam(event, "postId"), "postId");
    await deletePost(postId);


    return json(200, { deleted: true, id: postId });
  });
}
