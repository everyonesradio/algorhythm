import type { IngestJob, PrismaClient } from "@prisma/client";

import type { Embedder } from "@/lib/embeddings/embedder";

import type { IngestOptions, IngestOutcome } from "./ingest";
import type { MbReleaseGroup } from "./musicbrainz";
import { decideVinyl, type VinylStatus } from "./vinyl-status";

export const REFRESH_AFTER_MS = 30 * 24 * 60 * 60 * 1000;
export const STALE_RUNNING_MS = 15 * 60 * 1000;
export const MAX_ATTEMPTS = 3;
export const FAILED_RETRY_MS = 24 * 60 * 60 * 1000;
export const CATALOG_LIMIT = 40;
export const DISCOGRAPHY_LIMIT = 100;
// A person's credited records cost one MusicBrainz call each to check for
// vinyl, so take the newest few that we don't already know.
export const PERSON_LIMIT = 20;

export type JobKind = "artist" | "person";

// Records we found weren't on vinyl stay "not vinyl" this long before we ask
// MusicBrainz and Discogs again (reissues happen, just not often).
export const NOT_VINYL_RECHECK_MS = 90 * 24 * 60 * 60 * 1000;

/** What the previous run already decided wasn't on vinyl. */
export const recentlyNotVinyl = (
  job: { stats: unknown; finishedAt: Date | null },
  now = Date.now()
): Set<string> => {
  const ids = (job.stats as { notVinylIds?: unknown } | null)?.notVinylIds;
  if (!Array.isArray(ids) || !job.finishedAt) return new Set();
  if (now - job.finishedAt.getTime() > NOT_VINYL_RECHECK_MS) return new Set();
  return new Set(ids.filter((id): id is string => typeof id === "string"));
};

export type Trigger =
  | "scan_match"
  | "scan_confirm"
  | "scan_pick"
  | "explore_record"
  | "explore_person"
  | "explore_similar"
  | "cli";

export type ExploreTrigger = Extract<
  Trigger,
  "explore_record" | "explore_person" | "explore_similar"
>;
export const EXPLORE_TRIGGERS: ExploreTrigger[] = [
  "explore_record",
  "explore_person",
  "explore_similar",
];
// Explore can be browsed fast (or by a bot): cap what it asks us to learn.
export const EXPLORE_LEARN_PER_HOUR = 30;
const HOUR_MS = 60 * 60 * 1000;
const VARIOUS_ARTISTS = "89ad4ac3-39f7-470e-963a-56509c546377";

/**
 * Exploring teaches the app: queue the artist's vinyl catalog, like a scan
 * pick does. Returns whether it asked. `start` runs the job in the background.
 */
export const learnFromExplore = async (
  prisma: PrismaClient,
  artist: { mbid: string | null; name: string },
  trigger: ExploreTrigger,
  start: (
    artist: { mbid: string; name: string },
    trigger: ExploreTrigger
  ) => void,
  now = Date.now()
): Promise<boolean> => {
  const { mbid, name } = artist;
  if (!mbid || mbid === VARIOUS_ARTISTS || !name) return false;
  const recent = await prisma.ingestJob.count({
    where: {
      trigger: { in: EXPLORE_TRIGGERS },
      updatedAt: { gte: new Date(now - HOUR_MS) },
    },
  });
  if (recent >= EXPLORE_LEARN_PER_HOUR) return false;
  start({ mbid, name }, trigger);
  return true;
};

export const isDue = (
  job: Pick<IngestJob, "status" | "attempts" | "startedAt" | "finishedAt">,
  now = Date.now()
): boolean => {
  switch (job.status) {
    case "pending":
      return true;
    case "running":
      return (
        !!job.startedAt && now - job.startedAt.getTime() > STALE_RUNNING_MS
      );
    case "failed":
      return (
        job.attempts < MAX_ATTEMPTS ||
        (!!job.finishedAt && now - job.finishedAt.getTime() > FAILED_RETRY_MS)
      );
    case "done":
      return (
        !!job.finishedAt && now - job.finishedAt.getTime() > REFRESH_AFTER_MS
      );
    default:
      return false;
  }
};

export const requestArtistCatalog = (
  prisma: PrismaClient,
  artist: { mbid: string; name: string },
  trigger: Trigger,
  now = Date.now()
) => requestCatalog(prisma, "artist", artist, trigger, now);

/** "artist": their own discography. "person": what they're credited on too. */
export const requestCatalog = async (
  prisma: PrismaClient,
  kind: JobKind,
  artist: { mbid: string; name: string },
  trigger: Trigger,
  now = Date.now()
): Promise<string | null> => {
  // A person job learns their own records too, so a fresh or running one
  // already covers the artist job.
  if (kind === "artist") {
    const person = await prisma.ingestJob.findUnique({
      where: { kind_key: { kind: "person", key: artist.mbid } },
    });
    if (person && (person.status === "pending" || !isDue(person, now)))
      return null;
  }
  const existing = await prisma.ingestJob.findUnique({
    where: { kind_key: { kind, key: artist.mbid } },
  });
  if (!existing) {
    try {
      const job = await prisma.ingestJob.create({
        data: {
          kind,
          key: artist.mbid,
          label: artist.name,
          status: "pending",
          trigger,
        },
        select: { id: true },
      });
      return job.id;
    } catch {
      return null;
    }
  }
  if (!isDue(existing, now)) return null;
  await prisma.ingestJob.update({
    where: { id: existing.id },
    data: { ...requeue(existing), trigger },
  });
  return existing.id;
};

export const requeue = (job: Pick<IngestJob, "status" | "attempts">) => ({
  status: "pending" as const,
  error: null,
  ...(job.status === "failed" && job.attempts >= MAX_ATTEMPTS
    ? { attempts: 0 }
    : {}),
});

export const claimJob = async (prisma: PrismaClient, id: string) => {
  const { count } = await prisma.ingestJob.updateMany({
    where: { id, status: "pending" },
    data: {
      status: "running",
      startedAt: new Date(),
      attempts: { increment: 1 },
    },
  });
  return count === 1;
};

export type RunnerDeps = {
  discography: (artistMbid: string, limit: number) => Promise<MbReleaseGroup[]>;
  vinylReleases: (artistMbid: string) => Promise<Map<string, number>>;
  /** Person jobs: release groups the person is credited on, newest first. */
  credited?: (personMbid: string) => Promise<MbReleaseGroup[]>;
  /** Person jobs: vinyl releases in one release group. */
  vinylInGroup?: (releaseGroupMbid: string) => Promise<number>;
  /** Release groups already in the catalog: no need to check them again. */
  known?: (releaseGroupMbids: string[]) => Promise<Set<string>>;
  /** After learning, build these records' Explore pages ahead of time. */
  warmExplore?: (releaseGroupMbids: string[]) => Promise<void>;
  /** And fill avatars for the artist and their collaborators. */
  warmAvatars?: (artist: { mbid: string; name: string }) => Promise<unknown>;
  discogsVinyl: (artist: string, title: string) => Promise<number | null>;
  prefetchLinks?: (releaseGroupMbid: string) => Promise<void>;
  saveVinyl: (releaseGroupMbid: string, vinyl: VinylStatus) => Promise<void>;
  ingest: (
    embedder: Embedder,
    mbid: string,
    opts: IngestOptions
  ) => Promise<IngestOutcome>;
  embedder: () => Promise<Embedder>;
  log?: (msg: string) => void;
};

export const runArtistJob = async (
  prisma: PrismaClient,
  jobId: string,
  deps: RunnerDeps
) => {
  const job = await prisma.ingestJob.findUniqueOrThrow({
    where: { id: jobId },
  });
  const log = deps.log ?? (() => undefined);
  const vinylOf = new Map<string, VinylStatus>();
  const stats = {
    releases: 0,
    vinyl: 0,
    notVinyl: 0,
    unknown: 0,
    added: 0,
    skipped: 0,
    noCover: 0,
    failed: 0,
    known: 0,
    notVinylIds: [] as string[],
  };
  try {
    const own = await deps.discography(job.key, DISCOGRAPHY_LIMIT);
    const mbVinyl = await deps.vinylReleases(job.key);
    const isPerson = job.kind === "person" && !!deps.credited;
    // Discogs is searched by artist + title; a person's credits are on other
    // artists' records, so it can't help there.
    const discogsArtist: string | null = isPerson ? null : job.label;
    const seen = new Set<string>();
    const all = [
      ...(isPerson && deps.credited ? await deps.credited(job.key) : []),
      ...own,
    ].filter((g) => !seen.has(g.id) && seen.add(g.id));
    // Only new records count toward the limit, and nothing we already know
    // (stored, or recently found not on vinyl) costs another lookup.
    const known = (await deps.known?.(all.map((g) => g.id))) ?? new Set();
    const notVinyl = recentlyNotVinyl(job);
    stats.known = known.size;
    stats.notVinylIds = [...notVinyl];
    stats.notVinyl = all.filter(
      (g) => notVinyl.has(g.id) && !known.has(g.id)
    ).length;
    let groups = all.filter((g) => !known.has(g.id) && !notVinyl.has(g.id));
    if (isPerson && deps.vinylInGroup) {
      groups = groups.slice(0, PERSON_LIMIT);
      for (const g of groups) {
        if (!mbVinyl.has(g.id))
          mbVinyl.set(g.id, await deps.vinylInGroup(g.id));
      }
    }
    stats.releases = groups.length;

    const toIngest: MbReleaseGroup[] = [];
    for (const rg of groups) {
      const vinyl = await decideVinyl(mbVinyl.get(rg.id) ?? 0, () =>
        discogsArtist
          ? deps.discogsVinyl(discogsArtist, rg.title)
          : Promise.resolve(null)
      );
      await deps.saveVinyl(rg.id, vinyl).catch(() => undefined);
      if (vinyl.status === "yes") stats.vinyl++;
      else if (vinyl.status === "no") {
        stats.notVinyl++;
        stats.notVinylIds.push(rg.id);
      } else stats.unknown++;
      if (vinyl.status === "yes" && toIngest.length < CATALOG_LIMIT) {
        toIngest.push(rg);
        vinylOf.set(rg.id, vinyl);
      }
    }
    log(
      `[ingest] ${job.label}: ${groups.length} releases, ${stats.vinyl} on vinyl` +
        ` (${stats.notVinyl} not, ${stats.unknown} unknown)`
    );

    const embedder = toIngest.length ? await deps.embedder() : null;
    for (const rg of toIngest) {
      if (!embedder) break;
      try {
        const res = await deps.ingest(embedder, rg.id, { augment: true });
        await deps.saveVinyl(rg.id, vinylOf.get(rg.id)!).catch(() => undefined);
        if (res.status === "added") stats.added++;
        else if (res.status === "skipped") stats.skipped++;
        else if (res.status === "no-cover") stats.noCover++;
        if (res.status === "added" || res.status === "skipped") {
          await deps.prefetchLinks?.(rg.id).catch(() => undefined);
        }
      } catch (err) {
        stats.failed++;
        log(
          `[ingest] ${job.label}: ${rg.title} failed: ${(err as Error).message}`
        );
      }
    }
    stats.notVinylIds = stats.notVinylIds.slice(-500);
    const learned = toIngest.map((rg) => rg.id);
    await deps.warmExplore?.(learned).catch(() => undefined);
    await deps
      .warmAvatars?.({ mbid: job.key, name: job.label })
      .catch(() => undefined);
    await prisma.ingestJob.update({
      where: { id: jobId },
      data: {
        status: "done",
        stats,
        finishedAt: new Date(),
        error: null,
        attempts: 0,
      },
    });
    log(`[ingest] ${job.label}: done ${JSON.stringify(stats)}`);
  } catch (err) {
    await prisma.ingestJob.update({
      where: { id: jobId },
      data: {
        status: "failed",
        stats,
        finishedAt: new Date(),
        error: (err as Error).message.slice(0, 500),
      },
    });
    log(`[ingest] ${job.label}: failed: ${(err as Error).message}`);
  }
  return stats;
};
