# Explore

Explore lets a listener follow any record: who produced it, who played on
it, and where those people go next. Ticket TS-95, issue #64.

Everything is **sourced, never generated**. Each fact is a MusicBrainz
relationship with a link back to the page it came from.

## Pages

| Route                     | What it shows                                                  |
| ------------------------- | -------------------------------------------------------------- |
| `/explore/record/[mbid]`  | A release group: cover, genres, credits, Library link if found |
| `/explore/artist/[mbid]`  | A person: records they're credited on, and their own records   |
| `/explore/release/[mbid]` | Redirects a pressing (release) to its record (release group)   |

Album pages (`/library/...`) are Library-only, so Explore has its own pages
that work for any record on MusicBrainz. The album page and the scan result
link in with "Explore this record".

## Data

- **Credits** (`src/server/services/explore/credits.ts`): release-level,
  recording-level and work-level relationships on one release, merged to one
  row per person per group (Produced by, Written by, Musicians, Arranged by,
  Engineering, Artwork & notes), plus studios and labels. Credits are often
  entered on one pressing only, so up to two releases are tried: vinyl first,
  then the oldest.
- **A person's records**: the artist's release and release-group
  relationships, one row per title, newest first, plus their own discography.
- **The story** (`src/server/services/explore/story.ts`, TS-177): MusicBrainz
  → Wikidata → the English Wikipedia article. Keeps making-of sections
  (background, recording, cover…), never reception or charts; at most 2
  sections, 2 blocks each, about 1,500 characters, shown as plain text. The
  app never names Wikipedia on the page; the CC BY-SA credit the licence
  requires sits behind the story's info button. No such section: the article's opening.
- **Read more**: the publications the article cites (plus its External links
  and Further reading), one per outlet, no databases, stores or charts; then
  MusicBrainz review links. Headline and link only, at most 6.
- **Song Exploder**: their WordPress search, matched on the exact artist
  name; says when the episode's song is on this record. Link out only.
- The story is its own query (`explore.story`) so credits never wait on
  Wikipedia. A 429 or outage caches as partial and retries after a day.
- **Cache**: `ExploreCache` (keys `record:<mbid>`, `person:<mbid>`,
  `story:<mbid>`) with the
  album-detail TTLs: 30 days, 7 days when empty, 1 day when partial. Needs
  `prisma db push` once for its unique index.
- All MusicBrainz calls go through the existing rate lanes (1 request a
  second).

## Learning

Exploring teaches the app, like picking a record in search does. All of it
runs after the response on the background MusicBrainz lane, so pages don't
wait, and Explore queues at most 30 catalogs an hour between them, so fast
browsing or a bot can't take over the lane.

| Visit               | Learns                                                               | Trigger           |
| ------------------- | -------------------------------------------------------------------- | ----------------- |
| A record            | its artist's vinyl catalog                                           | `explore_record`  |
| A person            | what they're credited on, plus their own records (job kind `person`) | `explore_person`  |
| Listeners also play | the top 3 similar artists' catalogs                                  | `explore_similar` |

Jobs are resumable. A job plans once (records sorted by vinyl pressings,
the best signal for what's in people's crates), then decides and learns one
record at a time, saving its place every 5 records. At 230s it stops inside
the 300s function limit and goes back to pending; the next run continues from
the saved plan instead of starting over. Something always comes back for it:

- `ingest-catch-up`, a Vercel Schedule every 15 minutes
  (`/api/schedules/ingest`, needs `CRON_SECRET`), runs due jobs with scans
  first, then CLI, then Explore, then similar artists.
- The next visit that asks for the same artist.
- `npm run vinyl:worker` (no time limit).

Jobs stay cheap on repeat:

- Records already stored are skipped before any lookup, and only new records
  count toward the 40-a-job limit, so each refresh reaches further back.
- An artist's discography and a record's tracklists are cached once
  (`discography:<mbid>` for a day, `releases:<rgid>` for 30 days) and shared
  by the scan picker, Explore, album details and jobs.
- Release pages for the pressing counts stop at 10 (1,000 releases).
- Discogs uses the same one-at-a-time queue as MusicBrainz, with people on
  a page ahead of jobs.
- Records found not on vinyl are remembered for 90 days (`stats.notVinylIds`)
  instead of asking MusicBrainz and Discogs again.
- A person job covers the artist job for the same MBID.
- Person jobs check at most 20 credited records, one MusicBrainz call each,
  and skip Discogs (it's searched by artist name).
- The first 8 learned records get their Explore page built, so the next
  visitor opens them instantly.

Hovering, touching or focusing a credit, record or similar artist builds that
page early (`prefetch: true`). Prefetches aren't visits: they never queue
learning.

## Discovery

Building a record saves one `CreditLink` per credited person (MBIDs, title,
roles). That map grows with use and powers two sections with no external
calls:

- **Dig next** (record page): records sharing the most people with this one,
  leaving out the record's own artist.
- **Often worked with** (person page): people sharing the most records.

**Listeners also play** comes from ListenBrainz similar artists (session
based, cached like the rest of Explore). Names are rendered as text and MBIDs
are validated before they become links.

Deploying needs `prisma db push` for the `CreditLink` collection. Records
cached before this change rebuild once (cache version 3) and join the map.

## Avatars

Artist photos come from Spotify, only when we're sure who it is:

1. **Exact:** the Spotify link on the artist's MusicBrainz page, then one
   batched `GET /v1/artists?ids=` call. Person headers and "Often worked
   with" use only this. Collaborators we don't know yet are looked up after
   the response (at most 10 a request, background lane), and catalog jobs
   fill the artist and their collaborators.
2. **Wikidata:** the artist's Spotify ID (P1902) by MusicBrainz ID (P434),
   many artists in one SPARQL call. Exact, and covers most well-known
   artists whose MusicBrainz page has no Spotify link (Miles Davis).
3. **Name:** a Spotify search counts only when its top exact-name result is
   the only exact-name result with photos. Empty duplicate profiles don't
   block it; several Bill Evanses with photos do, and get the exact lookup.
4. Otherwise: initials. A wrong face is worse than a letter.

Spotify's terms shape the UI and the cache:

- Photos fill their square (cropped to fit), with a 4px radius.
- Tapping a photo opens the artist on Spotify (the required link back); the
  name opens their Explore page.
- Spotify's icon sits on the bottom-right corner of every photo, half
  outside it.
- Only the image URL is cached (`avatar:<mbid>` in `ExploreCache`), for 7
  days; a Spotify failure retries within the hour.

## Coverage

Older jazz, soul and funk records are well credited; many recent releases
aren't. Empty states link to MusicBrainz so people can add credits.

## Next

1. Sound: genres and Discogs styles, MusicBrainz samples.
2. The trail: breadcrumb and share link.
3. The story for people: their Wikipedia background on the artist page.
