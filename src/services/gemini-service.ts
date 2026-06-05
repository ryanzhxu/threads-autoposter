import { env } from "../config/env.js";
import { normalizeHashtags, slugTitleFromBody } from "../lib/text.js";
import type { AppSettings } from "../types/domain.js";

export interface GenerateDraftInput {
  topic: string;
  sourceUrl: string;
  audience: string;
  tone: string;
  notes: string;
  settings: AppSettings;
}

export interface GenerateDraftResult {
  title: string;
  body: string;
  hashtags: string;
  prompt: string;
}

function buildPrompt(input: GenerateDraftInput): string {
  return [
    "You are writing a Threads post for a brand.",
    `Brand: ${input.settings.brandName}`,
    `Brand voice: ${input.settings.brandVoice}`,
    `Audience: ${input.audience || input.settings.defaultAudience}`,
    `Tone: ${input.tone || input.settings.defaultTone}`,
    `Goals: ${input.settings.postingGoals}`,
    `Website: ${input.settings.websiteUrl}`,
    `CTA preference: ${input.settings.callToAction}`,
    `Topic: ${input.topic}`,
    input.sourceUrl ? `Source URL: ${input.sourceUrl}` : "",
    input.notes ? `Extra notes: ${input.notes}` : "",
    "Return JSON with keys title, body, hashtags.",
    "The body should feel native to Threads, avoid corporate filler, and remain under 1200 characters.",
    "Use at most 6 hashtags."
  ]
    .filter(Boolean)
    .join("\n");
}

function placeholderDraft(input: GenerateDraftInput, prompt: string): GenerateDraftResult {
  const lead = input.topic.trim() || "A smart update worth sharing";
  const audience = input.audience || input.settings.defaultAudience;
  const tone = input.tone || input.settings.defaultTone;
  const body = [
    `${lead}`,
    `A quick take for ${audience}: the interesting part is not just the headline, but what it changes in practice.`,
    `My angle: ship the smaller useful version first, learn from the replies, then turn the best response into the next post.`,
    input.sourceUrl ? `Context: ${input.sourceUrl}` : "",
    input.settings.callToAction
  ]
    .filter(Boolean)
    .join("\n\n");

  return {
    title: `${slugTitleFromBody(body)} (${tone})`,
    body,
    hashtags: normalizeHashtags("#threads #buildinpublic #ai"),
    prompt
  };
}

export class GeminiService {
  async generateDraft(input: GenerateDraftInput): Promise<GenerateDraftResult> {
    const prompt = buildPrompt(input);

    if (!env.hasGeminiConfig) {
      return placeholderDraft(input, prompt);
    }

    const response = await fetch(
      `${env.GEMINI_API_BASE_URL}/models/${encodeURIComponent(env.GEMINI_MODEL)}:generateContent?key=${env.GEMINI_API_KEY}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json"
        },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [{ text: prompt }]
            }
          ],
          generationConfig: {
            responseMimeType: "application/json"
          }
        })
      }
    );

    if (!response.ok) {
      const message = await response.text();
      throw new Error(`Gemini generation failed: ${response.status} ${message}`);
    }

    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!raw) {
      return placeholderDraft(input, prompt);
    }

    try {
      const parsed = JSON.parse(raw) as { title?: string; body?: string; hashtags?: string };
      const body = parsed.body?.trim();
      if (!body) {
        return placeholderDraft(input, prompt);
      }

      return {
        title: parsed.title?.trim() || slugTitleFromBody(body),
        body,
        hashtags: normalizeHashtags(parsed.hashtags ?? ""),
        prompt
      };
    } catch {
      return {
        title: slugTitleFromBody(raw),
        body: raw.trim(),
        hashtags: normalizeHashtags("#threads #ai"),
        prompt
      };
    }
  }
}
