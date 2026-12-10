# Public Library — scope

A public library of the vinyl records crate diggers have actually found and
scanned, worldwide. Every record someone scans goes into the library on its
own, alongside the streaming links they already get. The library shows every
record people have scanned.

The library is not the recognition index. Albums and their vectors are what
the app can recognise; the library is what people actually scanned. Adding a
find never stores a vector or confirms a scan.

Status: **built** — automatic adding from the drawer (with Remove) and the
`/library` page: a grid of tilted CSS 3D covers, Recent / Most scanned, genre and
decade filters, and a counter. Tapping a record opens the album drawer with
its streaming links, a short "about"
from Wikipedia, the tracklist and a "Reviews & more" row, plus a shareable
page per album. No accounts, handles or paid features.

Decided on 2026-11-14: no events or pop-ups on the platform. A scanned record
goes into the library automatically; covers are Spotify's art first, then
MusicBrainz (Cover Art Archive). No notes in V1: a find is the record and the
date, which also means no reporting or moderation.

Decided on 2026-11-13: the library is open and anonymous (no handles or
profiles until the music-education, "Letterboxd for music" phase in the PRD)
and there's no city field. It's called the Library.

## Why

- **It makes algoRhythm a community, not a utility.** A scan becomes a
  contribution: "scanned by 14 collectors" is a reason to scan that a link isn't.
- **It closes a gap the launch simulation found:** there was no shareable page
  for a scanned record. A library album page is that page.
- **It becomes open data** for Music Tech Hackathon 2027: real records, really
  found, by real people.
- **It's the opposite of the closest competitor.** VinylScan keeps your
  collection private (on the device and in iCloud) behind a paywall. This is
  public, free and shared.

## What we learned from the references

Checked on 2026-11-12 by loading both sites.

### The Playlist Archive (theplaylistarchive.com)

- **Adding is one field:** "Paste a Spotify or Apple Music playlist link to add
  it to the archive", then "Add to Archive". No login, no other fields; the
  curator name comes from the platform.
- **Each entry stores** a title, curator, gradient, cover image (from Spotify),
  the link and the platform (from its public `/api/playlists` endpoint).
- **Browsing is a single grid,** 24 per page, of cards with a tilted cover,
  title and "by {curator}". A running counter on the hero ("0000018 playlists
  shared"). No search, filters or sorting were visible.
- **Clicking a card opens the playlist on the platform**; there is no entry page
  on the archive itself.
- **The 3D covers are CSS 3D transforms, not WebGL:** no `<canvas>` on the page,
  38 elements with 3D transforms. That's why a whole grid of them stays light.
- **It is small:** 18 playlists at the time, two of them from Everyone's Radio.

What to take: the one-step add, the counter, the calm grid of tilted covers done
in CSS. What to add: album pages (so a find has somewhere to live and be
shared), filters, and protection against junk, which a paste-any-link form
doesn't have.

### VinylScan (vinylscan.app)

From its site and the app screenshots shared in the team:

- **Scans the cover or the record label.** "Our advanced AI recognition works
  with both the record label and album artwork." Label scanning is the answer
  to generic company sleeves, which collectors asked for in the simulation.
- **The record page** shows release chips (year, 12", 33 RPM, format, label,
  country, barcode), a market value (low / typical / high, "based on actual
  sold records"), "About this record", an artist story and a Side A / Side B
  tracklist. It claims matrix numbers, condition grading and value history.
- **The collection is private:** stored on the device and in the user's iCloud.
- **Paywall:** unlimited scans and the full collection need Premium. The FAQ
  says "$3.99/week or $29.99/year"; the app's paywall showed $24.99/year.
- **One thing not to copy:** its "About this record" text called the scanned
  copy "the widely released 2022 repress … identified by the standard cover
  art". The original and the repress share that cover art, so the cover can't
  tell them apart. This reads like generated text guessing, presented as fact.

What to take: the tracklist with sides, the release chips, an album and artist
story. What not to take: unsourced generated text, and anything about pressing
or value we can't back up.

## Principles

1. **Only real finds.** A record can be added only from a scan made in the last
   30 minutes (the window the app already enforces for confirming a scan).
   Every entry is a record someone held. This is also the main anti-spam
   measure, without needing accounts.
2. **No user photos.** The library shows the album's cover: Spotify's art
   first, then Cover Art Archive. Never the user's photo, and not Discogs
   pressing photos (lower quality).
   The app only ever receives a vector from the phone, so there's nothing to
   moderate in images.
3. **Open and anonymous.** No accounts, handles or profiles yet: a find is the
   record and the date. Profiles come with the
   music-education phase ("Letterboxd for music"). No location field; diggers
   don't have to reveal their sources.
4. **Facts are sourced.** Tracklists from MusicBrainz, stories from Wikipedia
   with attribution and a link. No generated "about" text. Pressing claims only
   when we know the pressing (a Discogs variant matched, or later the barcode
   or label).
5. **Open by default.** Library data (album, date) is part of the open
   dataset.

## Phase 1 (no accounts)

### Flows

**A scan adds the find (result drawer)**

1. When a scan identifies a record (a confident match, a candidate the person
   picked, or a record they picked by artist), the drawer adds it to the
   library and shows "In the library · First scan" (or "Scanned 15 times")
   with **See it** and **Remove**.
2. Each phone counts once per record: scanning it again returns the same
   find. Answering "No, show others" takes the find back out; picking the
   right record adds that one instead.

**Browse the library (`/library`)**

- A counter: records and finds.
- A grid of tilted covers (CSS 3D, like The Playlist Archive): cover, title,
  artist and "Scanned N times".
- Sort: **Recent** (default) or **Most scanned**.
- Filter: genre and decade.
- 24 per page with "Load more".

**Album page (`/library/{album}`), shareable**

- The cover in 3D (three.js, the existing `Vinyl3D`): the album's Spotify
  art, or Cover Art Archive when Spotify doesn't have it.
- Release chips: year, label, country, and the format from the pressing when
  known.
- Streaming links (existing, exact).
- **Tracklist** from MusicBrainz, split into sides when the pressing is known
  (from Discogs).
- **About the album** and **About the artist**: Wikipedia summaries, each with
  "From Wikipedia" and a link. Hidden when there isn't one.
- **Reviews & more:** links to the album on AllMusic, Metacritic, Rate Your
  Music, Genius and Discogs (Wikidata IDs) and to reviews editors linked in
  MusicBrainz (Pitchfork, BBC Music…), one per site. Review scores only when
  Wikidata records them with a scale and a source. Links only: published
  review text isn't ours to copy.
- "Scanned 14 times" in the header.
- Open Graph image: the cover plus "Scanned N times", so links to it look good in
  group chats and on social.

**Taking a find down**

- The device that added a find can remove it (a device key, below).

### Data model

```prisma
model LibraryEntry {
  id            String   @id @default(auto()) @map("_id") @db.ObjectId
  albumId       String   @db.ObjectId
  album         Album    @relation(fields: [albumId], references: [id], onDelete: Cascade)
  scanId        String   @unique @db.ObjectId // one find per scan
  deviceKeyHash String   // lets the same device remove it
  createdAt     DateTime @default(now())

  @@index([albumId, createdAt])
  @@index([albumId, deviceKeyHash])
  @@index([createdAt])
  @@index([deviceKeyHash, createdAt])
}
```

On `Album`, cached (no new collection):

- `libraryCount Int?`, kept in step with entries, for "Scanned N times" and
  "Most scanned".
- `extra.tracklist`: tracks from MusicBrainz. Side positions are stored per
  pressing (keyed by Discogs release id) when known.
- `extra.about`: `{ album?: { text, url }, artist?: { text, url }, fetchedAt }`
  from Wikipedia.

**Device key.** On first add, the browser creates a random key and keeps it in
`localStorage`. The server stores only its hash. It's what lets "remove my
find" work without accounts. It can be cleared by the browser; Phase 2 accounts
fix that.

### API (tRPC)

| Procedure                                         | Does                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `library.add({ scanId, albumId, deviceKey })`     | **Built.** Called by the drawer once a scan identifies a record. Checks the scan is fresh and identified this album, stores the entry, recounts `libraryCount`. Never confirms the scan or stores vectors. One find per phone per record; a corrected scan moves its find; 120 adds per device per hour |
| `library.remove({ entryId, deviceKey })`          | **Built.** From the phone that added it                                                                                                                                                                                                                                                                 |
| `library.list({ sort, genre?, decade?, cursor })` | The grid, 24 at a time                                                                                                                                                                                                                                                                                  |
| `library.album({ albumId })`                      | Album page: album, links, tracklist, about, recent finds                                                                                                                                                                                                                                                |
| `library.stats()`                                 | The counter                                                                                                                                                                                                                                                                                             |

Rate limit on `add` per device key.

### Where the album information comes from

| Field                    | Source                                                                              | When fetched                                                 |
| ------------------------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Tracklist                | MusicBrainz release with `inc=recordings+media` (prefer an official vinyl release)  | First album-page view, then cached; prefetched during ingest |
| Sides (A1, B1…)          | The matched Discogs pressing's tracklist, when the pressing is known                | Same                                                         |
| About the album          | Wikipedia summary, reached through the release group's Wikidata link in MusicBrainz | Same; cached 30 days                                         |
| About the artist         | Wikipedia summary via the artist's Wikidata link                                    | Same                                                         |
| Pressing format, country | Discogs pressing that matched, when known                                           | Already stored with variant vectors                          |

Verified on 2026-11-12 with Frank Ocean's _Blonde_:

- **MusicBrainz → Wikidata → Wikipedia works.** The release group links
  Wikidata `Q26450992`; its English Wikipedia sitelink is "Blonde (Frank Ocean
  album)"; the REST summary returns a clean extract and page URL. Three
  requests, cached after the first view. Wikipedia text is CC BY-SA: show
  "From Wikipedia" with a link, and keep it unedited.
- **MusicBrainz tracklists don't reliably carry sides.** _Blonde_'s 2022 US
  12" vinyl is one medium numbered 1–17. Sides appear only where editors
  entered A1-style positions. The Discogs master is also numbered 1–17.
- **Discogs vinyl releases do carry sides, and they differ by pressing.** One
  2016 LP on Discogs runs A1–A5 then B1 "Skyline To"; the VinylScan
  screenshot showed seven tracks on side A. So sides come only from the
  pressing that matched. Without a known pressing, show one continuous
  tracklist rather than invent a side split.

### Performance

- **Grid:** CSS 3D transforms only. No WebGL in the grid: dozens of three.js
  canvases would overwhelm a phone.
- **Images:** the 500 px Cover Art Archive or 640 px Spotify art, lazy-loaded,
  with the Discogs proxy (`/api/cover`) only where needed.
- **Album page:** one three.js canvas, as in the drawer today. Tracklist and
  about are cached on the album, so a repeat view is a database read.
- **Counts:** `libraryCount` on the album, so "Most scanned" is one indexed sort.

### Safety and privacy

- No accounts, handles, emails or user photos in Phase 1.
- No location field.
- No user-written text, so nothing to moderate.
- Removal by the device that added it; anything else by request.

### Measuring it

- Share of finds removed right after scanning (wrong match or not wanted).
- Finds per collector; repeat collectors.
- Album-page views from outside the app (shared links).

### Out of scope for Phase 1

Accounts, personal crate pages, following, maps, prices or value, condition,
export, notes or comments, and label or matrix scanning.

## Phase 2 — profiles, with the music-education phase ("Letterboxd for music")

- **Accounts by email link,** so a digger's finds carry across devices.
  **Built** (TS-74): Better Auth, separate from FanSync
  ([ADR 0001](adr/0001-accounts-better-auth.md)). Off until
  `BETTER_AUTH_SECRET` is set.
- **Claiming finds.** **Built.** On `/account`, a signed-in phone's anonymous
  finds move into the crate. A record already in the crate from another phone
  stays anonymous, so each record shows once per crate. Library counts don't
  change.
- **Crate pages** at `/@handle`: everything a digger has found. **Built.**
  Public once a handle is picked (rewritten to `/crate/[handle]`). Handles are
  3–30 lowercase letters, numbers, dots or underscores; app routes are
  reserved.
- **Following** diggers whose finds you like. **Built:** follow from a crate
  page; `/account` shows the latest finds from crates you follow. Who you
  follow is private; follower counts are public.
- **Export** a crate as CSV. **Built:** `/api/crates/:handle/csv`. Formula-like
  cells are prefixed so spreadsheets don't run them. Rekordbox later.
- **A coarse map** of where records are being scanned (city level, opt-in only).
- **Label scanning** for generic company sleeves (as VinylScan does), feeding
  pressing identification (see `PRESSINGS_AND_PRICES.md`).

## Decisions

1. **Name:** the Library. ✔
2. **Credit:** none yet. Open and anonymous until profiles arrive with the
   music-education phase. ✔
3. **Notes:** none in V1. ✔ (2026-11-14)
4. **Adding:** automatic for every scan that identifies a record, with
   Remove in the drawer. ✔ (2026-11-14)
5. **Events:** none on the platform. ✔ (2026-11-14)
6. **Covers:** Spotify art first, then Cover Art Archive; no Discogs pressing
   photos. ✔ (2026-11-14)

## Build plan (Phase 1)

| Step | Work                                                                                       | Size         |
| ---- | ------------------------------------------------------------------------------------------ | ------------ |
| 1    | `LibraryEntry` model, `libraryCount`, `library.add/remove` with scan checks and rate limit | M · **done** |
| 2    | Automatic add from the drawer: remove, device key                                          | M · **done** |
| 3    | `/library` grid with CSS 3D covers, sort, filters, counter                                 | M · **done** |
| 4    | Album page: tracklist and about fetching + caching, OG image                               | L · **done** |
| 5    | Tests, docs, the open-dataset export including finds                                       | S            |
