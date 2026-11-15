import type { Env } from "../types.js";

export interface DiscoveredCandidate {
  postUrl: string;
  snippet: string;
}

export interface ScreenAndDraftResult {
  relevant: boolean;
  appSlug?: string;
  replyText?: string;
}

const ANTHROPIC_API_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";
const DEFAULT_MODEL = "claude-haiku-4-5-20251001";

const DISCOVERY_PROMPT = [
  `Search Threads (threads.net or threads.com posts) for recent posts where someone is specifically asking what's the most interesting or coolest thing other people have built *with Claude* (Anthropic's AI model) - for example "what's the coolest thing you've built with Claude" or "show me what you made with Claude."`,
  `Skip posts that are only about AI or "vibe coding" in general, and skip posts about a different model (ChatGPT, Gemini, Copilot, etc.) instead of Claude.`,
  `Use web search to find real candidates. When you are done searching, give your final answer as ONLY a JSON array (no prose) of up to 10 items shaped like {"postUrl": "<the Threads post URL>", "snippet": "<a short quote or paraphrase of the post text>"}. If you find no good matches, return an empty array: [].`
].join("\n");

function buildScreenAndDraftPrompt(input: { postText: string; apps: Array<{ slug: string; name: string; url: string; positioning: string }> }): string {
  const appList = input.apps.map((app) => `- slug: "${app.slug}", name: ${app.name}, url: ${app.url}, positioning: ${app.positioning}`).join("\n");
  return [
    `You are screening a single Threads post as a candidate for one automated reply from a real person who has actually built real apps with Claude.`,
    `Post text:`,
    `"""`,
    input.postText,
    `"""`,
    `Judge two separate things:`,
    `1. Topical relevance - is this genuinely a post asking what's the most interesting or coolest thing someone has built *with Claude* (Anthropic's AI model)? A generic "what are you building with AI" post, or a post about a different model, does not count.`,
    `2. Freshness - does this read like a live, active conversation worth replying to, or does it look stale/dead: heavy reply-chain drift into an unrelated topic, or a conversation that already looks resolved/moved on? There is no reliable timestamp available, so judge this from the text alone.`,
    `If EITHER check fails, the post is not relevant.`,
    `Only if BOTH checks pass: pick exactly one app from the pool below that is an honest, on-topic answer, and write one short, truthful, first-person reply (well under 280 characters, no hashtags, no links) naming that one app by name.`,
    `App pool:`,
    appList,
    `Respond with ONLY JSON, no prose: {"relevant": boolean, "appSlug": "<one slug from the pool, only when relevant>", "replyText": "<the reply text, only when relevant>"}.`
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

  /** Never throws on a bad response body - falls back to not relevant, never a placeholder reply. */
  async screenAndDraft(input: { postText: string; apps: Array<{ slug: string; name: string; url: string; positioning: string }> }): Promise<ScreenAndDraftResult> {
    const apiKey = this.env.ANTHROPIC_API_KEY;
    if (!apiKey) return { relevant: false };
    try {
      const response = await this.fetcher(ANTHROPIC_API_URL, {
        method: "POST",
        headers: { "x-api-key": apiKey, "anthropic-version": ANTHROPIC_VERSION, "content-type": "application/json" },
        body: JSON.stringify({
          model: this.model,
          max_tokens: 1024,
          messages: [{ role: "user", content: buildScreenAndDraftPrompt(input) }]
        })
      });
      if (!response.ok) return { relevant: false };
      const data = (await response.json()) as { content?: unknown };
      const parsed = JSON.parse(stripJsonFence(extractFinalText(data.content))) as { relevant?: unknown; appSlug?: unknown; replyText?: unknown };
      if (!parsed.relevant) return { relevant: false };
      const appSlug = typeof parsed.appSlug === "string" ? parsed.appSlug : "";
      const replyText = typeof parsed.replyText === "string" ? parsed.replyText : "";
      if (!appSlug || !replyText || !input.apps.some((app) => app.slug === appSlug)) return { relevant: false };
      return { relevant: true, appSlug, replyText };
    } catch {
      return { relevant: false };
    }
  }
}
