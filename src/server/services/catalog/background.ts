import type { PrismaClient } from "@prisma/client";
import { waitUntil } from "@vercel/functions";

import { ACTIVE_EMBEDDING_MODEL } from "@/lib/embeddings/config";
import { loadEmbedder } from "@/lib/embeddings/embedder";
import { albumLinkDeps, indexAlbumLinks } from "@/server/services/links/server";
import { getAlbumLinks } from "@/server/services/vinyl/links";
import { logger } from "@/utils/logger";

import { addPressingsToAlbum } from "./album-pressings";
import { discogsEnabled } from "./discogs";
import { discogsOfficialVinyl } from "./discogs";
import { ingestReleaseGroup } from "./ingest";
import { discographyForArtist, officialReleasesWithMedia } from "./musicbrainz";
import {
  claimJob,
  requestArtistCatalog,
  runArtistJob,
  type RunnerDeps,
  type Trigger,
} from "./queue";
import { runInBackground } from "./rate-lanes";
import { discogsAlbum } from "./variants";
import { vinylFields, vinylReleasesByGroup } from "./vinyl-status";

export const serverRunnerDeps = (prisma: PrismaClient): RunnerDeps => ({
  discography: discographyForArtist,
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
        const embedder = await loadEmbedder(ACTIVE_EMBEDDING_MODEL, {
          device: "cpu",
        });
        const res = await addPressingsToAlbum(prisma, embedder, albumId, {
          discogsAlbum,
        });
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
    await runCatalog(prisma, { mbid: artist.mbid, name: artist.name }, trigger);
  }).catch((err) =>
    logger.error(`[ingest] ${artist.name}: ${(err as Error).message}`)
  );
  waitUntil(task);
};

const runCatalog = async (
  prisma: PrismaClient,
  artist: { mbid: string; name: string },
  trigger: Trigger
) => {
  // Already learned in the last 30 days, or running: requestArtistCatalog
  // returns null and nothing happens.
  const jobId = await requestArtistCatalog(prisma, artist, trigger);
  if (!jobId || !(await claimJob(prisma, jobId))) return;
  await runArtistJob(prisma, jobId, serverRunnerDeps(prisma));
};

/** Learn an artist's vinyl catalog in the background, after the response. */
export const learnArtistCatalog = (
  prisma: PrismaClient,
  artist: { mbid: string; name: string },
  trigger: Trigger
) => {
  const task = runInBackground(() => runCatalog(prisma, artist, trigger)).catch(
    (err) => logger.error(`[ingest] ${artist.name}: ${(err as Error).message}`)
  );
  waitUntil(task);
};
