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

Exploring teaches the app, like picking a record in search does. Opening a
record queues its artist's vinyl catalog (`explore_record`); opening a person
queues theirs (`explore_person`). It runs after the response on the
background MusicBrainz lane, so pages don't wait, and skips anyone learned in
the last 30 days. Explore queues at most 30 catalogs an hour, so fast browsing
or a bot can't take over the lane. Learned records get cover embeddings
(scans recognise more) and streaming links.

## Coverage

Older jazz, soul and funk records are well credited; many recent releases
aren't. Empty states link to MusicBrainz so people can add credits.

## Next

1. Sound and similar: genres and Discogs styles, ListenBrainz similar
   artists, MusicBrainz samples.
2. The trail: breadcrumb and share link.
3. The story for people: their Wikipedia background on the artist page.
