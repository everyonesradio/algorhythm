import type { IngestJob, PrismaClient } from "@prisma/client";

import type { Embedder } from "@/lib/embeddings/embedder";

import type { IngestOptions, IngestOutcome } from "./ingest";
import type { MbReleaseGroup } from "./musicbrainz";
import { VARIOUS_ARTISTS_MBID } from "./vinyl-cleanup";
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
  if (!mbid || mbid === VARIOUS_ARTISTS_MBID || !name) return false;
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
  /** Stop (and save progress) after this time, in ms since epoch. */
  deadline?: number;
  now?: () => number;
};

// A checkpoint is saved every few records, so a cut-off run loses little.
export const CHECKPOINT_EVERY = 5;
// A saved plan older than this is rebuilt rather than resumed.
export const PLAN_MAX_AGE_MS = 24 * 60 * 60 * 1000;

type PlanItem = { id: string; title: string; pressings: number };

export type JobStats = {
  releases: number;
  vinyl: number;
  notVinyl: number;
  unknown: number;
  added: number;
  skipped: number;
  noCover: number;
  failed: number;
  known: number;
  notVinylIds: string[];
  learned: string[];
  /** Set while a run is cut short: what's left, most-pressed first. */
  plan?: { createdAt: string; remaining: PlanItem[] };
  runs: number;
};

const freshStats = (): JobStats => ({
  releases: 0,
  vinyl: 0,
  notVinyl: 0,
  unknown: 0,
  added: 0,
  skipped: 0,
  noCover: 0,
  failed: 0,
  known: 0,
  notVinylIds: [],
  learned: [],
  runs: 0,
});

/** The saved plan, if the last run was cut short recently enough to resume. */
export const resumablePlan = (stats: unknown, now = Date.now()) => {
  const s = stats as Partial<JobStats> | null;
  if (!s?.plan || !Array.isArray(s.plan.remaining)) return null;
  if (now - Date.parse(s.plan.createdAt) > PLAN_MAX_AGE_MS) return null;
  return { ...freshStats(), ...s } as JobStats & {
    plan: NonNullable<JobStats["plan"]>;
  };
};

/**
 * Most vinyl pressings first: the best signal we have for what's actually in
 * people's crates. Ties keep MusicBrainz order.
 */
export const byPressings = (groups: PlanItem[]) =>
  groups
    .map((g, i) => ({ g, i }))
    .sort((a, b) => b.g.pressings - a.g.pressings || a.i - b.i)
    .map(({ g }) => g);

const plan = async (
  job: IngestJob,
  deps: RunnerDeps,
  stats: JobStats
): Promise<PlanItem[]> => {
  const own = await deps.discography(job.key, DISCOGRAPHY_LIMIT);
  const mbVinyl = await deps.vinylReleases(job.key);
  const isPerson = job.kind === "person" && !!deps.credited;
  const seen = new Set<string>();
  const all = [
    ...(isPerson && deps.credited ? await deps.credited(job.key) : []),
    ...own,
  ].filter((g) => !seen.has(g.id) && seen.add(g.id));
  // Nothing we already know (stored, or recently found not on vinyl) costs
  // another lookup, and only new records count toward the limit.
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
      if (!mbVinyl.has(g.id)) mbVinyl.set(g.id, await deps.vinylInGroup(g.id));
    }
  }
  stats.releases = groups.length;
  return byPressings(
    groups.map((g) => ({
      id: g.id,
      title: g.title,
      pressings: mbVinyl.get(g.id) ?? 0,
    }))
  );
};

/**
 * Learn an artist's vinyl catalog. Works record by record, most-pressed
 * first, and stops at `deps.deadline`: progress is saved and the job goes
 * back to pending, so the next run (a visit, the schedule, the worker)
 * carries on where this one stopped.
 */
export const runArtistJob = async (
  prisma: PrismaClient,
  jobId: string,
  deps: RunnerDeps
) => {
  const job = await prisma.ingestJob.findUniqueOrThrow({
    where: { id: jobId },
  });
  const log = deps.log ?? (() => undefined);
  const now = deps.now ?? Date.now;
  const resumed = resumablePlan(job.stats, now());
  const stats: JobStats = resumed ?? freshStats();
  stats.runs++;
  try {
    let remaining = resumed
      ? resumed.plan.remaining
      : await plan(job, deps, stats);
    const planCreatedAt =
      resumed?.plan.createdAt ?? new Date(now()).toISOString();
    if (!resumed) {
      log(
        `[ingest] ${job.label}: ${remaining.length} records to check, most-pressed first`
      );
    }
    // Discogs is searched by artist + title; a person's credits are on other
    // artists' records, so it can't help there.
    const discogsArtist =
      job.kind === "person" && deps.credited ? null : job.label;

    let embedder: Embedder | null = null;
    let sinceCheckpoint = 0;
    const checkpoint = () =>
      prisma.ingestJob.update({
        where: { id: jobId },
        data: {
          stats: { ...stats, plan: { createdAt: planCreatedAt, remaining } },
        },
      });

    while (remaining.length) {
      if (deps.deadline && now() > deps.deadline) {
        stats.notVinylIds = stats.notVinylIds.slice(-500);
        await prisma.ingestJob.update({
          where: { id: jobId },
          data: {
            status: "pending",
            stats: { ...stats, plan: { createdAt: planCreatedAt, remaining } },
          },
        });
        log(`[ingest] ${job.label}: paused, ${remaining.length} left`);
        return stats;
      }
      const [rg, ...rest] = remaining;
      remaining = rest;
      if (stats.learned.length >= CATALOG_LIMIT) break;

      const vinyl = await decideVinyl(rg.pressings, () =>
        discogsArtist
          ? deps.discogsVinyl(discogsArtist, rg.title)
          : Promise.resolve(null)
      );
      if (vinyl.status === "no") {
        stats.notVinyl++;
        stats.notVinylIds.push(rg.id);
      } else if (vinyl.status !== "yes") stats.unknown++;
      else {
        stats.vinyl++;
        try {
          embedder ??= await deps.embedder();
          const res = await deps.ingest(embedder, rg.id, { augment: true });
          if (res.status === "added") stats.added++;
          else if (res.status === "skipped") stats.skipped++;
          else if (res.status === "no-cover") stats.noCover++;
          if (res.status === "added" || res.status === "skipped") {
            stats.learned.push(rg.id);
            // The album row exists now: one write for its vinyl status.
            await deps.saveVinyl(rg.id, vinyl).catch(() => undefined);
            await deps.prefetchLinks?.(rg.id).catch(() => undefined);
          }
        } catch (err) {
          stats.failed++;
          log(
            `[ingest] ${job.label}: ${rg.title} failed: ${(err as Error).message}`
          );
        }
      }
      if (++sinceCheckpoint >= CHECKPOINT_EVERY) {
        sinceCheckpoint = 0;
        await checkpoint();
      }
    }

    stats.notVinylIds = stats.notVinylIds.slice(-500);
    delete stats.plan;
    await deps.warmExplore?.(stats.learned).catch(() => undefined);
    await deps
      .warmAvatars?.({ mbid: job.key, name: job.label })
      .catch(() => undefined);
    await prisma.ingestJob.update({
      where: { id: jobId },
      data: {
        status: "done",
        stats,
        finishedAt: new Date(now()),
        error: null,
        attempts: 0,
      },
    });
    log(
      `[ingest] ${job.label}: done in ${stats.runs} run(s): ${stats.vinyl} on vinyl, ` +
        `${stats.added} added (${stats.notVinyl} not, ${stats.unknown} unknown)`
    );
  } catch (err) {
    await prisma.ingestJob.update({
      where: { id: jobId },
      data: {
        status: "failed",
        stats: { ...stats },
        finishedAt: new Date(now()),
        error: (err as Error).message.slice(0, 500),
      },
    });
    log(`[ingest] ${job.label}: failed: ${(err as Error).message}`);
  }
  return stats;
};

// Scans first (someone has the record in hand), then direct asks, then
// Explore, then "listeners also play".
const TRIGGER_PRIORITY: Record<string, number> = {
  scan_match: 0,
  scan_confirm: 0,
  scan_pick: 0,
  cli: 1,
  explore_record: 2,
  explore_person: 2,
  explore_similar: 3,
};
const priorityOf = (trigger: string | null) =>
  TRIGGER_PRIORITY[trigger ?? ""] ?? 2;

/**
 * Run due jobs, most important first, until the deadline. Paused jobs resume
 * from their checkpoint. Used by the schedule and the worker script.
 */
export const runDueJobs = async (
  prisma: PrismaClient,
  deps: RunnerDeps,
  now = Date.now
) => {
  const jobs = await prisma.ingestJob.findMany({
    where: { status: { in: ["pending", "running", "failed"] } },
    orderBy: { updatedAt: "asc" },
    take: 200,
  });
  const due = jobs
    .filter((j) => isDue(j, now()))
    .sort((a, b) => priorityOf(a.trigger) - priorityOf(b.trigger));
  let ran = 0;
  for (const job of due) {
    if (deps.deadline && now() > deps.deadline) break;
    // Stale "running" / retryable "failed" jobs go back to pending first.
    if (job.status !== "pending") {
      await prisma.ingestJob.update({
        where: { id: job.id },
        data: requeue(job),
      });
    }
    if (!(await claimJob(prisma, job.id))) continue;
    await runArtistJob(prisma, job.id, deps);
    ran++;
  }
  return { due: due.length, open: jobs.length, ran };
};
