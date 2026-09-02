# Resume prompt

Paste this into a fresh Claude Code session started from `~/Developer/flywheel`.

---

Continue the Flywheel project. Context:

- This repo was renamed from `threads-autoposter` to `flywheel` on 2026-09-01.
  The Worker name, D1 `database_name`, and queue names in `wrangler.jsonc` are
  still `threads-autoposter` deliberately. Do not "fix" that mismatch, and read
  spec section 11 before touching any of those names.
- Brainstorming is DONE. Read
  `docs/superpowers/specs/2026-09-01-marketing-app-design.md` (commits `e8086f1`,
  `e955357`) first. It holds every design decision. Do not re-run
  `superpowers:brainstorming`.
- The next step is `superpowers:writing-plans` for **phase 1 only**: the
  `products` registry, dual-tier traffic ingest (Cloudflare Analytics API plus
  per-app `/_marketing/stats` endpoints), the portfolio traffic dashboard, and
  tagged short links.

Before you write the plan, confirm these two prerequisites with me:

1. The Cloudflare deployment (`worker/`, `migrations/`, `src/ports/`,
   `wrangler.jsonc`, `vitest.config.ts`, `tests/`) is still untracked in git. It
   is the code running the live campaign and needs committing first.
2. `render.yaml` has `autoDeploy: true` on `main`, so any push redeploys Render.
   Spec section 9 says retire Render before the first new table, because two
   instances writing separate SQLite files would corrupt the outcome record.

Hard rule, still in force: **draft only**. Never publish or schedule any post to
the live `@quirky.gg` account without my explicit per-post approval. Prior
approval never carries to the next post.

Also check whether my project memory loaded. It was keyed to the old path
`-Users-ryan-xu-Developer-threads-autoposter`. If the Flywheel memory is
missing, move it to the new path key before continuing.

Read the spec, ask me about the two prerequisites, then write the phase 1 plan.
