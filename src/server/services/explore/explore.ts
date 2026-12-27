import type { Prisma, PrismaClient } from "@prisma/client";

import type {
  CatalogAlbum,
  MbArtistCredits,
  MbCreditRelease,
  MbReleaseGroup,
  MbTrackRelease,
} from "@/server/services/catalog/musicbrainz";
import {
  coverArtUrl,
  toCatalogAlbum,
} from "@/server/services/catalog/musicbrainz";
import {
  creditCandidates,
  creditCount,
  creditsFromRelease,
  isEmptyCredits,
  type Person,
  personFromArtist,
  type RecordCredits,
} from "@/server/services/explore/credits";
import {
  type ExploreStory,
  mergeReading,
  type Reading,
  readingFromReviewUrls,
  readingFromWikipediaHtml,
  songExploderFor,
  storyFromWikipediaHtml,
  type WikipediaStory,
} from "@/server/services/explore/story";
import {
  DETAILS_TTL_MS,
  EMPTY_TTL_MS,
  PARTIAL_TTL_MS,
} from "@/server/services/library/album-details";
import { albumPath } from "@/utils/album-path";

// 2: records carry track titles.
const CACHE_VERSION = 2;

export type ExploreDeps = {
  releaseGroup: (mbid: string) => Promise<MbReleaseGroup>;
  releases: (rgMbid: string) => Promise<MbTrackRelease[]>;
  releaseCredits: (releaseId: string) => Promise<MbCreditRelease>;
  artist: (mbid: string) => Promise<MbArtistCredits>;
  discography: (artistMbid: string) => Promise<MbReleaseGroup[]>;
};

type Cached<T> = {
  version: number;
  fetchedAt: string;
  partial: boolean;
  empty: boolean;
  value: T;
};

const fresh = <T>(c: Cached<T> | null, now: number) => {
  if (c?.version !== CACHE_VERSION) return false;
  const ttl = c.partial
    ? PARTIAL_TTL_MS
    : c.empty
      ? EMPTY_TTL_MS
      : DETAILS_TTL_MS;
  return now - Date.parse(c.fetchedAt) < ttl;
};

const cached = async <T>(
  prisma: PrismaClient,
  key: string,
  now: number,
  load: () => Promise<{ value: T; partial: boolean; empty: boolean }>
): Promise<T> => {
  const row = await prisma.exploreCache.findUnique({ where: { key } });
  const hit = (row?.data ?? null) as Cached<T> | null;
  if (fresh(hit, now)) return hit!.value;

  const { value, partial, empty } = await load();
  const data: Cached<T> = {
    version: CACHE_VERSION,
    fetchedAt: new Date(now).toISOString(),
    partial,
    empty,
    value,
  };
  const json = data as unknown as Prisma.InputJsonValue;
  await prisma.exploreCache.upsert({
    where: { key },
    create: { key, data: json, fetchedAt: new Date(now) },
    update: { data: json, fetchedAt: new Date(now) },
  });
  return value;
};

export type ExploreRecord = {
  album: CatalogAlbum;
  coverUrl: string;
  credits: RecordCredits;
  tracks: string[];
};

const trackTitles = (releases: MbTrackRelease[]) =>
  [
    ...new Set(
      releases.flatMap((r) =>
        (r.media ?? []).flatMap((m) => (m.tracks ?? []).map((t) => t.title))
      )
    ),
  ].slice(0, 80);

const NO_CREDITS: RecordCredits = {
  releaseId: null,
  groups: [],
  places: [],
  labels: [],
};

export const getExploreRecord = (
  prisma: PrismaClient,
  rgMbid: string,
  deps: ExploreDeps,
  now = Date.now()
) =>
  cached<ExploreRecord>(prisma, `record:${rgMbid}`, now, async () => {
    const rg = await deps.releaseGroup(rgMbid);
    let partial = false;
    let credits = NO_CREDITS;
    let tracks: string[] = [];
    try {
      const releases = await deps.releases(rgMbid);
      tracks = trackTitles(releases);
      // Credits are often entered on one pressing only: try the two likeliest.
      for (const id of creditCandidates(releases)) {
        const next = creditsFromRelease(await deps.releaseCredits(id));
        if (creditCount(next) > creditCount(credits)) credits = next;
        if (creditCount(credits) >= 3) break;
      }
    } catch {
      partial = true;
    }
    return {
      value: {
        album: toCatalogAlbum(rg),
        coverUrl: coverArtUrl(rg.id, 500),
        credits,
        tracks,
      },
      partial,
      empty: isEmptyCredits(credits),
    };
  });

export const getExplorePerson = (
  prisma: PrismaClient,
  mbid: string,
  deps: ExploreDeps,
  now = Date.now()
) =>
  cached<Person>(prisma, `person:${mbid}`, now, async () => {
    const artist = await deps.artist(mbid);
    let partial = false;
    const discography = await deps.discography(mbid).catch(() => {
      partial = true;
      return [];
    });
    const person = personFromArtist(artist, discography);
    return {
      value: person,
      partial,
      empty: !person.credited.length && !person.own.length,
    };
  });

export type StoryDeps = {
  releaseGroupLinks: (
    rgMbid: string
  ) => Promise<{ wikidata: string | null; reviews: string[] }>;
  enwikiTitle: (
    qid: string
  ) => Promise<{ title: string | null; transient: boolean }>;
  wikipediaHtml: (
    title: string
  ) => Promise<{ text: string | null; transient: boolean }>;
  songExploderSearch: (artist: string) => Promise<{
    data: Parameters<typeof songExploderFor>[0] | null;
    transient: boolean;
  }>;
};

const VARIOUS = /^various artists$/i;

export const getExploreStory = (
  prisma: PrismaClient,
  rgMbid: string,
  deps: ExploreDeps & StoryDeps,
  now = Date.now()
) =>
  cached<ExploreStory>(prisma, `story:${rgMbid}`, now, async () => {
    const record = await getExploreRecord(prisma, rgMbid, deps, now);
    let partial = false;
    const links = await deps.releaseGroupLinks(rgMbid).catch(() => {
      partial = true;
      return { wikidata: null, reviews: [] as string[] };
    });

    let wikipedia: WikipediaStory | null = null;
    let cited: Reading[] = [];
    if (links.wikidata) {
      const article = await deps.enwikiTitle(links.wikidata);
      partial ||= article.transient;
      if (article.title) {
        const page = await deps.wikipediaHtml(article.title);
        partial ||= page.transient;
        if (page.text) {
          wikipedia = storyFromWikipediaHtml(page.text, article.title);
          cited = readingFromWikipediaHtml(page.text);
        }
      }
    }

    const artist = record.album.artist;
    let songExploder = null;
    if (artist && !VARIOUS.test(artist)) {
      const search = await deps
        .songExploderSearch(artist)
        .catch(() => ({ data: null, transient: true }));
      partial ||= search.transient;
      songExploder = search.data
        ? songExploderFor(search.data, artist, record.tracks)
        : null;
    }

    // Reviews MusicBrainz links are about this exact record: give them room.
    const reading = mergeReading(
      cited.slice(0, 4),
      readingFromReviewUrls(links.reviews),
      cited.slice(4)
    );
    return {
      value: { wikipedia, reading, songExploder },
      partial,
      empty: !wikipedia && !reading.length && !songExploder,
    };
  });

// Library pages exist only for records people added; link there when one does.
export const libraryPathsFor = async (
  prisma: PrismaClient,
  rgMbids: string[]
) => {
  if (!rgMbids.length) return {};
  const albums = await prisma.album.findMany({
    where: { mbid: { in: rgMbids }, libraryCount: { gt: 0 } },
    select: {
      id: true,
      title: true,
      artist: true,
      mbid: true,
      libraryCount: true,
    },
  });
  return Object.fromEntries(
    albums.map((a) => [
      a.mbid!,
      { path: albumPath(a), count: a.libraryCount ?? 0 },
    ])
  ) as Record<string, { path: string; count: number }>;
};
