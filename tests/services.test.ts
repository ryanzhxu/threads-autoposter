import { describe, expect, it, vi } from "vitest";
import { createDatabase } from "../src/db/database.js";
import { initializeSchema } from "../src/db/schema.js";
import { completeThreadsOAuth, validateOAuthState } from "../src/lib/oauth.js";
import { DraftService } from "../src/services/draft-service.js";
import { QueueService } from "../src/services/queue-service.js";
import { ScheduleService } from "../src/services/schedule-service.js";
import { SettingsService } from "../src/services/settings-service.js";
import { runWorkerTick } from "../src/services/worker-service.js";

function createServices(threads = { publishThread: vi.fn(async () => ({ postId: "post-1", permalink: "https://threads.test/post-1" })) }) {
  const database = createDatabase(":memory:");
  initializeSchema(database);
  const drafts = new DraftService(database);
  const schedules = new ScheduleService(database);
  const settings = new SettingsService(database);
  const queue = new QueueService(drafts, schedules, settings, threads, database);

  return { database, drafts, schedules, settings, queue, threads };
}

describe("schedule and queue behavior", () => {
  it("enqueues a due one-time schedule and deactivates it", () => {
    const { drafts, schedules, queue } = createServices();
    const draft = drafts.saveDraft({ body: "A scheduled post" });
    const schedule = schedules.createSchedule({
      draftId: draft.id,
      label: "Launch",
      scheduleType: "once",
      runAt: "2026-06-01T09:00:00.000Z",
      timeZone: "America/Vancouver",
      autoPublish: true
    });

    expect(queue.enqueueDueSchedules("2026-06-01T10:00:00.000Z")).toBe(1);
    expect(schedules.getSchedule(schedule.id)?.isActive).toBe(false);
    expect(queue.listRecentJobs(1)[0]?.status).toBe("queued");
  });

  it("processes a manual job in dry-run mode without calling Threads", async () => {
    const { drafts, queue, threads } = createServices();
    const draft = drafts.saveDraft({ body: "A manual post" });
    const job = queue.enqueueManualDraft(draft.id);

    expect(await queue.processQueue()).toBe(1);
    expect(queue.getJob(job.id)).toMatchObject({
      status: "simulated",
      providerPostId: expect.stringMatching(/^sim-/),
      errorMessage: "Dry-run mode is enabled. No live post was sent."
    });
    expect(threads.publishThread).not.toHaveBeenCalled();
  });

  it("publishes a connected manual job and records the provider result", async () => {
    const { drafts, settings, queue, threads } = createServices();
    settings.saveSettings({ ...settings.getSettings(), dryRunMode: false });
    settings.saveThreadsConnection({
      accountId: "account-1",
      accountName: "tester",
      accessToken: "access-token",
      scopes: "threads_basic,threads_content_publish"
    });
    const draft = drafts.saveDraft({ body: "First segment\n\nSecond segment" });
    const job = queue.enqueueManualDraft(draft.id);

    expect(await queue.processQueue()).toBe(1);
    expect(threads.publishThread).toHaveBeenCalledWith("access-token", ["First segment\n\nSecond segment"]);
    expect(queue.getJob(job.id)).toMatchObject({
      status: "published",
      providerPostId: "post-1",
      publishedUrl: "https://threads.test/post-1",
      errorMessage: ""
    });
  });

  it("holds a scheduled job when auto-publish is disabled", async () => {
    const { drafts, schedules, settings, queue, threads } = createServices();
    settings.saveSettings({ ...settings.getSettings(), dryRunMode: false });
    settings.saveThreadsConnection({
      accountId: "account-1",
      accountName: "tester",
      accessToken: "access-token",
      scopes: "threads_basic,threads_content_publish"
    });
    const draft = drafts.saveDraft({ body: "Needs approval" });
    schedules.createSchedule({
      draftId: draft.id,
      label: "Review first",
      scheduleType: "once",
      runAt: "2026-06-01T09:00:00.000Z",
      timeZone: "America/Vancouver",
      autoPublish: false
    });
    queue.enqueueDueSchedules("2026-06-01T10:00:00.000Z");

    expect(await queue.processQueue()).toBe(1);
    expect(threads.publishThread).not.toHaveBeenCalled();
    expect(queue.listRecentJobs(1)[0]).toMatchObject({
      status: "simulated",
      errorMessage: "Schedule fired, but auto-publish is disabled for this schedule."
    });
  });

  it("marks the job failed when Threads publishing rejects", async () => {
    const threads = { publishThread: vi.fn(async () => Promise.reject(new Error("provider unavailable"))) };
    const { drafts, settings, queue } = createServices(threads);
    settings.saveSettings({ ...settings.getSettings(), dryRunMode: false });
    settings.saveThreadsConnection({
      accountId: "account-1",
      accountName: "tester",
      accessToken: "access-token",
      scopes: "threads_basic,threads_content_publish"
    });
    const draft = drafts.saveDraft({ body: "A live post" });
    const job = queue.enqueueManualDraft(draft.id);

    expect(await queue.processQueue()).toBe(1);
    expect(queue.getJob(job.id)).toMatchObject({
      status: "failed",
      errorMessage: "provider unavailable"
    });
  });

  it("uses injected clock and id seams for deterministic job records", async () => {
    const { database, drafts, schedules, settings, threads } = createServices();
    const fixedDate = new Date("2026-06-01T10:00:00.000Z");
    const queue = new QueueService(drafts, schedules, settings, threads, database, undefined, () => fixedDate, () => "job-fixed");
    const draft = drafts.saveDraft({ body: "Deterministic post" });

    const job = queue.enqueueManualDraft(draft.id);

    expect(job.id).toBe("job-fixed");
    await queue.processQueue();
    expect(queue.getJob(job.id)?.finishedAt).toBe(fixedDate.toISOString());
  });

  it("runs the due-schedule and queue phases through one worker tick", async () => {
    const phases: string[] = [];
    const queue = {
      enqueueDueSchedules(nowIso?: string) {
        phases.push(`enqueue:${nowIso}`);
        return 0;
      },
      async processQueue() {
        phases.push("process");
        return 0;
      }
    };

    await runWorkerTick(queue, "2026-06-01T10:00:00.000Z");
    expect(phases).toEqual(["enqueue:2026-06-01T10:00:00.000Z", "process"]);
  });
});

describe("Threads OAuth state", () => {
  it("accepts the state cookie when it matches the callback", () => {
    expect(() => validateOAuthState("state-123", "state-123")).not.toThrow();
  });

  it("rejects missing or mismatched callback state", () => {
    expect(() => validateOAuthState(undefined, "state-123")).toThrow("Invalid OAuth state");
    expect(() => validateOAuthState("state-123", "other-state")).toThrow("Invalid OAuth state");
  });

  it("exchanges a valid callback and stores the connected profile", async () => {
    const calls: string[] = [];
    const threads = {
      async exchangeCode(code: string) {
        calls.push(`exchange:${code}`);
        return { access_token: "token-123" };
      },
      async getProfile(accessToken: string) {
        calls.push(`profile:${accessToken}`);
        return { id: "user-1", username: "tester", name: "Test User" };
      }
    };
    const connections = {
      saveThreadsConnection: vi.fn(() => calls.push("save"))
    };

    await completeThreadsOAuth(
      {
        code: "code-123",
        expectedState: "state-123",
        receivedState: "state-123",
        scopes: "threads_basic,threads_content_publish"
      },
      threads,
      connections
    );

    expect(calls).toEqual(["exchange:code-123", "profile:token-123", "save"]);
    expect(connections.saveThreadsConnection).toHaveBeenCalledWith({
      accountId: "user-1",
      accountName: "tester",
      accessToken: "token-123",
      scopes: "threads_basic,threads_content_publish",
      metadata: { id: "user-1", username: "tester", name: "Test User" }
    });
  });
});
