import type { Prisma, PrismaClient } from "@prisma/client";

import { discographyForArtist, type MbReleaseGroup } from "./musicbrainz";

// One copy of an artist's discography for the scan picker, Explore and
// catalog jobs (they used to fetch it separately). Albums don't appear often.
export const DISCOGRAPHY_CACHE_MS = 24 * 60 * 60 * 1000;
// What we keep: every caller asks for this many or fewer.
export const DISCOGRAPHY_KEEP = 100;

type Stored = { fetchedAt: string; groups: MbReleaseGroup[] };

export const cachedDiscography = async (
  prisma: PrismaClient,
  artistMbid: string,
  limit = 60,
  now = Date.now(),
  fetch: typeof discographyForArtist = discographyForArtist
): Promise<MbReleaseGroup[]> => {
  const key = `discography:${artistMbid}`;
  const row = await prisma.exploreCache.findUnique({ where: { key } });
  const hit = row?.data as Stored | null | undefined;
  if (
    hit &&
    Array.isArray(hit.groups) &&
    now - Date.parse(hit.fetchedAt) < DISCOGRAPHY_CACHE_MS
  ) {
    return hit.groups.slice(0, limit);
  }
  const groups = await fetch(artistMbid, DISCOGRAPHY_KEEP);
  const data = {
    fetchedAt: new Date(now).toISOString(),
    groups,
  } satisfies Stored as unknown as Prisma.InputJsonValue;
  await prisma.exploreCache.upsert({
    where: { key },
    create: { key, data, fetchedAt: new Date(now) },
    update: { data, fetchedAt: new Date(now) },
  });
  return groups.slice(0, limit);
};
