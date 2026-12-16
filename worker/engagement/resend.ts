import type { Env } from "../types.js";
import { makeSubject } from "../make-subject.js";

const RESEND_API_URL = "https://api.resend.com/emails";
// Resend's sandbox sender - only delivers to the account's own verified
// email (ryanxu.dev@gmail.com here), which is exactly this feature's one
// recipient. A custom domain would be needed to send anywhere else.
const FROM_ADDRESS = "Flywheel Digest <onboarding@resend.dev>";
const TO_ADDRESS = "ryanxu.dev@gmail.com";

export interface DigestItem {
  postUrl: string;
  summary: string;
  draftReply?: string;
}

export class ResendClient {
  constructor(
    private readonly env: Env,
    private readonly fetcher: typeof fetch = fetch.bind(globalThis)
  ) {}

  get configured(): boolean {
    return Boolean(this.env.RESEND_API_KEY);
  }

  /** One plain-text bullet per item, always one line: "- <summary> — <link>",
   * or "- <summary> — <link> — reply: "<draftReply>"" when a reply was drafted. */
  async sendDigest(items: DigestItem[]): Promise<void> {
    if (!this.configured) throw new Error("Resend is not configured (missing RESEND_API_KEY)");
    const text = items
      .map((item) => `- ${item.summary} — ${item.postUrl}${item.draftReply ? ` — reply: "${item.draftReply}"` : ""}`)
      .join("\n");
    const response = await this.fetcher(RESEND_API_URL, {
      method: "POST",
      headers: { authorization: `Bearer ${this.env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({
        from: FROM_ADDRESS,
        to: [TO_ADDRESS],
        subject: makeSubject("OK", "flywheel", "report", "interesting AI posts", `${items.length} today`),
        text
      })
    });
    if (!response.ok) throw new Error(`Resend send failed: ${response.status} ${await response.text()}`);
  }
}
