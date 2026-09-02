import { describe, expect, it } from "vitest";
import { WorkerThreadsClient } from "../worker/threads.js";
import { createTestWorker } from "./helpers/worker.js";

// Stub out the real Threads client for one processJob() call and capture
// what it was asked to publish, so a test can assert on the mediaUrl and
// hashtags a job actually sends rather than what the live draft currently
// holds.
async function captureProcessJob(w: ReturnType<typeof createTestWorker>, jobId: string) {
  const calls: Array<{ segments: string[]; mediaUrl?: string; hashtags?: string }> = [];
  const original = WorkerThreadsClient.prototype.publishThread;
  WorkerThreadsClient.prototype.publishThread = async (_accessToken: string, segments: string[], mediaUrl?: string, topicTag?: string) => {
    calls.push({ segments, mediaUrl, hashtags: topicTag });
    return { postId: "sim-post", permalink: "https://threads.net/sim-post" };
  };
  try {
    await w.app.processJob(jobId);
  } finally {
    WorkerThreadsClient.prototype.publishThread = original;
  }
  return calls;
}

describe("publish job content snapshot", () => {
  it("enqueueJob captures the draft's hashtags and resolved media URL into the job row", async () => {
    const w = createTestWorker({ MEDIA_BASE_URL: "https://media.test" });
    w.db.exec(`INSERT INTO drafts (id, title, body, hashtags, generation_detail, approved_at, approved_by, created_at, updated_at)
               VALUES ('d1', 'T', 'body text', '#threads #cosmic', 'orbit-handoff:cosmic', '2026-09-02T00:00:00.000Z', 'ryan', 't', 't')`);

    await w.postForm("/drafts/d1/publish-now", {});

    const job = await w.db
      .prepare("SELECT hashtags_snapshot, media_url_snapshot FROM publish_jobs WHERE draft_id = 'd1'")
      .first<{ hashtags_snapshot: string; media_url_snapshot: string }>();
    expect(job?.hashtags_snapshot).toBe("#threads #cosmic");
    expect(job?.media_url_snapshot).toBe("https://media.test/cosmic.mp4");
  });

  it("editing the draft after enqueue does not change what processJob publishes", async () => {
    const w = createTestWorker({ MEDIA_BASE_URL: "https://media.test", DRY_RUN_MODE: "false" });
    w.db.exec(`INSERT INTO connections (id, provider, account_id, account_name, access_token, refresh_token, scopes, metadata_json, created_at, updated_at)
               VALUES ('c1', 'threads', 'acct', 'Acct', 'tok123', '', '', '{}', 't', 't')`);
    w.db.exec(`INSERT INTO drafts (id, title, body, hashtags, generation_detail, approved_at, approved_by, created_at, updated_at)
               VALUES ('d1', 'T', 'original body', '#original', 'orbit-handoff:cosmic', '2026-09-02T00:00:00.000Z', 'ryan', 't', 't')`);

    await w.postForm("/drafts/d1/publish-now", {});
    const jobId = (await w.db.prepare("SELECT id FROM publish_jobs WHERE draft_id = 'd1'").first<{ id: string }>())?.id as string;

    // Edit the draft after it is already queued. This revokes approval (the
    // already-queued job is unaffected) and changes both the hashtags and the
    // clip its generationDetail resolves to.
    w.db.exec(`UPDATE drafts SET hashtags = '#edited', generation_detail = 'orbit-handoff:fire' WHERE id = 'd1'`);

    const calls = await captureProcessJob(w, jobId);

    expect(calls).toHaveLength(1);
    expect(calls[0].hashtags).toBe("#original");
    expect(calls[0].mediaUrl).toBe("https://media.test/cosmic.mp4");
  });

  it("a job row with NULL snapshots (predating migration 0010) falls back to the live draft", async () => {
    const w = createTestWorker({ MEDIA_BASE_URL: "https://media.test", DRY_RUN_MODE: "false" });
    w.db.exec(`INSERT INTO connections (id, provider, account_id, account_name, access_token, refresh_token, scopes, metadata_json, created_at, updated_at)
               VALUES ('c1', 'threads', 'acct', 'Acct', 'tok123', '', '', '{}', 't', 't')`);
    w.db.exec(`INSERT INTO drafts (id, title, body, hashtags, generation_detail, approved_at, approved_by, created_at, updated_at)
               VALUES ('d2', 'T', 'live body', '#live', 'orbit-handoff:fire', '2026-09-02T00:00:00.000Z', 'ryan', 't', 't')`);
    // Simulate a job row created before migration 0010 shipped: no snapshot
    // columns were ever set on it, so they are NULL.
    w.db.exec(`INSERT INTO publish_jobs (id, draft_id, content_snapshot, segments_json, status, mode, created_at, updated_at)
               VALUES ('j_legacy', 'd2', 'live body', '["live body"]', 'queued', 'manual', 't', 't')`);

    const calls = await captureProcessJob(w, "j_legacy");

    expect(calls).toHaveLength(1);
    expect(calls[0].hashtags).toBe("#live");
    expect(calls[0].mediaUrl).toBe("https://media.test/fire.mp4");
  });
});
