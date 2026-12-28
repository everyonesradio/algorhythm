# Vinyl recognition: how it works and how it scales

## TL;DR

We do **image retrieval**, not image classification.

Each album cover in the catalog is turned into a vector (an "embedding") by a
pretrained vision model and stored in MongoDB. When someone points their phone
at a record, the browser runs the same model on the camera frame and asks
MongoDB Atlas Vector Search for the nearest stored cover. The nearest cover is
the album. Adding an album means inserting a row, with no retraining.

```
 SEED (offline, scripts/seed-covers.ts)
 MusicBrainz ──► metadata (title, artist, year, genres, tags)
 Cover Art Archive ──► front cover ─┐
 Spotify search ──► id/url + art ───┼─► CLIP embed ─► CoverEmbedding (N per album)
 sharp augmentations ───────────────┘                  Album (metadata)

 SCAN (browser, /scan-vinyl)
 camera ─► guide-square crop ─► Web Worker: CLIP embed (same weights)
        ─► tRPC vinyl.identify(vector) ─► $vectorSearch top-K
        ─► group by album, threshold + margin ─► matched | ambiguous | none
        ─► drawer: 3D cover, metadata, streaming links (existing link service)
        ─► "Right record? Yes" ─► vinyl.confirm ─► user_scan vector (flywheel)
```

## Why the original plan changed

The PRD planned a custom TF.js model trained to output `artist_albumName`
labels. That is a **classifier**, and classifiers break down for this problem:

|                 | Classifier (`artist_album` labels)                  | Retrieval (embeddings + vector search)         |
| --------------- | --------------------------------------------------- | ---------------------------------------------- |
| Add a new album | Collect ~40 photos, relabel, retrain, redeploy      | Insert one row                                 |
| Catalog size    | Hundreds of classes before accuracy collapses       | Millions (ANN index)                           |
| Training data   | Labelled photos per album, which we don't have      | None; one cover image per album is enough      |
| Unknown record  | Forced to pick a known label (confident and wrong)  | Low similarity, "not found"                    |
| Model output    | A string to split and search Spotify with (fragile) | A database id with metadata and links attached |

The COCO-SSD object detector was also removed. COCO has no "album cover"
class, and the guide square on screen does the job of detection for now (see
roadmap).

## What was built

| Piece                                                       | Where                                                            |
| ----------------------------------------------------------- | ---------------------------------------------------------------- |
| Model registry (CLIP ViT-B/32 default, DINOv2-small alt)    | `src/lib/embeddings/config.ts`                                   |
| Isomorphic embedder (same code in browser + Node)           | `src/lib/embeddings/embedder.ts`                                 |
| Browser Web Worker                                          | `src/workers/embed.worker.ts`, `src/hooks/use-cover-embedder.ts` |
| Camera + guide crop + motion gate + upload fallback         | `src/pages/scan-vinyl/index.tsx`, `src/utils/frame-crop.ts`      |
| tRPC `vinyl.identify / confirm / album / stats`             | `src/server/api/routers/vinyl.ts`                                |
| Vector search (Atlas `$vectorSearch`, or local brute force) | `src/server/services/vinyl/index-search.ts`                      |
| Ranking: best-per-album, threshold + margin decision        | `src/server/services/vinyl/ranking.ts`                           |
| Schema: `Album`, `CoverEmbedding`, `ScanEvent`              | `prisma/schema.prisma`                                           |
| Seeder (MusicBrainz + CAA + Spotify + augmentations)        | `scripts/seed-covers.ts`                                         |
| Vector index creation                                       | `scripts/create-vector-index.ts`                                 |
| Accuracy/threshold evaluation on real photos                | `scripts/eval-recognition.ts`                                    |

Privacy and cost: camera frames never leave the device. Only a 512-float
vector (~2 KB) is sent per attempt. The server does no ML work at all; it runs
one indexed query.

## Running it

**Fastest path:** `./scripts/seed-local.sh` (or `npm run vinyl:seed:local`).
It checks Node, creates `.env`, pushes the schema, creates the vector index
and seeds `seeds/albums.example.json`. Add `--docker` to start MongoDB Atlas
Local (real `$vectorSearch`, no Atlas account) on port 27018. Any other flags
pass through to the seeder, e.g. `./scripts/seed-local.sh --tag afrobeats
--limit 100 --augment`.

Step by step:

1. **MongoDB Atlas.** `$vectorSearch` needs Atlas; the free M0 tier is fine.
   Put the connection string in `DATABASE_URL`.
   - No Atlas yet? Set `VECTOR_SEARCH_MODE=local` to brute-force in Node
     (fine up to a few thousand covers), or run the
     `mongodb/mongodb-atlas-local` Docker image, which supports
     `$vectorSearch` locally.
2. Push the schema and create the vector index:
   ```bash
   npx prisma db push
   npm run vinyl:index
   ```
3. Seed. Spotify credentials are optional but recommended
   (`SPOTIFY_CLIENT_ID` / `SPOTIFY_CLIENT_SECRET`, server-only):
   ```bash
   npm run vinyl:seed -- --file seeds/albums.example.json --augment
   npm run vinyl:seed -- --artist "Amaarae" --artist "Little Simz" --limit 20
   npm run vinyl:seed -- --tag afrobeats --tag "neo soul" --limit 200 --augment
   ```
   MusicBrainz allows 1 request/second, so expect ~2-3 s per album. 1,000
   albums take about 45 minutes. Re-runs skip albums that are already embedded.
4. `npm run dev` and open `/scan-vinyl` on a phone. The camera needs HTTPS
   on anything except `localhost`; use `ngrok` / `cloudflared` or a Vercel
   preview to test on a device. The first visit downloads the q8 CLIP
   vision weights (about 88 MB) plus the ONNX/WASM runtime; the browser
   caches them afterwards. That is heavy on mobile data. See model proposal 2
   for a much smaller option.
5. **Calibrate.** Photograph 30-50 of your own records, name each file
   after its MusicBrainz release-group id, add a few records that are _not_
   in the index, then:
   ```bash
   npm run vinyl:eval -- --dir ./eval-photos
   ```
   Adjust `DEFAULT_THRESHOLDS` in `ranking.ts` so "wrong auto-matches" is 0.
   No photos yet? `npm run vinyl:synth -- --out ./eval-synthetic` renders
   phone-style shots of every seeded cover plus covers _not_ in the index,
   which `vinyl:eval` can score the same way.

## Measured results (synthetic photos)

First real run, CLIP ViT-B/32, local MongoDB 8.0, brute-force search mode:

- Seeded **29 of 30** example albums from live MusicBrainz + Cover Art
  Archive, 4 vectors each (catalog + 3 augmentations), 116 vectors total.
  One album has no front cover on CAA; archive.org returns intermittent
  HTTP 500s, which the seeder now retries.
- Eval set: 58 synthetic phone shots of the seeded covers (tilt, table
  background, glare, colour cast, JPEG 45-70, rendered differently from the
  seed-time augmentations) and 15 covers that are not in the index.

|                                  | Result                                            |
| -------------------------------- | ------------------------------------------------- |
| Top-1 accuracy                   | 100% (58/58)                                      |
| Wrong auto-matches               | 0                                                 |
| Correct top-hit similarity       | min 0.763, median 0.881                           |
| Best similarity of a wrong album | max 0.707                                         |
| Decisions at `match = 0.82`      | 50 auto-matched, 8 "is it one of these?", 15 none |

Caveats: the catalog is tiny (more look-alike covers raise wrong-album
scores), and synthetic shots aren't real photos (no shrink-wrap, sleeve
wear or real lens distortion). Re-run with real photos and a bigger catalog
before tuning further. Known data issue: MusicBrainz fuzzy search matched
"Fela Kuti – Zombie" to the compilation "Na Poi / Zombie"; seed by `mbid`
in the list file when a title is ambiguous.

## Alternative covers & pressings (Discogs)

MusicBrainz is weak on vinyl pressings (MM..FOOD: 2 vinyl releases, no art;
Showbiz!: none). Discogs lists every pressing with photos of the actual
sleeve: MM..FOOD has 21 vinyl versions, including 2024 reissues with
entirely different artwork.

`--variants` (seeder, needs `DISCOGS_TOKEN`) finds the album's Discogs
master, embeds every vinyl pressing's thumbnail (CDN, no API cost), keeps a
**diverse** set (farthest-first, skipping near-duplicates ≥ 0.95, max 6) and
stores them from the 600px photo as `variant` vectors. About 8 API calls per
album, within Discogs' 60 requests/minute.

Measured on MM..FOOD's 2024 alternative-art photos:

|                                               | Auto-matched | Offered as a candidate |
| --------------------------------------------- | ------------ | ---------------------- |
| Without variants                              | 0 / 13       | 9 / 13                 |
| With variants (photos not stored as variants) | 6 / 9        | 9 / 9                  |

Discogs also fills gaps: albums MusicBrainz doesn't have are built from
Discogs automatically (Ojerime, Zogo, Jazz in the Classroom), and every
Discogs-matched album gets its **label** and **styles** ("Boom Bap"). The
album sheet credits Discogs, as its API terms require. Images are linked,
never re-hosted.

**Scans add pressings too.** When a scan identifies an album (match,
"Yes, that's it", or a pick), that album's Discogs pressings are added in
the background before the artist's catalog ingest (`album-pressings.ts`):
about 8 Discogs calls, done once per album per 30 days (misses retry after
7). Tested: scanning Voodoo added 6 pressings plus label Virgin and styles
Soul, Funk, Neo Soul within 16s. Each variant vector stores its Discogs
release id, so a match can later say which pressing the user is holding.
The artist's _other_ albums don't get pressings automatically (a 38-album
catalog would take ~5 minutes at Discogs' rate limit); they gain them the
first time one of them is scanned.

Discogs search is literal about punctuation: "D’Angelo" (curly, as
MusicBrainz writes it) finds nothing, so queries are normalised first.

## When the record isn't in the catalog yet

A scan that isn't a confident match never dead-ends:

1. **"Is it one of these?"**: up to 3 near albums (similarity ≥ 0.76).
2. **"Not sure yet. Is it by…"**: up to 3 _artists_ of the nearest covers,
   plus artist search (MusicBrainz). Artist style carries over between
   records, but weakly: on unseen covers the right artist was suggested
   for GNX, untitled unmastered., When I Get Home and Promise, and missed
   for Endless and SOS. That's why search is always there.
   Guesses need similarity ≥ 0.68: below that every cover is loosely near
   the same few "hub" artists, so an unknown record got the same guesses
   every time. Artists a user passed on aren't offered again that session.
   With no guess, the camera still opens this sheet (after ~3s of an unknown
   cover) with the artist search focused, and "Search instead" opens it on
   the current frame at any time.
3. **The artist's records**: shown newest-first instantly, then re-ordered
   by how much each cover looks like the scan. The browser embeds the
   thumbnails with the same model (tested: GNX, SOS, Gemini Rights, Lost &
   Found and Promise all landed #1). Max 3 rows + "See all".
4. **Picking a record** (`vinyl.pick`) adds it to the catalog with the
   user's scan as its first vector, so the next scan matches it.

### Scans grow the catalog

Every identified record (a confident match, "Yes, that's it", or a pick)
starts vectorising **that artist's vinyl catalog** in the background:
albums + EPs from MusicBrainz that were pressed on vinyl, 6 vectors each
(`IngestJob`, `src/server/services/catalog/`).

**Vinyl first.** Vectors are what the search index (and its memory) scales
with, and a mixtape nobody can hold never gets scanned. Each release group
gets a `vinylStatus` (`catalog/vinyl-status.ts`): MusicBrainz official
releases with a vinyl medium (one browse per artist page), else Discogs
official vinyl releases (bootlegs, flagged "Unofficial Release", don't
count), else "unknown" (re-checked on the next run). On the 140-album dev
catalog: 88 on vinyl, 52 not (mostly mixtapes, singles and digital-only
EPs), and those 52 held 35% of the vectors. Picking a record by hand still
adds it whatever its format: someone is holding it. Clean up an existing
catalog with `npm run vinyl:status` (then `-- --prune` / `--prune --yes`).

It runs inside the same request via
Vercel `waitUntil`; one job per artist, refreshed after 30 days, retried up
to 3 times. Picking GNX in a test grew Kendrick Lamar from 2 to 28 albums
in 165s. `npm run vinyl:worker` finishes anything cut short (e.g. a
function timeout); it's safe to schedule.

Deploy notes: the server now runs CLIP on CPU. `next.config.mjs` excludes
onnxruntime's CUDA provider and other platforms (function ~161MB) and
explicitly includes `libonnxruntime.so.1`, which the file tracer misses.
Model weights download to `/tmp` on first use. The tRPC route asks for
`maxDuration: 300`; the effective limit depends on the Vercel plan.

## Distance robustness (close-ups and far shots)

People hold records at every distance, so scans are matched at several
scales and the catalog stores partial-cover views:

- **Multi-crop scans.** Each camera tick embeds the guide square plus one
  alternating extra crop (the whole visible width, or a smaller centre).
  Uploads try 3 crops. The server searches each and keeps the most useful
  result (`pickBestView`).
- **Close-up catalog views.** `--augment` also stores the central 75% and
  55% of each cover (`source: "closeup"`), so a sleeve that overflows the
  frame matches a partial view instead of the whole cover.

Synthetic eval (29 albums, 58 positives + 15 unknown covers per set):

| Set                            | Top-1 before | Top-1 after | Wrong auto-matches after |
| ------------------------------ | ------------ | ----------- | ------------------------ |
| Normal framing                 | 100%         | 100%        | 0                        |
| Far (sleeve ~40% of frame)     | 29%          | 83%         | 0 (was 1)                |
| Close (~65% of sleeve visible) | 86%          | 100%        | 1                        |
| Very close (~50% visible)      | 66%          | 95%         | 1                        |

`candidate` was raised to 0.76: with more crops, plain or noisy images
scored ~0.73 against minimalist covers (hubness). The two remaining close-up
errors both land on the same album, a hub for tight skin-tone crops; the
next step is hubness correction (penalise albums that score well against
everything), calibrated on real photos rather than synthetic ones. Re-run:

```bash
npm run vinyl:eval -- --dir ./eval-close --crops 1,0.88,0.55
```

## Model proposals

### 1. Start with CLIP ViT-B/32 (default, shipped)

Pretrained, no training needed, 512-d, about 150-400 ms per frame on a mid-range
phone (WASM). Robust to lighting and angle, and it shares a space with text,
which unlocks two extras for free later:

- **Text search:** "the album with the baby in the pool" → text embedding →
  same vector index.
- **Zero-shot visual tags:** compare cover vectors to prompts such as
  "psychedelic artwork" or "minimal typography" to auto-tag covers for the
  genre/discovery side of the product.

### 2. A/B against DINOv2-small (already wired, one flag)

DINOv2 is self-supervised and often better at _instance_ retrieval ("this
exact artwork, photographed") than CLIP. It is also about 4x smaller (22M
params, roughly 25 MB at q8 vs about 88 MB), which matters a lot for a
first-time mobile visitor. If it matches CLIP's accuracy on your photos, it
is the better default for mobile. To compare: seed with
`--model dinov2-small`, add a second vector index for 384 dims, and run
`vinyl:eval` with each model. Keep whichever wins top-1 on **your** photos.

### 3. Close the photo ↔ digital gap (the main accuracy lever)

Catalog vectors come from clean scans; queries come from phones (glare,
shrink-wrap, angle, sleeve wear). In order of effort:

1. **Augmented vectors** (shipped, `--augment`): 3 photo-like variants per
   cover stored as extra vectors.
2. **Multiple sources per album** (shipped): Cover Art Archive and Spotify
   artwork are different scans/crops of the same cover.
3. **User-confirmed scans** (shipped): every "Yes, that's it" stores the
   real camera vector (capped at 25 per album). Popular records get more
   accurate as people use the app. A camera vector also captures the desk,
   light and hand around the record, so it can lift an album at most 0.07
   above its best cover score and never makes a match on its own
   (`CAMERA_LIFT`, `CAMERA_ONLY_MAX` in `ranking.ts`). Without that cap, the
   next record held in the same spot matched the previous one (seen
   2026-11-14: 0.862 against an 8-second-old camera vector, 0.731 against
   the album's own covers).
4. **Fine-tune a projection head** (next): a small linear/MLP layer on top
   of frozen CLIP, trained contrastively on (phone photo, catalog cover)
   pairs. The `ScanEvent` confirmations _are_ that training set. The output
   stays a vector, so nothing else changes.
5. **Pressing/edition disambiguation:** many releases share near-identical
   art. Group by release group (done), and later let the user pick the
   pressing (Discogs data) when it matters for pricing or collection features.

### 4. Cover localisation (replaces the guide square)

Train a tiny one-class detector ("record sleeve") or use a document-corner
detector to find the four corners, then perspective-warp to a flat square
before embedding. This lifts accuracy at angles and removes the need to aim.
A one-class detector (e.g. EfficientDet-Lite0, `vinyl_cover`) suits _this_
job, not naming albums.

### 5. OCR / VLM fallback for long-tail records

When the result is `none` or stays `ambiguous`, OCR the crop (Tesseract.js
in-browser, or a vision LLM server-side) for artist and title text, then
search MusicBrainz and Spotify by text. If the user confirms, **seed that
album on the fly**, so the catalog grows from real usage.

## Scaling plan

| Stage      | Catalog       | What to do                                                                                                                                                                                                                                                                         |
| ---------- | ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Now**    | 1k-10k albums | Atlas M0/M10, current code. Seed from curated lists, tags and artists.                                                                                                                                                                                                             |
| **Growth** | 100k-1M       | Use **int8/binary quantization** in the Atlas index (`"quantization": "scalar"`), roughly 4× less RAM. Dedicated Search Nodes. Bulk-seed from the MusicBrainz database dump and CAA instead of the rate-limited API. Batch-embed on a GPU box (thousands/min) instead of a laptop. |
| **Large**  | 1M-10M+       | Move to Matryoshka/PCA 256-d vectors, shard by popularity tier (hot index of most-scanned albums first, full index second), cache identify results per vector bucket.                                                                                                              |

Product and data loop:

- **Catalog growth from demand:** log `none` results (vector + optional
  OCR text) and enrich the albums people actually try to scan first.
- **Metadata expansion (Genre Resource Platform):** `Album.genres/tags`
  already come from MusicBrainz. Next sources: Discogs (styles, label,
  pressing, credits), Wikidata/Wikipedia (history), Last.fm (similar
  artists). The `extra` JSON field holds these without schema churn. This
  feeds the "what makes it sound the way it does" discovery features
  directly from a scan.
- **Ops:** add a TTL index on `ScanEvent.createdAt` for unconfirmed scans,
  rate-limit `identify` per IP, and track `matched/ambiguous/none` rates and
  confirm/reject rates as the main quality dashboard.

## Licensing notes

- Cover Art Archive images are mostly uploaded by the community. Using them
  to compute vectors and linking to them is standard practice, but **don't
  re-host the images**; link to CAA/Spotify URLs (the code does this).
- Spotify's developer terms restrict using Spotify content to train ML
  models. We embed Spotify artwork with an off-the-shelf model (no training).
  If you fine-tune (proposal 3.4), train only on CAA images and user photos.
- MusicBrainz data is CC0.
