import type { Env } from "../types.js";

export interface DiscoveredCandidate {
  postUrl: string;
  snippet: string;
}

export interface ScreenForDigestResult {
  interesting: boolean;
  summary?: string;
  draftReply?: string;
}

const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";
const DEFAULT_MODEL = "claude-haiku-4-5-20251001";

const DISCOVERY_PROMPT = [
  `Search Threads (threads.net or threads.com posts) for recent posts either (a) showing off something interesting someone built with AI, especially with Claude (Anthropic's AI model) - a real app, tool, project, or demo, or (b) directly inviting replies about what the reader has built with AI/Claude, e.g. "what's the coolest thing you've built with Claude".`,
  `Skip posts that are just AI news, generic "AI is amazing/scary" takes, or discussion with no actual project and no direct invitation to reply.`,
  `Use web search to find real candidates. When you are done searching, give your final answer as ONLY a JSON array (no prose) of up to 10 items shaped like {"postUrl": "<the Threads post URL>", "snippet": "<a short quote or paraphrase of the post text>"}. If you find no good matches, return an empty array: [].`
].join("\n");

function buildScreenForDigestPrompt(postText: string, apps: Array<{ slug: string; name: string; url: string; positioning: string }>): string {
  const appList = apps.map((app) => `- name: ${app.name}, url: ${app.url}, positioning: ${app.positioning}`).join("\n");
  return [
    `You are screening a single Threads post for a personal research digest about interesting AI-generated apps.`,
    `Post text:`,
    `"""`,
    postText,
    `"""`,
    `Judge: does this genuinely show off something interesting someone built with AI, especially with Claude, OR does it directly invite the reader to reply with what they've built? General AI opinions, news, or discussion with neither a real project nor a direct invitation are not interesting for this purpose.`,
    `If interesting, write one short, plain, one-line description (well under 100 characters, no hashtags, no links) of what the post is about - this goes straight into an email bullet point.`,
    `Separately: ONLY if the post is a direct invitation to reply with what you've built (not just a showcase of someone else's project), pick exactly one app below that is an honest, on-topic answer, and write one short, truthful, first-person reply (well under 280 characters) naming that app and including its real url. Leave this out entirely for a showcase post, or if no app in the pool genuinely fits.`,
    `App pool:`,
    appList,
    `Respond with ONLY JSON, no prose: {"interesting": boolean, "summary": "<one-line description, only when interesting>", "draftReply": "<the reply text, only when the post invites one>"}.`
  ].join("\n");
}

/** The final answer can follow tool-use/search blocks, so take the last text block, not the first. */
function extractFinalText(content: unknown): string {
  if (!Array.isArray(content)) return "";
  for (let i = content.length - 1; i >= 0; i -= 1) {
    const block = content[i] as { type?: string; text?: string };
    if (block?.type === "text" && typeof block.text === "string") return block.text;
  }
  return "";
}

function stripJsonFence(raw: string): string {
  return raw.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "");
}

export class AnthropicEngagementClient {
  constructor(
    private readonly env: Env,
    private readonly fetcher: typeof fetch = fetch.bind(globalThis)
  ) {}

  private get model(): string {
    return this.env.ANTHROPIC_MODEL ?? DEFAULT_MODEL;
  }

  /** Never throws on a bad response body - a bad draft must never become a bad reply. */
  async discoverCandidates(): Promise<DiscoveredCandidate[]> {
    const apiKey = this.env.ANTHROPIC_API_KEY;
    if (!apiKey) return [];
    try {
      const response = await this.fetcher(ANTHROPIC_API_URL, {
        method: "POST",
        headers: { "x-api-key": apiKey, "anthropic-version": ANTHROPIC_VERSION, "content-type": "application/json" },
        body: JSON.stringify({
          model: this.model,
          max_tokens: 2048,
          tools: [{ type: "web_search_20260318", name: "web_search" }],
          messages: [{ role: "user", content: DISCOVERY_PROMPT }]
        })
      });
      if (!response.ok) return [];
      const data = (await response.json()) as { content?: unknown };
      const parsed = JSON.parse(stripJsonFence(extractFinalText(data.content))) as unknown;
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
        .map((item) => ({ postUrl: String(item.postUrl ?? ""), snippet: String(item.snippet ?? "") }))
        .filter((item) => item.postUrl.length > 0);
    } catch {
      return [];
    }
  }

  /** Never throws on a bad response body - falls back to not interesting, never a placeholder summary. */
  async screenForDigest(input: { postText: string; apps: Array<{ slug: string; name: string; url: string; positioning: string }> }): Promise<ScreenForDigestResult> {
    const apiKey = this.env.ANTHROPIC_API_KEY;
    if (!apiKey) return { interesting: false };
    try {
      const response = await this.fetcher(ANTHROPIC_API_URL, {
        method: "POST",
        headers: { "x-api-key": apiKey, "anthropic-version": ANTHROPIC_VERSION, "content-type": "application/json" },
        body: JSON.stringify({
          model: this.model,
          max_tokens: 512,
          messages: [{ role: "user", content: buildScreenForDigestPrompt(input.postText, input.apps) }]
        })
      });
      if (!response.ok) return { interesting: false };
      const data = (await response.json()) as { content?: unknown };
      const parsed = JSON.parse(stripJsonFence(extractFinalText(data.content))) as { interesting?: unknown; summary?: unknown; draftReply?: unknown };
      if (!parsed.interesting) return { interesting: false };
      const summary = typeof parsed.summary === "string" ? parsed.summary.trim() : "";
      if (!summary) return { interesting: false };
      const rawDraftReply = typeof parsed.draftReply === "string" ? parsed.draftReply.trim() : "";
      // Only keep a draft reply that actually names one of the apps we were given -
      // Claude naming something outside the pool must never silently reach the email.
      const draftReply = rawDraftReply && input.apps.some((app) => rawDraftReply.toLowerCase().includes(app.name.toLowerCase())) ? rawDraftReply : undefined;
      return draftReply ? { interesting: true, summary, draftReply } : { interesting: true, summary };
    } catch {
      return { interesting: false };
    }
  }
}
