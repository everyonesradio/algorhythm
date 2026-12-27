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
- **Cache**: `ExploreCache` (keys `record:<mbid>`, `person:<mbid>`) with the
  album-detail TTLs: 30 days, 7 days when empty, 1 day when partial. Needs
  `prisma db push` once for its unique index.
- All MusicBrainz calls go through the existing rate lanes (1 request a
  second).

## Coverage

Older jazz, soul and funk records are well credited; many recent releases
aren't. Empty states link to MusicBrainz so people can add credits.

## Next

1. Story: Wikipedia Background/Recording sections, Song Exploder episode
   links (their WordPress API), and publication links from the article's
   references.
2. Sound and similar: genres and Discogs styles, ListenBrainz similar
   artists, MusicBrainz samples.
3. The trail: breadcrumb and share link.
