import { randomUUID } from "node:crypto";
import express from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { GeminiService } from "../services/gemini-service.js";
import { QueueService } from "../services/queue-service.js";
import { ScheduleService } from "../services/schedule-service.js";
import { SettingsService } from "../services/settings-service.js";
import { ThreadsService } from "../services/threads-service.js";
import { DraftService } from "../services/draft-service.js";
import {
  renderDashboardPage,
  renderDraftsPage,
  renderHistoryPage,
  renderPage,
  renderSchedulesPage,
  renderSettingsPage
} from "../views/render.js";

const drafts = new DraftService();
const settings = new SettingsService();
const schedules = new ScheduleService();
const gemini = new GeminiService();
const queue = new QueueService();
const threads = new ThreadsService();

const draftGenerationJsonSchema = z
  .object({
    topic: z.string().optional(),
    sourceUrl: z.string().optional(),
    audience: z.string().optional(),
    tone: z.string().optional(),
    notes: z.string().optional()
  })
  .strict();

function getFlash(req: express.Request): string | undefined {
  const flash = req.query.flash;
  return typeof flash === "string" ? flash : undefined;
}

function redirectWithFlash(res: express.Response, path: string, flash: string): void {
  const url = new URL(path, env.APP_URL);
  url.searchParams.set("flash", flash);
  res.redirect(`${url.pathname}${url.search}`);
}

function threadsOauthCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: env.isAppUrlHttps,
    maxAge: 10 * 60 * 1000
  };
}

function respondToThreadsCallback(res: express.Response, message: string): void {
  res.status(200).json({
    ok: true,
    message
  });
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function parseDraftGenerationInput(req: express.Request): {
  topic: string;
  sourceUrl: string;
  audience: string;
  tone: string;
  notes: string;
} {
  const jsonInput = asString(req.body.inputJson).trim();
  if (!jsonInput) {
    return {
      topic: asString(req.body.topic),
      sourceUrl: asString(req.body.sourceUrl),
      audience: asString(req.body.audience),
      tone: asString(req.body.tone),
      notes: asString(req.body.notes)
    };
  }

  const parsedJson = JSON.parse(jsonInput) as unknown;
  const parsed = draftGenerationJsonSchema.parse(parsedJson);
  return {
    topic: parsed.topic ?? "",
    sourceUrl: parsed.sourceUrl ?? "",
    audience: parsed.audience ?? "",
    tone: parsed.tone ?? "",
    notes: parsed.notes ?? ""
  };
}

export const webRouter = express.Router();

webRouter.get("/", (_req, res) => {
  res.send(
    renderDashboardPage({
      drafts: drafts.listDrafts(),
      schedules: schedules.listSchedules(),
      jobs: queue.listRecentJobs(6),
      dryRunMode: settings.getSettings().dryRunMode,
      isConnected: Boolean(settings.getThreadsConnection()?.accessToken)
    })
  );
});

webRouter.get("/drafts", (req, res) => {
  const draftId = typeof req.query.draftId === "string" ? req.query.draftId : "";
  res.send(
    renderDraftsPage({
      drafts: drafts.listDrafts(),
      selectedDraft: draftId ? drafts.getDraft(draftId) : null,
      settings: settings.getSettings(),
      flash: getFlash(req)
    })
  );
});

webRouter.post("/drafts/generate", async (req, res) => {
  try {
    const generationInput = parseDraftGenerationInput(req);
    const result = await gemini.generateDraft({
      topic: generationInput.topic,
      sourceUrl: generationInput.sourceUrl,
      audience: generationInput.audience,
      tone: generationInput.tone,
      notes: generationInput.notes,
      settings: settings.getSettings()
    });

    const draft = drafts.saveDraft({
      title: result.title,
      prompt: result.prompt,
      body: result.body,
      hashtags: result.hashtags,
      sourceUrl: generationInput.sourceUrl,
      audience: generationInput.audience,
      tone: generationInput.tone,
      notes: generationInput.notes,
      generationMode: result.generationMode,
      generationDetail: result.generationDetail,
      status: "ready"
    });

    redirectWithFlash(res, `/drafts?draftId=${draft.id}`, "Draft generated.");
  } catch (error) {
    const message = error instanceof SyntaxError || error instanceof z.ZodError ? `Invalid JSON: ${String(error.message)}` : String(error);
    res.status(500).send(
      renderPage({
        title: "Generation error",
        active: "/drafts",
        body: `<section class="card"><h2>Generation failed</h2><p>${message}</p><p><a class="button secondary" href="/drafts">Back to drafts</a></p></section>`
      })
    );
  }
});

webRouter.post("/drafts/save", (req, res) => {
  const draft = drafts.saveDraft({
    id: asString(req.body.id) || undefined,
    title: asString(req.body.title),
    prompt: asString(req.body.prompt),
    body: asString(req.body.body),
    hashtags: asString(req.body.hashtags),
    sourceUrl: asString(req.body.sourceUrl),
    audience: asString(req.body.audience),
    tone: asString(req.body.tone),
    notes: asString(req.body.notes),
    status: asString(req.body.body).trim() ? "ready" : "draft"
  });

  redirectWithFlash(res, `/drafts?draftId=${draft.id}`, "Draft saved.");
});

webRouter.post("/drafts/:id/delete", (req, res) => {
  drafts.deleteDraft(req.params.id);
  redirectWithFlash(res, "/drafts", "Draft deleted.");
});

webRouter.post("/drafts/:id/publish-now", async (req, res) => {
  try {
    queue.enqueueManualDraft(req.params.id);
    await queue.processQueue();
    redirectWithFlash(res, "/history", "Publish job queued.");
  } catch (error) {
    redirectWithFlash(res, `/drafts?draftId=${req.params.id}`, `Publish failed: ${String(error)}`);
  }
});

webRouter.get("/schedules", (req, res) => {
  res.send(
    renderSchedulesPage({
      drafts: drafts.listDrafts(),
      schedules: schedules.listSchedules(),
      defaultTimeZone: env.DEFAULT_TIME_ZONE,
      flash: getFlash(req)
    })
  );
});

webRouter.post("/schedules", (req, res) => {
  try {
    schedules.createSchedule({
      draftId: asString(req.body.draftId),
      label: asString(req.body.label),
      scheduleType: asString(req.body.scheduleType) as "once" | "daily" | "weekdays" | "weekly",
      runAt: asString(req.body.runAt) ? new Date(asString(req.body.runAt)).toISOString() : null,
      weekdays: asString(req.body.weekdays),
      timeOfDay: asString(req.body.timeOfDay),
      timeZone: asString(req.body.timeZone) || env.DEFAULT_TIME_ZONE,
      autoPublish: Boolean(req.body.autoPublish)
    });
    redirectWithFlash(res, "/schedules", "Schedule created.");
  } catch (error) {
    redirectWithFlash(res, "/schedules", `Could not save schedule: ${String(error)}`);
  }
});

webRouter.post("/schedules/:id/delete", (req, res) => {
  schedules.deleteSchedule(req.params.id);
  redirectWithFlash(res, "/schedules", "Schedule deleted.");
});

webRouter.get("/history", (req, res) => {
  res.send(renderHistoryPage({ jobs: queue.listRecentJobs(50), flash: getFlash(req) }));
});

webRouter.get("/settings", (req, res) => {
  const connection = settings.getThreadsConnection();
  res.send(
    renderSettingsPage({
      settings: settings.getSettings(),
      connectionLabel: connection?.accountName || connection?.accountId || "Not connected",
      hasThreadsEnv: env.hasThreadsAppConfig,
      hasGeminiEnv: env.hasGeminiConfig,
      flash: getFlash(req)
    })
  );
});

webRouter.post("/settings", (req, res) => {
  settings.saveSettings({
    brandName: asString(req.body.brandName),
    brandVoice: asString(req.body.brandVoice),
    defaultAudience: asString(req.body.defaultAudience),
    defaultTone: asString(req.body.defaultTone),
    websiteUrl: asString(req.body.websiteUrl),
    callToAction: asString(req.body.callToAction),
    signature: asString(req.body.signature),
    postingGoals: asString(req.body.postingGoals),
    dryRunMode: Boolean(req.body.dryRunMode)
  });
  redirectWithFlash(res, "/settings", "Settings saved.");
});

webRouter.get("/auth/threads/start", (_req, res) => {
  try {
    const state = randomUUID();
    const authUrl = threads.buildAuthUrl(state);
    res.cookie("threads_oauth_state", state, threadsOauthCookieOptions());
    res.redirect(authUrl);
  } catch (error) {
    redirectWithFlash(res, "/settings", `Cannot start Threads auth: ${String(error)}`);
  }
});

webRouter.get("/auth/threads/callback", async (req, res) => {
  try {
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const state = typeof req.query.state === "string" ? req.query.state : "";

    if (!code) {
      throw new Error("Missing code");
    }
    if (!state || state !== req.cookies?.threads_oauth_state) {
      throw new Error("Invalid OAuth state");
    }

    const token = await threads.exchangeCode(code);
    const profile = await threads.getProfile(token.access_token);

    settings.saveThreadsConnection({
      accountId: profile.id,
      accountName: profile.username || profile.name || profile.id,
      accessToken: token.access_token,
      scopes: env.THREADS_SCOPES,
      metadata: profile as unknown as Record<string, unknown>
    });

    res.clearCookie("threads_oauth_state");
    redirectWithFlash(res, "/settings", "Threads account connected.");
  } catch (error) {
    redirectWithFlash(res, "/settings", `Threads auth failed: ${String(error)}`);
  }
});

webRouter.all("/auth/threads/uninstall", (req, res) => {
  settings.clearThreadsConnection();
  respondToThreadsCallback(res, `Threads uninstall callback received via ${req.method}.`);
});

webRouter.all("/auth/threads/delete", (req, res) => {
  respondToThreadsCallback(res, `Threads delete callback received via ${req.method}.`);
});

webRouter.get("/healthz", (_req, res) => {
  res.json({
    ok: true,
    app: env.APP_NAME,
    now: new Date().toISOString()
  });
});
