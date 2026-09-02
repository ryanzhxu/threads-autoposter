import type { D1Database } from "./types.js";

export interface Link {
  id: string;
  code: string;
  productId: string;
  contentRef: string;
  destinationUrl: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  utmContent: string;
  createdAt: string;
}

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";

// The spec's illustrative code is mkt_a1b2. Six characters are used here so
// collisions stay negligible; the mkt_ shape the attribution contract keys on
// is unchanged.
export function generateShortCode(random: () => number = Math.random): string {
  let code = "";
  for (let i = 0; i < 6; i += 1) {
    code += ALPHABET[Math.floor(random() * ALPHABET.length) % ALPHABET.length];
  }
  return `mkt_${code}`;
}

export function buildDestination(link: Link): string {
  const url = new URL(link.destinationUrl);
  const params: Array<[string, string]> = [
    ["utm_source", link.utmSource],
    ["utm_medium", link.utmMedium],
    ["utm_campaign", link.utmCampaign],
    // Defaulting utm_content to the short code is what makes by_attribution
    // in the /_marketing/stats contract resolvable back to a link.
    ["utm_content", link.utmContent || link.code]
  ];

  for (const [key, value] of params) {
    if (value) url.searchParams.set(key, value);
  }
  return url.toString();
}

function mapLink(row: Record<string, unknown>): Link {
  return {
    id: String(row.id),
    code: String(row.code),
    productId: String(row.product_id),
    contentRef: String(row.content_ref ?? ""),
    destinationUrl: String(row.destination_url),
    utmSource: String(row.utm_source ?? ""),
    utmMedium: String(row.utm_medium ?? ""),
    utmCampaign: String(row.utm_campaign ?? ""),
    utmContent: String(row.utm_content ?? ""),
    createdAt: String(row.created_at)
  };
}

export class LinkRepository {
  constructor(private readonly db: D1Database) {}

  async createLink(input: {
    productId: string;
    destinationUrl: string;
    contentRef?: string;
    utmSource?: string;
    utmMedium?: string;
    utmCampaign?: string;
    utmContent?: string;
  }): Promise<Link> {
    // Validate at creation time, where a bad value is still recoverable. Left
    // unchecked, a typo would only surface as a dead link once a reader
    // clicks it in an already-published post.
    let parsed: URL;
    try {
      parsed = new URL(input.destinationUrl);
    } catch {
      throw new Error(`destinationUrl is not a valid URL: ${input.destinationUrl}`);
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error(`destinationUrl must be http or https, got ${parsed.protocol}`);
    }

    const link: Link = {
      id: crypto.randomUUID(),
      code: generateShortCode(),
      productId: input.productId,
      contentRef: input.contentRef ?? "",
      destinationUrl: input.destinationUrl,
      utmSource: input.utmSource ?? "",
      utmMedium: input.utmMedium ?? "",
      utmCampaign: input.utmCampaign ?? "",
      utmContent: input.utmContent ?? "",
      createdAt: new Date().toISOString()
    };

    await this.db
      .prepare(
        `INSERT INTO links (id, code, product_id, content_ref, destination_url, utm_source, utm_medium, utm_campaign, utm_content, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        link.id, link.code, link.productId, link.contentRef, link.destinationUrl,
        link.utmSource, link.utmMedium, link.utmCampaign, link.utmContent, link.createdAt
      )
      .run();

    return link;
  }

  async getByCode(code: string): Promise<Link | null> {
    const row = await this.db.prepare("SELECT * FROM links WHERE code = ?").bind(code).first();
    return row ? mapLink(row) : null;
  }

  async listLinks(): Promise<Array<Link & { clicks: number }>> {
    const rows = await this.db
      .prepare(
        `SELECT l.*, COUNT(c.id) AS clicks
         FROM links l LEFT JOIN link_clicks c ON c.link_id = l.id
         GROUP BY l.id ORDER BY l.created_at DESC`
      )
      .all();
    return rows.results.map((row) => ({ ...mapLink(row), clicks: Number(row.clicks ?? 0) }));
  }

  async recordClick(linkId: string, at: string, referrer: string, country: string): Promise<void> {
    await this.db
      .prepare("INSERT INTO link_clicks (link_id, clicked_at, referrer, country) VALUES (?, ?, ?, ?)")
      .bind(linkId, at, referrer.slice(0, 500), country.slice(0, 8))
      .run();
  }

  // The attribution join: short code to click count. by_attribution from the
  // app endpoint keys on the same code, which closes the chain from post to signup.
  async clicksByCode(sinceDate: string): Promise<Record<string, number>> {
    const rows = await this.db
      .prepare(
        `SELECT l.code AS code, COUNT(c.id) AS clicks
         FROM links l JOIN link_clicks c ON c.link_id = l.id
         WHERE c.clicked_at >= ? GROUP BY l.code`
      )
      .bind(sinceDate)
      .all();

    return Object.fromEntries(rows.results.map((row) => [String(row.code), Number(row.clicks)]));
  }
}

// Extracted so design rule 2 - click recording must never break the redirect -
// is something a test can assert, not just something a reviewer checks by hand.
export async function handleShortLinkRedirect(
  code: string,
  request: Request,
  repo: LinkRepository
): Promise<Response> {
  const link = await repo.getByCode(code);
  if (!link) return new Response("Unknown link", { status: 404 });

  // Recording must never delay or break the redirect. A lost click is a
  // smaller failure than a dead link in a live post.
  try {
    await repo.recordClick(
      link.id,
      new Date().toISOString(),
      request.headers.get("referer") ?? "",
      request.headers.get("cf-ipcountry") ?? ""
    );
  } catch (error) {
    console.error("click record failed", error);
  }

  // Defense in depth for a row already in the database (hand-inserted, or
  // written before this validation existed): an unusable destination must
  // not become an unhandled throw at redirect time.
  try {
    return Response.redirect(buildDestination(link), 302);
  } catch (error) {
    console.error("failed to build destination", error);
    return new Response("Link destination is invalid", { status: 500 });
  }
}
