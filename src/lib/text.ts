const THREAD_LIMIT = 500;

function normalizeWhitespace(input: string): string {
  return input.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function splitLongLine(line: string, limit: number): string[] {
  const words = line.split(/\s+/);
  const parts: string[] = [];
  let current = "";

  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (next.length <= limit) {
      current = next;
      continue;
    }

    if (current) {
      parts.push(current);
    }

    if (word.length > limit) {
      let remainder = word;
      while (remainder.length > limit) {
        parts.push(remainder.slice(0, limit));
        remainder = remainder.slice(limit);
      }
      current = remainder;
      continue;
    }

    current = word;
  }

  if (current) {
    parts.push(current);
  }

  return parts;
}

export function slugTitleFromBody(body: string): string {
  const text = normalizeWhitespace(body).split(/[.!?\n]/)[0] ?? "Untitled draft";
  return text.slice(0, 72).trim() || "Untitled draft";
}

export function normalizeHashtags(input: string): string {
  return input
    .split(/[,\s]+/)
    .map((token) => token.trim())
    .filter(Boolean)
    .map((token) => (token.startsWith("#") ? token : `#${token}`))
    .slice(0, 8)
    .join(" ");
}

export function splitThreadSegments(body: string, hashtags = "", limit = THREAD_LIMIT): string[] {
  const normalizedBody = normalizeWhitespace(body);
  const tagLine = normalizeHashtags(hashtags);
  const paragraphs = normalizedBody
    .split("\n\n")
    .flatMap((paragraph) => splitLongLine(paragraph.trim(), limit))
    .filter(Boolean);

  const segments: string[] = [];
  let current = "";

  for (const paragraph of paragraphs) {
    const candidate = current ? `${current}\n\n${paragraph}` : paragraph;
    if (candidate.length <= limit) {
      current = candidate;
      continue;
    }

    if (current) {
      segments.push(current);
    }
    current = paragraph;
  }

  if (current) {
    segments.push(current);
  }

  if (tagLine) {
    const last = segments.pop() ?? "";
    const candidate = last ? `${last}\n\n${tagLine}` : tagLine;
    if (candidate.length <= limit) {
      segments.push(candidate);
    } else {
      if (last) {
        segments.push(last);
      }
      segments.push(tagLine);
    }
  }

  return segments.filter(Boolean);
}
