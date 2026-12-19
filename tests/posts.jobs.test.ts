import { describe, expect, it, vi } from "vitest";
import { maybeCreatePostJobs } from "../src/handlers/posts.js";

describe("maybeCreatePostJobs", () => {
  it("only creates the summary job when no summary is supplied", async () => {
    const createSummaryJob = vi.fn().mockResolvedValue({ jobId: "summary-job" });

    const result = await maybeCreatePostJobs({
      content: [{ header: "Intro", content: "Some content" }],
      createSummaryJob
    });

    expect(createSummaryJob).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      summaryJobId: "summary-job",
      grammerJobId: null
    });
  });

  it("skips summary job creation when summary text already exists", async () => {
    const createSummaryJob = vi.fn().mockResolvedValue({ jobId: "summary-job" });

    const result = await maybeCreatePostJobs({
      content: [{ header: "Intro", content: "Some content" }],
      summary: "Existing summary",
      createSummaryJob
    });

    expect(createSummaryJob).not.toHaveBeenCalled();
    expect(result).toEqual({
      summaryJobId: null,
      grammerJobId: null
    });
  });
});
