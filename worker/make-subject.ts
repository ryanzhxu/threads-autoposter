// Fleet subject-line grammar — see ~/.claude/standards/notifications.md (canonical).
// TypeScript twin of status_email.make_subject (Python). Keep behaviour identical:
// `[STATUS] app type — headline (metric)`, headline capped at MAX_HEADLINE.
// Vendor this file into each Worker that emails; do not hand-write subjects.

export const SUBJECT_STATUSES = ["OK", "DEGRADED", "DOWN", "HIT", "MISS"] as const;
export const SUBJECT_TYPES = ["health", "alert", "report"] as const;
export type SubjectStatus = (typeof SUBJECT_STATUSES)[number];
export type SubjectType = (typeof SUBJECT_TYPES)[number];

const MAX_HEADLINE = 24;

export function makeSubject(
  status: string,
  app: string,
  kind: SubjectType,
  headline: string,
  metric?: string | null,
): string {
  const s = status.toUpperCase();
  if (!(SUBJECT_STATUSES as readonly string[]).includes(s)) {
    throw new Error(`status ${status} not in ${SUBJECT_STATUSES.join("/")}`);
  }
  if (!(SUBJECT_TYPES as readonly string[]).includes(kind)) {
    throw new Error(`type ${kind} not in ${SUBJECT_TYPES.join("/")}`);
  }
  if (!app || app !== app.toLowerCase() || !/^[a-z0-9-]+$/.test(app)) {
    throw new Error(`app slug ${app} must be lowercase [a-z0-9-]+`);
  }
  let h = headline.trim();
  if (h.length > MAX_HEADLINE) h = h.slice(0, MAX_HEADLINE) + "…";
  let subject = `[${s}] ${app} ${kind} — ${h}`;
  if (metric) subject += ` (${metric})`;
  return subject;
}
