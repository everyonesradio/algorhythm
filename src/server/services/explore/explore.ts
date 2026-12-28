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
  linksOf,
  toCatalogAlbum,
} from "@/server/services/catalog/musicbrainz";
import { spotifyIdOf } from "@/server/services/explore/avatars";
import {
  creditCandidates,
  creditCount,
  creditsFromRelease,
  isEmptyCredits,
  type Person,
  personFromArtist,
  type RecordCredits,
} from "@/server/services/explore/credits";
import type { SimilarArtist } from "@/server/services/explore/similar";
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

// 2: records carry track titles. 3: building a record saves its credit links.
// 4: people carry their Spotify ID.
const CACHE_VERSION = 4;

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
  load: () => Promise<{
    value: T;
    partial: boolean;
    empty: boolean;
    /** Nothing worth keeping (the source failed): don't cache it. */
    skip?: boolean;
  }>
): Promise<T> => {
  const row = await prisma.exploreCache.findUnique({ where: { key } });
  const hit = (row?.data ?? null) as Cached<T> | null;
  if (fresh(hit, now)) return hit!.value;

  const { value, partial, empty, skip } = await load();
  if (skip) return value;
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
  /** From the same MusicBrainz call: the story needs no second fetch. */
  links?: { wikidata: string | null; reviews: string[] };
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
    const album = toCatalogAlbum(rg);
    await saveCreditLinks(prisma, rgMbid, album, credits).catch(
      () => undefined
    );
    return {
      value: {
        album,
        coverUrl: coverArtUrl(rg.id, 500),
        credits,
        tracks,
        links: linksOf(rg.relations),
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
    const person = {
      ...personFromArtist(artist, discography),
      spotifyId: spotifyIdOf(artist.relations),
    };
    return {
      value: person,
      partial,
      empty: !person.credited.length && !person.own.length,
    };
  });

// ---- Discovery: the credit map -------------------------------------------

/** Everyone credited on a record, one row per person, merged across roles. */
export const creditLinksFor = (
  rgMbid: string,
  album: Pick<CatalogAlbum, "title" | "artist" | "artistMbid" | "releaseYear">,
  credits: RecordCredits
) => {
  const byPerson = new Map<string, { name: string; roles: Set<string> }>();
  for (const g of credits.groups) {
    for (const p of g.people) {
      const row = byPerson.get(p.mbid) ?? { name: p.name, roles: new Set() };
      for (const r of p.roles.length ? p.roles : [g.label]) row.roles.add(r);
      byPerson.set(p.mbid, row);
    }
  }
  return [...byPerson].map(([personMbid, { name, roles }]) => ({
    personMbid,
    personName: name,
    rgMbid,
    title: album.title,
    artist: album.artist,
    artistMbid: album.artistMbid,
    year: album.releaseYear,
    roles: [...roles].slice(0, 12),
  }));
};

const saveCreditLinks = async (
  prisma: PrismaClient,
  rgMbid: string,
  album: CatalogAlbum,
  credits: RecordCredits
) => {
  const rows = creditLinksFor(rgMbid, album, credits);
  if (!rows.length) return;
  await prisma.creditLink.deleteMany({ where: { rgMbid } });
  await prisma.creditLink.createMany({ data: rows });
};

export type DigNext = {
  mbid: string;
  title: string;
  artist: string;
  year: number | null;
  shared: string[];
};

const LINK_SCAN = 3000;

/**
 * Records that share the most people with this one, from everything the app
 * has explored so far. The record's own artist is left out of the overlap, so
 * this follows the players, not just the band's other albums.
 */
export const digNext = async (
  prisma: PrismaClient,
  rgMbid: string,
  limit = 8
): Promise<DigNext[]> => {
  const here = await prisma.creditLink.findMany({
    where: { rgMbid },
    select: { personMbid: true, personName: true, artistMbid: true },
  });
  const people = here.filter((l) => l.personMbid !== l.artistMbid);
  if (!people.length) return [];
  const names = new Map(people.map((p) => [p.personMbid, p.personName]));
  const links = await prisma.creditLink.findMany({
    where: {
      personMbid: { in: [...names.keys()] },
      rgMbid: { not: rgMbid },
    },
    select: {
      personMbid: true,
      rgMbid: true,
      title: true,
      artist: true,
      year: true,
    },
    take: LINK_SCAN,
  });
  const byRecord = new Map<string, DigNext>();
  for (const l of links) {
    const r = byRecord.get(l.rgMbid) ?? {
      mbid: l.rgMbid,
      title: l.title,
      artist: l.artist,
      year: l.year,
      shared: [],
    };
    const name = names.get(l.personMbid);
    if (name && !r.shared.includes(name)) r.shared.push(name);
    byRecord.set(l.rgMbid, r);
  }
  return [...byRecord.values()]
    .sort(
      (a, b) =>
        b.shared.length - a.shared.length || (a.year ?? 9999) - (b.year ?? 9999)
    )
    .slice(0, limit);
};

export type Collaborator = { mbid: string; name: string; records: number };

/** People who share the most records with this person, from the credit map. */
export const workedWith = async (
  prisma: PrismaClient,
  personMbid: string,
  limit = 10
): Promise<Collaborator[]> => {
  const mine = await prisma.creditLink.findMany({
    where: { personMbid },
    select: { rgMbid: true },
    take: 500,
  });
  if (!mine.length) return [];
  const links = await prisma.creditLink.findMany({
    where: {
      rgMbid: { in: mine.map((m) => m.rgMbid) },
      personMbid: { not: personMbid },
    },
    select: { personMbid: true, personName: true, rgMbid: true },
    take: LINK_SCAN,
  });
  const byPerson = new Map<string, { name: string; records: Set<string> }>();
  for (const l of links) {
    const p = byPerson.get(l.personMbid) ?? {
      name: l.personName,
      records: new Set<string>(),
    };
    p.records.add(l.rgMbid);
    byPerson.set(l.personMbid, p);
  }
  return [...byPerson]
    .map(([mbid, p]) => ({ mbid, name: p.name, records: p.records.size }))
    .sort((a, b) => b.records - a.records || a.name.localeCompare(b.name))
    .slice(0, limit);
};

// ---- Similar artists --------------------------------------------------------

export type SimilarDeps = {
  similar: (
    artistMbid: string
  ) => Promise<{ artists: SimilarArtist[]; transient: boolean }>;
};

export const getSimilarArtists = (
  prisma: PrismaClient,
  artistMbid: string,
  deps: SimilarDeps,
  now = Date.now()
) =>
  cached<SimilarArtist[]>(prisma, `similar:${artistMbid}`, now, async () => {
    const { artists, transient } = await deps.similar(artistMbid);
    return {
      value: artists,
      partial: transient,
      empty: !artists.length,
      skip: transient && !artists.length,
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
    const links =
      record.links ??
      (await deps.releaseGroupLinks(rgMbid).catch(() => {
        partial = true;
        return { wikidata: null, reviews: [] as string[] };
      }));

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

/**
 * The Wikidata and review links Explore already fetched with the record, so
 * album details don't ask MusicBrainz for the same release group again.
 */
export const cachedRecordLinks = async (
  prisma: PrismaClient,
  rgMbid: string
): Promise<ExploreRecord["links"] | null> => {
  const row = await prisma.exploreCache.findUnique({
    where: { key: `record:${rgMbid}` },
  });
  return (row?.data as Cached<ExploreRecord> | null)?.value.links ?? null;
};
