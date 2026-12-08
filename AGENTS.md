# AGENTS.md — Algorhythm

**algoRhythm** is a consumer vinyl recognition app: point a camera at a record
cover, detect it, and open the same release across Spotify, Apple Music, YouTube,
Deezer, SoundCloud, and Tidal.

**Tech stack:** Next.js 16 (pages, Turbopack), React 19, TypeScript, tRPC, TanStack React Query, Prisma
(MongoDB), Zod, Tailwind + Motion (`motion/react`), transformers.js (CLIP cover
embeddings) + MongoDB Atlas Vector Search, Vitest, Vercel.

## Agent skills

Engineering skills (Matt Pocock) live under `.agents/skills/` and are linked into
`.cursor/skills/` via `./scripts/sync-cursor-skills.sh`. Product / design / ML
skills are real folders under `.cursor/skills/` and `.claude/skills/`.

### Product bar (default for non-trivial work)

1. **`deepen-task`** — rewrite the ask + external proof
2. **`algorhythm-product-flow`** — pick a track (UX, metric, ML, bug, platform)
3. Playbook trio as needed: **`playbook-build`** / **`playbook-plan`** /
   **`playbook-review`** (always load `references/`)
4. Consumer UI craft: **`design-engineering`**
5. Vinyl model work: **`ml-best-practices`** + **`managing-python-dependencies`**

Overview: `docs/agents/PLAYBOOK-START-HERE.md`

Security: any review touching user input, the shared catalog/index, secrets,
CI, headers, or an LLM/agent/MCP tool follows `.claude/skills/security-harness/`
and the local threat model in `.security/` (gitignored).

### Engineering (after the ask is clear)

Router: **`/ask-matt`**. Common path: grill → domain-modeling → to-spec →
to-tickets → implement (+ tdd) → code-review → pr.

One-time repo config: **`/setup-matt-pocock-skills`**.

### Issue tracker / domain / triage

See `docs/agents/` (run `/setup-matt-pocock-skills` if these files are still
stubs).

## Notion is the project brain

The plan for Algorhythm lives in Notion: [Algorhythm](https://app.notion.com/p/3ad910f00f5944379896dd9b99bb66cc). It holds what the project is, the roadmap, decisions, docs and what needs a person. The rules are in [How we run projects](https://app.notion.com/p/430a631088a48140aa61d205d325b057).

- When a change alters the roadmap, a decision, what the product does or its status, update the Notion page in the same session: the date in the Now box, Roadmap, Decisions and Needs a person.
- Link GitHub issues and PRs from Notion; don't copy them.
- No Notion access? Say so in the PR body and list what the page needs.
- Clients, partnerships and money stay in Notion, never in this repo.

## Branch names

Every branch starts from a ticket in the Notion Project Plan: `TS-<id>/<slug>`.

- `TS-<id>` is the ticket's Task ID; the slug is 2–3 lowercase words, kebab-case
- No ticket yet? Create one first
- Branch from the latest `develop` and open the PR into `develop` (staging);
  `main` is production. Never commit to `main` or `develop`; no username prefixes
- Deploy: a PR from `develop` into `main` titled `Deploy to prod (M/D)`, then a
  PR from `main` into `develop` titled `Sync w/ main (M/D)`

```
❌ feature/soundcloud-official-artist-links-only
❌ george/TS-115-fix
✅ TS-115/fix-links
✅ TS-80/soundcloud-links
```

## Commit message style

When creating a git commit, the message is one short sentence:

- **all lowercase** (including the first word)
- **no Conventional Commits prefix** (`feat:`, `fix:`, `chore:`, scopes in parens, etc.)
- **no special characters** except `&` for 'and', `w/` for with
- **why**, not a file list — keep it to one line

```
❌ Fix(releases): Block URL bypass for non-artist workspaces
❌ block releases URLs when the workspace has no artist identity
✅ block releases urls when the workspace has no artist identity
✅ skip all clients picker when roster has one client
✅ remove hide releases flag & show releases only for artist workspaces
```

## PR title style

PR titles are **not** commit messages. They are a short Title Case headline for the change's intent:

- Few words — theme, not the implementation
- Capitalize principal words; keep short prepositions lowercase (`on`, `onto`, `to`, `for`)
- `&` for and, `w/` for with; no Conventional Commits prefix; no trailing period
- Ticket IDs and details go in the PR body

```
❌ return setup progress on skinny and onboarding clients
❌ Return Setup Progress on Skinny & Onboarding Clients
✅ Expose Client Setup Progress

❌ move client setup onto roster w/ progress rings and verified complete
✅ Move Client Setup onto Roster
```

## Commands

| Command                                                                  | Purpose                                                                                                |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `npm run dev`                                                            | Next.js dev server                                                                                     |
| `npm run build`                                                          | Production build (`prisma generate` + `db push` in prebuild; `SKIP_ENV_VALIDATION=1` skips `db push`)  |
| `npm run type-check`                                                     | `tsc --noEmit`                                                                                         |
| `npm run lint`                                                           | ESLint (config from `@everyonesradio/config`)                                                          |
| `npm run format` / `format:check`                                        | Prettier (config from `@everyonesradio/config`)                                                        |
| `npm test`                                                               | Vitest                                                                                                 |
| `npx prisma studio`                                                      | Inspect Mongo models                                                                                   |
| `./scripts/seed-local.sh`                                                | Schema + vector index + seed covers (see `docs/VINYL_RECOGNITION.md`)                                  |
| `npm run vinyl:seed` / `vinyl:index` / `vinyl:eval` / `vinyl:synth`      | Recognition catalog + accuracy tooling                                                                 |
| `npm run vinyl:status` / `vinyl:remove` / `vinyl:worker` / `vinyl:links` | Catalog upkeep: vinyl status + pruning, remove one album, finish ingest jobs, prefetch streaming links |
| `npm run waitlist:dedupe`                                                | Merge duplicate waitlist emails (dry run without `--yes`)                                              |

Lint, format and CI come from [`@everyonesradio/config`](https://github.com/everyonesradio/config): `eslint.config.mjs` only adds repo options, and `.github/workflows/ci.yml` calls the shared workflow (lint, format check, type-check, tests, build).

## Architecture sketch

```
src/
├── pages/           # Next routes (home waitlist, scan-vinyl, API)
├── components/      # UI (waitlist, vinyl-cover, digital-album, search-card)
├── server/          # tRPC routers + services (catalog, vinyl, links)
├── utils/           # frame crops, trpc client, logger
└── hooks/
├── lib/embeddings/   # shared CLIP embedder (browser worker + Node seeder)
├── server/services/vinyl/  # vector search, match ranking, album links
├── server/services/links/  # pasted music link → album links everywhere
└── workers/         # embedding Web Worker
lib/                 # prisma helper
scripts/             # catalog seeding, vector index, accuracy eval
prisma/              # Mongo schema
```

**Domain note:** `Album` is the record identity (MusicBrainz release group,
with Spotify id/url when matched). Cross-platform links are cached in
`Album.platformLinks` by `vinyl.links`; `links.search` resolves any pasted
music URL. Links come only from exact sources: MusicBrainz URL
relationships and barcodes, official APIs (Spotify Web API, Apple's
iTunes lookup, Deezer), strict artist + title matches. No page scraping.
Resolved links are stored in `LinkIndex` under every platform URL of the
album (and on `Album.platformLinks`), so a known link is one indexed read. (`MusicIDX` was retired; its Mongo collection is left in place.) Recognition and routing are separate
concerns — a bad match must not look verified.

## Boundaries

- Never commit `.env` / secrets
- Streaming links: exact sources only (MusicBrainz, barcodes, official APIs); never scrape platform pages or take a best-guess search result
- Camera + ML paths need fail-safe UX (retry / paste link) when detection misses
- Do not invent API shapes the Spotify/Apple/etc. SDKs don't support — `/research` first
