import type { Prisma, PrismaClient } from "@prisma/client";

import { type MbTrackRelease, releasesWithTracks } from "./musicbrainz";

// A record's releases with their tracklists: Explore (track titles) and album
// details (sides, lengths) both read them, so they're fetched once.
export const RELEASES_CACHE_MS = 30 * 24 * 60 * 60 * 1000;

type Stored = { fetchedAt: string; releases: MbTrackRelease[] };

/** Only the fields either reader uses: the full payload is large. */
export const trimReleases = (releases: MbTrackRelease[]): MbTrackRelease[] =>
  releases.map((r) => ({
    id: r.id,
    title: r.title,
    ...(r.date ? { date: r.date } : {}),
    ...(r.status ? { status: r.status } : {}),
    media: (r.media ?? []).map((m) => ({
      format: m.format ?? null,
      ...(m.position !== undefined ? { position: m.position } : {}),
      tracks: (m.tracks ?? []).map((t) => ({
        number: t.number,
        title: t.title,
        length: t.length ?? null,
      })),
    })),
  }));

export const cachedReleasesWithTracks = async (
  prisma: PrismaClient,
  rgMbid: string,
  now = Date.now(),
  fetch: typeof releasesWithTracks = releasesWithTracks
): Promise<MbTrackRelease[]> => {
  const key = `releases:${rgMbid}`;
  const row = await prisma.exploreCache.findUnique({ where: { key } });
  const hit = row?.data as Stored | null | undefined;
  if (
    hit &&
    Array.isArray(hit.releases) &&
    now - Date.parse(hit.fetchedAt) < RELEASES_CACHE_MS
  ) {
    return hit.releases;
  }
  const releases = trimReleases(await fetch(rgMbid));
  const data = {
    fetchedAt: new Date(now).toISOString(),
    releases,
  } satisfies Stored as unknown as Prisma.InputJsonValue;
  await prisma.exploreCache.upsert({
    where: { key },
    create: { key, data, fetchedAt: new Date(now) },
    update: { data, fetchedAt: new Date(now) },
  });
  return releases;
};
