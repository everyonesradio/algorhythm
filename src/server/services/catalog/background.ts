import type { PrismaClient } from "@prisma/client";
import { waitUntil } from "@vercel/functions";

import { ACTIVE_EMBEDDING_MODEL } from "@/lib/embeddings/config";
import { loadEmbedder } from "@/lib/embeddings/embedder";
import {
  artistWithCredits,
  type MbReleaseGroup,
} from "@/server/services/catalog/musicbrainz";
import {
  type AvatarPerson,
  getAvatars,
} from "@/server/services/explore/avatars";
import { personFromArtist } from "@/server/services/explore/credits";
import { avatarDeps, exploreDeps } from "@/server/services/explore/deps";
import {
  getExploreRecord,
  workedWith,
} from "@/server/services/explore/explore";
import { albumLinkDeps, indexAlbumLinks } from "@/server/services/links/server";
import { getAlbumLinks } from "@/server/services/vinyl/links";
import { logger } from "@/utils/logger";

import { addPressingsToAlbum } from "./album-pressings";
import { cachedDiscography } from "./discography-cache";
import { discogsEnabled } from "./discogs";
import { discogsOfficialVinyl } from "./discogs";
import { ingestReleaseGroup } from "./ingest";
import { officialReleasesWithMedia } from "./musicbrainz";
import {
  claimJob,
  type JobKind,
  requestCatalog,
  runArtistJob,
  type RunnerDeps,
  type Trigger,
} from "./queue";
import { runInBackground } from "./rate-lanes";
import { discogsAlbum } from "./variants";
import { vinylFields, vinylReleasesByGroup } from "./vinyl-status";

// Leaves room in the 300s function to save progress.
export const JOB_BUDGET_MS = 230_000;

// Pre-build Explore for the first few learned records: a job can learn 40.
export const WARM_EXPLORE_LIMIT = 8;
// Exact avatar lookups are one MusicBrainz call each: keep a request's share small.
export const AVATAR_FILL_LIMIT = 10;

export const fillAvatars = (prisma: PrismaClient, people: AvatarPerson[]) => {
  if (!people.length) return;
  const task = runInBackground(() =>
    getAvatars(prisma, people.slice(0, AVATAR_FILL_LIMIT), "lookup", avatarDeps)
  ).catch((err) => logger.error(`[avatars] ${(err as Error).message}`));
  waitUntil(task);
};

export const serverRunnerDeps = (prisma: PrismaClient): RunnerDeps => ({
  credited: async (mbid) => {
    const person = personFromArtist(await artistWithCredits(mbid), []);
    return person.credited
      .filter((r) => r.kind === "release-group")
      .map((r): MbReleaseGroup => ({
        id: r.mbid,
        title: r.title,
        ...(r.year ? { "first-release-date": String(r.year) } : {}),
      }));
  },
  vinylInGroup: async (rgMbid) =>
    vinylReleasesByGroup(
      await officialReleasesWithMedia({ releaseGroup: rgMbid })
    ).get(rgMbid) ?? 0,
  known: async (ids) => {
    const rows = await prisma.album.findMany({
      where: { sourceKey: { in: ids.map((id) => `mb:${id}`) } },
      select: { sourceKey: true },
    });
    return new Set(rows.map((r) => r.sourceKey.replace(/^mb:/, "")));
  },
  warmAvatars: async (artist) => {
    const people = await workedWith(prisma, artist.mbid, AVATAR_FILL_LIMIT - 1);
    await getAvatars(prisma, [artist, ...people], "lookup", avatarDeps);
  },
  warmExplore: async (ids) => {
    for (const id of ids.slice(0, WARM_EXPLORE_LIMIT)) {
      await getExploreRecord(prisma, id, exploreDeps).catch(() => undefined);
    }
  },
  discography: (mbid, limit) => cachedDiscography(prisma, mbid, limit),
  vinylReleases: async (artistMbid) =>
    vinylReleasesByGroup(
      await officialReleasesWithMedia({ artist: artistMbid })
    ),
  discogsVinyl: discogsOfficialVinyl,
  saveVinyl: async (mbid, vinyl) => {
    await prisma.album.updateMany({
      where: { sourceKey: `mb:${mbid}` },
      data: vinylFields(vinyl),
    });
  },
  ingest: (embedder, mbid, opts) =>
    ingestReleaseGroup(prisma, embedder, mbid, opts),
  prefetchLinks: async (mbid) => {
    const album = await prisma.album.findUnique({
      where: { sourceKey: `mb:${mbid}` },
      select: { id: true },
    });
    if (!album) return;
    await getAlbumLinks(prisma, album.id, albumLinkDeps, Date.now(), {
      onResolved: (a, links) => indexAlbumLinks(prisma, a, links),
    });
  },
  embedder: () => loadEmbedder(ACTIVE_EMBEDDING_MODEL, { device: "cpu" }),
  log: (msg) => logger.info(msg),
});

export const startScanIngest = (
  prisma: PrismaClient,
  scanned: {
    albumId: string;
    artist: { mbid: string | null; name: string };
  },
  trigger: Trigger
) => {
  const { albumId, artist } = scanned;
  const task = runInBackground(async () => {
    if (discogsEnabled()) {
      try {
        // Claim first: most albums were already checked, so don't load CLIP yet.
        const res = await addPressingsToAlbum(
          prisma,
          () => loadEmbedder(ACTIVE_EMBEDDING_MODEL, { device: "cpu" }),
          albumId,
          { discogsAlbum }
        );
        if (res.status === "added") {
          logger.info(
            `[pressings] ${artist.name}: ${res.variants} variant covers`
          );
        }
      } catch (err) {
        logger.error(`[pressings] ${artist.name}: ${(err as Error).message}`);
      }
    }
    if (!artist.mbid) return;
    await runCatalog(
      prisma,
      { mbid: artist.mbid, name: artist.name },
      trigger,
      "artist"
    );
  }).catch((err) =>
    logger.error(`[ingest] ${artist.name}: ${(err as Error).message}`)
  );
  waitUntil(task);
};

const runCatalog = async (
  prisma: PrismaClient,
  artist: { mbid: string; name: string },
  trigger: Trigger,
  kind: JobKind
) => {
  const jobId = await requestCatalog(prisma, kind, artist, trigger);
  if (!jobId || !(await claimJob(prisma, jobId))) return;
  await runArtistJob(prisma, jobId, {
    ...serverRunnerDeps(prisma),
    deadline: Date.now() + JOB_BUDGET_MS,
  });
};

export const learnArtistCatalog = (
  prisma: PrismaClient,
  artist: { mbid: string; name: string },
  trigger: Trigger,
  kind: JobKind = "artist"
) => {
  const task = runInBackground(() =>
    runCatalog(prisma, artist, trigger, kind)
  ).catch((err) =>
    logger.error(`[ingest] ${artist.name}: ${(err as Error).message}`)
  );
  waitUntil(task);
};
