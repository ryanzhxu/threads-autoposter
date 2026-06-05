import { env } from "../config/env.js";
import { log } from "../lib/log.js";
import { normalizeHashtags, slugTitleFromBody } from "../lib/text.js";
import type { DraftGenerationMode } from "../types/domain.js";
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
  generationMode: DraftGenerationMode;
  generationDetail: string;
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
    prompt,
    generationMode: "fallback",
    generationDetail: env.hasGeminiConfig ? "Gemini response fell back to placeholder content." : "No Gemini API key configured."
  };
}

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return (fenced?.[1] ?? trimmed).trim();
}

function extractJsonCandidate(raw: string): string {
  const stripped = stripCodeFences(raw);
  const firstBrace = stripped.indexOf("{");
  if (firstBrace < 0) {
    return stripped;
  }

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = firstBrace; index < stripped.length; index += 1) {
    const char = stripped[index];

    if (escaped) {
      escaped = false;
      continue;
    }

    if (char === "\\") {
      escaped = inString;
      continue;
    }

    if (char === '"') {
      inString = !inString;
      continue;
    }

    if (inString) {
      continue;
    }

    if (char === "{") {
      depth += 1;
    } else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        return stripped.slice(firstBrace, index + 1).trim();
      }
    }
  }

  return stripped.slice(firstBrace).trim();
}

function summarizeText(input: string, max = 160): string {
  return input.length <= max ? input : `${input.slice(0, max)}…`;
}

export class GeminiService {
  async generateDraft(input: GenerateDraftInput): Promise<GenerateDraftResult> {
    const prompt = buildPrompt(input);
    const startedAt = Date.now();

    log("info", "Gemini draft generation started", {
      model: env.GEMINI_MODEL,
      hasApiKey: env.hasGeminiConfig,
      topicLength: input.topic.length,
      sourceUrl: Boolean(input.sourceUrl),
      audienceLength: input.audience.length,
      toneLength: input.tone.length,
      notesLength: input.notes.length,
      promptLength: prompt.length
    });

    if (!env.hasGeminiConfig) {
      log("info", "Gemini API key missing; using placeholder draft", { model: env.GEMINI_MODEL });
      return placeholderDraft(input, prompt);
    }

    log("info", "Sending request to Gemini API", {
      model: env.GEMINI_MODEL,
      apiBaseUrl: env.GEMINI_API_BASE_URL,
      promptPreview: summarizeText(prompt.replace(/\s+/g, " "), 200)
    });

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
            responseMimeType: "application/json",
            responseSchema: {
              type: "OBJECT",
              properties: {
                title: { type: "STRING" },
                body: { type: "STRING" },
                hashtags: { type: "STRING" }
              },
              required: ["title", "body", "hashtags"]
            }
          }
        })
      }
    );
    const elapsedMs = Date.now() - startedAt;
    const contentType = response.headers.get("content-type") ?? "";
    log("info", "Gemini API response received", {
      model: env.GEMINI_MODEL,
      ok: response.ok,
      status: response.status,
      contentType,
      elapsedMs
    });

    if (!response.ok) {
      const message = await response.text();
      log("error", "Gemini API request failed", {
        model: env.GEMINI_MODEL,
        status: response.status,
        errorPreview: summarizeText(message, 300)
      });
      throw new Error(`Gemini generation failed: ${response.status} ${message}`);
    }

    const data = (await response.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!raw) {
      log("warn", "Gemini returned no text part", { model: env.GEMINI_MODEL });
      return {
        ...placeholderDraft(input, prompt),
        generationDetail: "Gemini returned no draft content."
      };
    }

    try {
      const jsonCandidate = extractJsonCandidate(raw);
      log("debug", "Gemini raw response diagnostics", {
        model: env.GEMINI_MODEL,
        rawLength: raw.length,
        candidateLength: jsonCandidate.length,
        rawStart: summarizeText(raw, 120),
        rawEnd: summarizeText(raw.slice(-120), 120)
      });
      const parsed = JSON.parse(jsonCandidate) as { title?: string; body?: string; hashtags?: string };
      const body = parsed.body?.trim();
      if (!body) {
        log("warn", "Gemini JSON parsed but body was empty", {
          model: env.GEMINI_MODEL,
          responsePreview: summarizeText(raw, 240)
        });
        return placeholderDraft(input, prompt);
      }

      if (jsonCandidate !== raw.trim()) {
        log("debug", "Gemini response needed JSON cleanup", {
          model: env.GEMINI_MODEL,
          responsePreview: summarizeText(raw, 240),
          candidatePreview: summarizeText(jsonCandidate, 240)
        });
      } else {
        log("debug", "Gemini response parsed cleanly", { model: env.GEMINI_MODEL });
      }

      log("info", "Gemini draft generation completed", {
        model: env.GEMINI_MODEL,
        generationMode: "gemini",
        bodyLength: body.length,
        hashtagsLength: (parsed.hashtags ?? "").length,
        totalElapsedMs: Date.now() - startedAt
      });

      return {
        title: parsed.title?.trim() || slugTitleFromBody(body),
        body,
        hashtags: normalizeHashtags(parsed.hashtags ?? ""),
        prompt,
        generationMode: "gemini",
        generationDetail: `Generated by ${env.GEMINI_MODEL}.`
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      log("warn", "Gemini response was not valid JSON", {
        model: env.GEMINI_MODEL,
        errorMessage,
        responsePreview: summarizeText(raw, 400),
        candidatePreview: summarizeText(extractJsonCandidate(raw), 400),
        totalElapsedMs: Date.now() - startedAt
      });
      return {
        title: slugTitleFromBody(raw),
        body: raw.trim(),
        hashtags: normalizeHashtags("#threads #ai"),
        prompt,
        generationMode: "fallback",
        generationDetail: "Gemini returned unparseable JSON; used fallback content."
      };
    }
  }
}
