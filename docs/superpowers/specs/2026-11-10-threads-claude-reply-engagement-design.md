# Threads "built with Claude" reply engagement — design

## Intent and why

Ryan wants to grow rxlab's Threads visibility by replying to posts where someone
explicitly asks "what's the most interesting thing you've built with Claude" —
not generic "what have you built with AI" posts. Answering a question like that
is fundamentally different from cold self-promotion: the poster invited exactly
this kind of reply. Prior research already surfaced this session found that
hard-sell, uninvited self-promo on Threads reads as spam and can tank an
account's broader reach (hides, hostility toward performative replies); replying
to an explicit invitation sidesteps that risk, which is why this specific genre
was chosen over the broader "AI project" genre first considered.

Discussed and explicitly accepted by Ryan after the risk tradeoffs were laid
out: this runs fully automatically, with no human approval step before a reply
is sent, at a pace of one reply per day.

**Known blocker, decision made:** actually sending a reply to a stranger's
post requires Meta Advanced Access for `threads_content_publish` /
`threads_manage_replies` — full App Review, weeks, real rejection risk.
Ryan's call: file that review now, and build the rest of the pipeline in
parallel so it's ready to go live the moment (if) it's approved, rather than
waiting idle. See Constraints below for what this changes about staleness
filtering and the send step.

## Goals

- Once a day, find (or accept a manually supplied) Threads post that genuinely
  asks what the responder has built with Claude.
- Draft a short, truthful, first-person reply naming exactly one app Ryan
  actually built with Claude, picked from an approved pool.
- Publish that reply automatically under the already-connected `@heyrxlab`
  Threads account.
- Keep a visible record of what ran, so this can't silently go quiet for weeks
  the way the existing publish queue did while stuck in dry-run.

## Non-goals

- Replying to generic "what have you built with AI" / "side project" /
  "nobody asked you to build" posts that aren't specifically about Claude.
- Promoting formfill or LedgerLine — excluded on request, not ready to share.
- A human-approval queue before sending — deliberately skipped; this is meant
  to run unattended.
- Applying for Meta's `threads_keyword_search` permission. Discovery works
  entirely through Claude's own `web_search` tool plus the official `oEmbed`
  URL→ID lookup, neither of which needs that reviewed permission. (Advanced
  Access for `threads_content_publish`/`threads_manage_replies` is still
  required for the send step itself — see Intent above.)

## Anti-goals (failure even if it technically runs)

- Replying to a post that isn't actually asking about Claude-built projects.
- Replying to the same post twice.
- Replying to a stale/dead thread — reads as spam/necromancy.
- Misrepresenting an app (claiming something wasn't built with Claude, or
  naming formfill/LedgerLine).
- Running silently wrong (erroring or finding nothing) for days without anyone
  noticing — the same failure mode as the dry-run-stuck queue this session
  already found and fixed.

## Constraints established this session (don't re-derive)

- **Advanced Access is the real gate, not `threads_keyword_search`.**
  Confirmed via a builder-check review pass: replying to a post that belongs
  to anyone other than the connected account or an app Tester requires
  **Advanced Access** for `threads_content_publish` / `threads_manage_replies`
  — full Meta App Review (business verification, screencast, privacy policy,
  2–6+ weeks, real rejection risk for this exact use case). This applies
  regardless of how the post was discovered — switching discovery away from
  `threads_keyword_search` (also gated, also avoided) does not avoid this.
  **Ryan's decision: apply for Advanced Access now, and build the rest of the
  pipeline in parallel so it's ready the moment it's approved.** Filing the
  actual Meta App Review submission (business verification, screencast,
  privacy policy URL) is a manual action outside this repo, same pattern as
  the account-rebrand step in the Instagram automation doc — not something
  the builder can automate.
- Reading an arbitrary stranger's post by ID (`GET /{id}?fields=timestamp,...`)
  hits the *same* Advanced Access wall — there is no permission-free way to
  read a stranger's post metadata before Advanced Access is granted.
- A public Threads post URL resolves to its numeric post ID via Meta's
  official `oEmbed` endpoint — but oEmbed specifically needs an **app-level**
  access token, not the per-connection user token `publishThread` uses. The
  shorthand form `TH|<APP_ID>|<APP_SECRET>` works with no extra API call;
  `THREADS_APP_ID`/`THREADS_APP_SECRET` already exist as secrets (used today
  for the OAuth connect flow), so no new secret is needed for this, just new
  code to build that token form. oEmbed's own response schema doesn't carry a
  post timestamp (standard fields: `html`, `author_name`, etc.) — see below
  for what this means for staleness.
- Discovery should use **Anthropic's own server-side `web_search` tool**
  (current version as of this session: `web_search_20260318`), attached to a
  normal Claude Messages API call — not a separate third-party search
  provider. This runs on Anthropic's infrastructure and is billed per-search
  plus tokens; it directly fits "use my Claude API credits" and avoids
  standing up a whole separate integration (Google/Brave/SerpAPI etc.) for a
  feature that already needs a Claude API call for drafting.
- Connected account is `@heyrxlab` (id `28044891891844202`) — the same
  account used for scheduled posts. `dryRunMode` was confirmed off this
  session after being stuck on for ~7 weeks.
- Approved app pool (built with Claude, OK to share): Quirky, MapleBenefits,
  Vancouver Bus Map, Courtly, Neon Keep, Personality. Excluded: formfill,
  LedgerLine.
- Pace: **1 reply/day**, fully automatic — explicit, risk-aware choice.
- Drafting must go through the Claude/Anthropic API specifically (Ryan's own
  API credits) — not the existing Gemini-based `generateDraft()` path, which
  stays untouched.
- The `products` D1 table today only has rows for Quirky, MapleBenefits, and
  Personality — Vancouver Bus Map, Courtly, and Neon Keep still need seeding.

## Decided design

### Discovery

- A new, separate daily cron step (distinct from the existing per-minute
  publish-queue cron) makes one Claude Messages API call with the
  `web_search` server tool enabled, targeting specifically "what's the most
  interesting/coolest thing you've built with Claude"-style posts on
  threads.net/threads.com — not generic AI-building posts.
- Ryan can also drop in a post URL by hand at any time; manual submissions are
  treated as higher-confidence candidates than search results.
- Every candidate, manual or searched, is recorded in a new D1 table *before*
  anything is sent, so there's always an audit trail even if nothing gets
  published that day.

### Filtering, before anything is sent

- Resolve the candidate URL via the app-level-token `oEmbed` call to confirm
  it's still public and to get the numeric post ID needed for `reply_to_id`.
- Skip anything already recorded (dedup — never reply to the same post twice).
- **Staleness is currently unverifiable, not just "my call" at 72 hours as
  first drafted.** Reading a stranger's post timestamp requires the same
  Advanced Access this whole feature is waiting on, and oEmbed doesn't return
  one. Until Advanced Access is granted, fall back to trusting the search
  result's own apparent recency (Claude's `web_search` tool surfaces results
  with implicit freshness ranking; the drafting prompt can also ask Claude to
  flag if a post reads as old/dead from its content, e.g. heavy unrelated
  reply-chain drift). Revisit with real timestamps once Advanced Access is
  live and the by-ID read becomes usable.
- Among a day's eligible candidates, manual submissions win over
  auto-discovered ones.

### Relevance + drafting

- One Claude (Anthropic) API call per eligible candidate (not strictly "one
  call total per day" — the 1-reply/day cap is on *sends*, not on how many
  candidates get screened): given the candidate post's text and the approved
  app pool (name, one-line positioning, URL — pulled from `products`), the
  same call judges whether the post genuinely asks about Claude-built
  projects and, only if so, drafts one short, first-person, truthful reply
  naming exactly one fitting app. **My call**, since this is the design's
  top-listed anti-goal and a weak filter there is worse than an extra API
  call.
- **My call:** let Claude pick the best-fitting app from the pool per post
  rather than a fixed rotation — the pool is small and match quality matters
  more than even distribution. Ryan can override this.
- Requires a new `ANTHROPIC_API_KEY` secret/binding, separate from the
  existing `GEMINI_API_KEY` used by the unrelated draft-generation feature.

### Sending

- Publish through the existing Threads client pattern, via a new method
  alongside `publishThread` (a single `TEXT` reply with `reply_to_id` pointed
  at someone else's post, not a self-reply chain) — under the current
  `@heyrxlab` connection, no human approval step, matching the agreed pace of
  one per day.
- **Until Advanced Access is granted, every send attempt is expected to fail
  with a Meta permission error** (the target isn't the connected account or a
  Tester). That failure is caught and recorded as its own status
  (`blocked_pending_advanced_access`), the same way `blocked_publishes`
  already records a distinct blocked state elsewhere in this app — not as a
  generic `failed`. This means no separate "is Advanced Access live yet?"
  flag is needed: the pipeline runs for real every day, logs what it would
  have sent, and starts actually sending the moment Meta approves the review,
  with zero code change required at that point.

### Operational safety switch

- **My call:** this feature gets its own enable/disable flag, independent of
  the existing `dryRunMode` used by the scheduled-post queue. Given this
  session already found that toggle silently stuck on for ~7 weeks, coupling
  two unrelated features to one switch risks the same failure mode spreading
  — flipping one off for an unrelated reason would silently kill the other.
  Defaults enabled, per Ryan's "make it automated" direction, and is surfaced
  clearly on the status view below so it can't go quiet unnoticed.

### Data model (new)

- A new table (name TBD by the builder, e.g. `engagement_candidates`) with:
  id, source (`search` | `manual`), post_url, resolved_post_id,
  post_text_snapshot, discovered_at, status
  (`new` | `skipped_not_relevant` | `skipped_duplicate` |
  `blocked_pending_advanced_access` | `replied` | `failed`),
  replied_app_slug, reply_text, provider_reply_id, replied_at, error_message.
- Seed the three missing `products` rows (Vancouver Bus Map, Courtly, Neon
  Keep) so the drafting step has real positioning/URL data for all six apps.

### Operational visibility

- **My call:** a simple status view (reusing the existing worklist pattern)
  showing recent days — what was found, what was sent, what was blocked
  pending Advanced Access, what was skipped and why, plus the enable/disable
  switch above — so this can't silently go quiet the way the publish queue
  did.
- A small form on that same page for Ryan's manual URL submissions, rather
  than a separate page or a raw D1 insert — consistent with the existing
  composer-style forms already in this app. **My call**, low-stakes either
  way.

## What's left to the builder

- Exact wording/tone of the Claude drafting + relevance-screening prompt.
- Exact `web_search` tool query phrasing/rotation, to avoid the same stale
  results surfacing daily.
- Whether the daily step is its own Worker Cron Trigger or folded into the
  existing per-minute `scheduled()` handler with a once-a-day guard.
- Exact new table name and any indices.
- Exact shape of the `oEmbed` app-token call (endpoint path, field list) and
  the new reply-publish method's signature.
- Filing the actual Meta App Review submission for Advanced Access
  (business verification, screencast, privacy policy URL) is on Ryan,
  outside this repo and outside what a builder agent can do — same pattern
  as the account-rebrand step in the Instagram automation doc.

## Post-launch findings (2026-11-14 to 2026-11-15, don't re-derive)

The plan shipped and deployed, then live traffic immediately falsified two
assumptions this spec made about oEmbed, and a live manual test surfaced the
feature's current real blocker.

- **Meta's oEmbed endpoint is unusable for URL→ID resolution, independent of
  the access_token question.** Live testing against real discovered URLs
  showed two separate problems: (1) it 400s on any URL carrying the
  descriptive slug Threads appends after the shortcode (the exact shape
  `discoverCandidates` actually returns) — only a trimmed
  `https://www.threads.com/@user/post/{shortcode}` URL succeeds; (2) even a
  trimmed URL's successful response is Meta's standard embed-widget payload
  (`html`, `provider_name`, `width`) with **no numeric id field anywhere** —
  this spec and the implementation plan both assumed oEmbed would return
  `{id: "..."}`, which was never actually verified against a live response
  and turned out to be wrong. Meta *did* separately make oEmbed callable
  without an access token for Threads/Instagram/Facebook around mid-2026 —
  real, confirmed via Meta's own Instagram Platform changelog — but it's a
  dead end for this feature regardless of token, since there's no id in the
  response to read either way.
- **The actual fix: scrape the public post page itself.** Fetching
  `GET <postUrl>` with a crawler-looking User-Agent (`facebookexternalhit/1.1`
  worked; a real-browser UA gets a client-hydration-only shell with nothing
  in it) returns full server-rendered HTML containing the numeric id as
  `"post_id":"<digits>"` in an inline Comet/JSON payload, plus (separately)
  the post's actual caption text as `meta.title` in that same payload — live
  on every real URL tested, full slug and all, zero credentials.
  `WorkerThreadsClient.resolvePostId` now does this instead of calling
  oEmbed at all. **This is reverse-engineered, undocumented behavior with no
  SLA** — it could break silently on any Threads frontend redeploy; `appToken()`
  was removed as dead code since nothing in this client calls Meta's Graph
  API with an app token anymore.
- **First real end-to-end test (2026-11-15), against `@klaudiadev`'s actual
  "What's the most interesting project you've built with Claude?" post:**
  resolution and relevance screening both worked correctly against a real
  live post (resolved id matched an independent manual scrape exactly). The
  send attempt failed with a clear, specific SocialAPI error —
  `403 account.reconnection_required` — not the vague Meta permission wall
  from before. **The pipeline is proven as far as it can be without this one
  external, manual step: reconnecting `@heyrxlab` through SocialAPI.ai's own
  dashboard** (their OAuth session to the account has gone stale) — same
  category of "only Ryan can do this, outside the repo" action as the Meta
  App Review item above.
- **Found and fixed separately: the daily-run gate had a real overlap race.**
  `maybeRunDailyEngagement` used to SELECT the last-run timestamp, decide
  whether to run, and only write the new timestamp *after* `scheduledEngagement`
  finished — but that work involves several real network calls and can take
  longer than the one-minute gap between cron ticks, so a second tick could
  pass the same stale check before the first tick's write landed. Confirmed
  live: forcing a manual run produced a send attempt recorded correctly on
  the candidate row, but the top-level `engagementLastRunReason` was then
  overwritten by what looks like a second, overlapping tick finding nothing
  left to do. Fixed by claiming the slot with a single conditional
  `INSERT ... ON CONFLICT DO UPDATE ... WHERE` statement *before* calling
  `scheduledEngagement`, so D1's single-writer serialization — not
  application-level timing — decides which of two overlapping ticks wins.

## Structural blocker found, 2026-11-15: SocialAPI cannot resolve an arbitrary stranger's post ID, and there is no free workaround

After Ryan reconnected `@heyrxlab` through SocialAPI's dashboard
(`account.reconnection_required` cleared), the retest against the real
`@klaudiadev` post failed differently: `404 resource.not_found`
(`platform_code: 100`, Meta's generic invalid-object-ID error). Chased this
to a conclusive, tested root cause — **not a bug in this repo's code, a real
capability gap**:

- SocialAPI's documented Threads post IDs are 17-18 digit Graph-API-style
  numbers (their own docs example: `17895695668004550`). What
  `resolvePostId`'s page-scrape returns is Threads' internal numeric "pk"
  (19 digits, e.g. `3946846134517500592`) — confirmed the wrong namespace by
  replying to **our own** already-resolved post with the same pk format:
  identical 404. Ruled out "SocialAPI can't touch strangers' posts" as the
  cause this way, before chasing the real one.
- Used SocialAPI's own `POST /accounts/{id}/sync` + `GET /posts` to list
  `@heyrxlab`'s own published posts: every one comes back with the correct
  Graph-style `platform_post_id` paired with its permalink (e.g. shortcode
  `Dfd3rhlm6KM` ↔ `17976517014172043`). **Confirming send test: replying to
  that post using this correct ID succeeded for real** (`sapi_cmt_...`
  comment ID returned, live reply now on that post) - the send mechanism
  itself, start to finish, is proven to work once given the right ID.
- Checked whether the correct Graph ID is *publicly derivable* from the
  post's own shortcode, which would have solved everything for free with no
  API calls at all: Instagram's shortcode encoding is a documented public
  base64-style algorithm, and decoding `Dfd3rhlm6KM` with it (alphabet
  `A-Za-z0-9-_`) does produce a number - but it's `4025618525499138700`,
  matching the scraped **pk**, confirmed by independently scraping that same
  post's page. It is not, and has no visible relationship to, the real Graph
  ID `17976517014172043`. There is no public shortcode → Graph-ID formula.
- Checked every other SocialAPI read path for a broader lookup:
  `/inbox/comments` ("inbox posts that have comments" - the connected
  account's own content), `/inbox/sync` ("refreshes an account's inbox"),
  `/accounts/{id}/mentions` (posts that mention the connected account).
  **Every single one is scoped to `@heyrxlab`'s own content graph** - its
  own posts, its own inbox, things that mention it. None of them, and
  nothing else found in their full OpenAPI spec, can look up or act on an
  arbitrary third party's post that never mentioned the connected account.
  This matches SocialAPI's own stated philosophy (`docs.social-api.ai/guides/ids`):
  post IDs are things you already have *from* them (publish responses,
  inbox, webhooks) - never something you supply for content they don't
  already know about.

**Conclusion: as currently architected, this feature cannot complete a real
send to a stranger's post discovered via `web_search`, through SocialAPI,
regardless of further ID-resolution engineering on our side.** This isn't a
bug - every other piece (discovery, our own resolve, relevance screening,
and now send) is proven working end-to-end; the one missing piece (turning
an arbitrary public URL into the Graph-style ID SocialAPI's own app needs)
has no free path that this session could find. Options, none of them
something a builder agent can resolve alone:
- File Meta's own Advanced Access review after all (the path this whole
  SocialAPI detour was meant to avoid) - gives *our own* app, not
  SocialAPI's, permission to read a stranger's post by ID directly.
- Ask SocialAPI support whether a paid tier unlocks a broader post-lookup
  capability beyond the connected account's own content graph.
- Narrow the feature's scope to posts that `@mention` `@heyrxlab` specifically
  (within SocialAPI's actual supported scope via `/accounts/{id}/mentions/reply`)
  rather than any post found via search - a materially different feature
  from what was designed above.
- Look for a different third-party provider with a broader grant - the
  2026-11-14 deep-research pass into alternatives (PostPeer, Zernio/Late,
  Ayrshare, Blotato, Unipile, Postiz, Upload-Post, Metricool) found none
  with a confirmed free tier and this specific capability; worth re-checking
  if time has passed before assuming that's still true.

## Pivot, 2026-11-15: this feature no longer replies to anything

Ryan's call, given the structural blocker above: stop trying to act on
someone else's Threads post at all. "heyrxlab replies to a stranger and
tags itself" and "heyrxlab DMs itself" were both considered and ruled
out - the first doesn't solve the ID problem, and the second is flatly
impossible (SocialAPI's own docs: "Threads has no direct messages in the
API" - a Meta platform limitation, not a SocialAPI one). The feature is
now a personal research digest: find interesting "built with AI/Claude"
Threads posts and email Ryan a plain bullet list - no sending to Threads
in any form, so the SocialAPI/ID-resolution problem above is now moot for
this feature rather than solved.

- Discovery widened from "posts asking what you've built with Claude" to
  "posts showing off something interesting built with AI, especially
  Claude" - showcase posts, not just invite-a-reply questions.
- Screening (`AnthropicEngagementClient.screenForDigest`) judges
  "interesting" and writes one short summary line - no app pool, no reply
  draft, no excluded-app policing, since nothing gets published anywhere.
- Delivery is one plain-text email per run (skipped entirely if nothing
  was found) via Resend, to `ryanxu.dev@gmail.com` only - the account's
  free sandbox sender (`onboarding@resend.dev`) can't deliver anywhere
  else, which is fine since that's the only recipient this needs. One
  line per post: `- <summary> — <url>`.
- Removed entirely: `SocialApiClient`, `WorkerThreadsClient.resolvePostId`
  (and its oEmbed/scrape history), the per-candidate send/validation/app-
  pool logic in `run.ts`, the `SOCIALAPI_*` secret and var.
- `engagement_candidates` gained `summary`/`surfaced_at` columns
  (additive-only migration `0012`, matching `0010`'s pattern - SQLite
  can't change a CHECK constraint without a full table recreation, which
  would break every existing "re-running migration N is safe" test in
  this repo). The stored status value `'replied'` is repurposed to mean
  "included in a sent digest" - documented inline in the repository code
  since the literal DB string no longer matches what actually happened.
- Live-tested end to end: a real test email through the deployed worker's
  `ResendClient` landed successfully before this was considered done.

## Addendum, 2026-11-15: drafted replies are back, posting is manual

Ryan still wanted the promotional-reply-with-app-link idea, not just a
summary digest - and raised a fair question: the one successful send
test (own post, correct ID) never needed Meta's own Advanced Access,
because SocialAPI's app already holds it and our connection inherits
that grant. So the real open question was narrower than "are we allowed
to reply to strangers" - it was specifically "can we ever get the
correct Graph-style ID for a stranger's post." That's still unresolved
(a support request to SocialAPI asking exactly this is pending), so
auto-posting to a stranger's post is still blocked on that one fact, not
on permission.

Rather than wait on that, `screenForDigest` now also judges whether a
post *directly invites* a reply (not just showcases a project), and
when it does, drafts one short, truthful reply naming one app from the
same allowlisted pool, with its real URL. The email appends it inline
on the same line as that item (`... — reply: "<draft>"`), so Ryan can
read it and post it himself in the real Threads app - one tap instead
of a fully automated send, with zero dependency on ever solving the ID
problem. If the SocialAPI support answer ever unblocks real ID
resolution for strangers' posts, this same drafted text is what an
auto-send step would use - nothing here needs to change, only a send
step would need adding back.

## Status as of 2026-11-15 (end of session)

**Live-verified end to end with real data**, not just mocks: a forced
run against the two real candidates already sitting in D1 correctly
told the invite-style `@klaudiadev` post ("what's the most interesting
project you've built with Claude?") apart from the showcase-only
`@authenticallymegan` post - only the first got a drafted reply
(naming Personality, with its real URL), the second got only a
summary. One real digest email went out covering both. This is the
strongest evidence yet that discovery, the showcase/invite
distinction, and reply drafting all work correctly together.

**What is and is not automatic, stated plainly because it caused real
confusion this session:** discovery and drafting are fully automatic.
**Posting is not, and nothing in this repo posts a reply anywhere.**
The email's link next to each item is the *original post*, not a reply
- intentionally, since no reply exists until Ryan posts the suggested
text himself in the real Threads app. There is no "link to my reply"
for the system to report, because the system never creates one.

**Open and pending:** Ryan emailed SocialAPI support (`support@social-api.ai`,
account `acc_01M765ZHBGA832HPZFYMB2FVDD`) asking whether there is any
way, even paid, to resolve an arbitrary public Threads post's permalink
to the `platform_post_id` their reply endpoint needs - sent
2026-11-15, awaiting their reply. That answer is the one thing that
could change this design: if they confirm a way to resolve a stranger's
post ID, an auto-send step could be added back using the exact drafted
text this pipeline already produces, with nothing else to change. If
they can't, or don't reply, the draft-in-email / manual-post design
above is the durable state, not a placeholder waiting to be replaced.

## SocialAPI's answer, 2026-11-19: no, not on any tier

Erwan from SocialAPI replied: no way, on any tier today, to resolve an
arbitrary public Threads post's permalink to a `platform_post_id`. The
send side already accepts any public post ID fine — the gap is entirely
the permalink→ID lookup. Threads only exposes other accounts' posts
through its keyword-search and profile-posts endpoints, and Meta hasn't
approved those permissions for SocialAPI's own app yet; they plan to add
a permalink lookup if/when that happens, with no ETA.

This closes the open question from the previous section for good, not
just for now: **the draft-in-email / manual-post design is the durable
state.** Auto-send has no remaining path through SocialAPI. The only
ways it could ever unblock: Meta grants SocialAPI's app those additional
Threads permissions (outside Ryan's or this repo's control, no ETA), or
Ryan independently files his own Meta Advanced Access review for
`threads_content_publish`/`threads_manage_replies` — the exact path this
whole SocialAPI detour was taken to avoid. Neither is worth building
around; no code change follows from this answer.
