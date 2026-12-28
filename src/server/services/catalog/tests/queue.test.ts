import { describe, expect, it, vi } from "vitest";

import {
  claimJob,
  EXPLORE_LEARN_PER_HOUR,
  isDue,
  FAILED_RETRY_MS,
  byPressings,
  learnFromExplore,
  resumablePlan,
  NOT_VINYL_RECHECK_MS,
  recentlyNotVinyl,
  requestCatalog,
  MAX_ATTEMPTS,
  REFRESH_AFTER_MS,
  requestArtistCatalog,
  runArtistJob,
  STALE_RUNNING_MS,
} from "@/server/services/catalog/queue";

const NOW = Date.parse("2026-11-01T12:00:00Z");
const ago = (ms: number) => new Date(NOW - ms);

type Row = Record<string, any>;

/** In-memory stand-in for prisma.ingestJob. */
const fakePrisma = () => {
  const jobs: Row[] = [];
  let n = 0;
  return {
    jobs,
    ingestJob: {
      findUnique: async ({ where }: Row) =>
        where.id
          ? (jobs.find((j) => j.id === where.id) ?? null)
          : (jobs.find(
              (j) =>
                j.kind === where.kind_key.kind && j.key === where.kind_key.key
            ) ?? null),
      findUniqueOrThrow: async ({ where }: Row) => {
        const j = jobs.find((x) => x.id === where.id);
        if (!j) throw new Error("not found");
        return j;
      },
      create: async ({ data }: Row) => {
        const row = {
          id: `job${++n}`,
          attempts: 0,
          startedAt: null,
          finishedAt: null,
          ...data,
        };
        jobs.push(row);
        return row;
      },
      update: async ({ where, data }: Row) =>
        Object.assign(
          jobs.find((j) => j.id === where.id)!,
          data
        ),
      updateMany: async ({ where, data }: Row) => {
        const hit = jobs.filter(
          (j) => j.id === where.id && j.status === where.status
        );
        for (const j of hit) {
          Object.assign(j, {
            ...data,
            attempts: j.attempts + data.attempts.increment,
          });
        }
        return { count: hit.length };
      },
    },
  } as any;
};

const kdot = { mbid: "kdot", name: "Kendrick Lamar" };

describe("isDue", () => {
  const job = (status: string, extra: Row = {}) =>
    ({
      status,
      attempts: 1,
      startedAt: null,
      finishedAt: null,
      ...extra,
    }) as any;

  it("runs pending jobs and retries failures up to the limit", () => {
    expect(isDue(job("pending"), NOW)).toBe(true);
    expect(isDue(job("failed", { attempts: 1 }), NOW)).toBe(true);
    expect(
      isDue(
        job("failed", {
          attempts: MAX_ATTEMPTS,
          finishedAt: new Date(NOW - 1000),
        }),
        NOW
      )
    ).toBe(false);
    // ...but not forever: retried a day after the last failure.
    expect(
      isDue(
        job("failed", {
          attempts: MAX_ATTEMPTS,
          finishedAt: new Date(NOW - FAILED_RETRY_MS - 1),
        }),
        NOW
      )
    ).toBe(true);
  });

  it("leaves a healthy running job alone but recovers a stale one", () => {
    expect(isDue(job("running", { startedAt: ago(60_000) }), NOW)).toBe(false);
    expect(
      isDue(job("running", { startedAt: ago(STALE_RUNNING_MS + 1) }), NOW)
    ).toBe(true);
  });

  it("refreshes a finished artist only after the refresh window", () => {
    expect(isDue(job("done", { finishedAt: ago(1000) }), NOW)).toBe(false);
    expect(
      isDue(job("done", { finishedAt: ago(REFRESH_AFTER_MS + 1) }), NOW)
    ).toBe(true);
  });
});

describe("requestArtistCatalog", () => {
  it("creates one job per artist; repeat scans are a no-op while it runs or after it's done", async () => {
    const prisma = fakePrisma();
    const id = await requestArtistCatalog(prisma, kdot, "scan_pick", NOW);
    expect(id).toBe("job1");
    expect(prisma.jobs).toHaveLength(1);

    prisma.jobs[0].status = "running";
    prisma.jobs[0].startedAt = ago(1000);
    expect(
      await requestArtistCatalog(prisma, kdot, "scan_match", NOW)
    ).toBeNull();

    prisma.jobs[0].status = "done";
    prisma.jobs[0].finishedAt = ago(1000);
    expect(
      await requestArtistCatalog(prisma, kdot, "scan_match", NOW)
    ).toBeNull();
    expect(prisma.jobs).toHaveLength(1);
  });

  it("re-queues a failed job", async () => {
    const prisma = fakePrisma();
    await requestArtistCatalog(prisma, kdot, "scan_pick", NOW);
    Object.assign(prisma.jobs[0], {
      status: "failed",
      attempts: 1,
      error: "boom",
    });
    expect(await requestArtistCatalog(prisma, kdot, "scan_confirm", NOW)).toBe(
      "job1"
    );
    expect(prisma.jobs[0]).toMatchObject({ status: "pending", error: null });
  });

  it("gives an exhausted job a fresh round of attempts after the cooldown", async () => {
    const prisma = fakePrisma();
    await requestArtistCatalog(prisma, kdot, "scan_pick", NOW);
    const failedAt = new Date(NOW);
    Object.assign(prisma.jobs[0], {
      status: "failed",
      attempts: MAX_ATTEMPTS,
      finishedAt: failedAt,
    });
    expect(
      await requestArtistCatalog(prisma, kdot, "scan_match", NOW + 1000)
    ).toBeNull();
    const later = NOW + FAILED_RETRY_MS + 1000;
    expect(await requestArtistCatalog(prisma, kdot, "scan_match", later)).toBe(
      "job1"
    );
    expect(prisma.jobs[0]).toMatchObject({ status: "pending", attempts: 0 });
  });
});

describe("claimJob", () => {
  it("lets exactly one caller claim a pending job", async () => {
    const prisma = fakePrisma();
    const id = (await requestArtistCatalog(prisma, kdot, "scan_pick", NOW))!;
    const [a, b] = await Promise.all([
      claimJob(prisma, id),
      claimJob(prisma, id),
    ]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    expect(prisma.jobs[0]).toMatchObject({ status: "running", attempts: 1 });
  });
});

describe("runArtistJob", () => {
  /** outcomes: ingest result per release; vinyl: MB vinyl releases per release. */
  const deps = (
    outcomes: Record<string, string | Error>,
    mbVinyl: Record<string, number> = Object.fromEntries(
      Object.keys(outcomes).map((id) => [id, 1])
    ),
    discogs: Record<string, number | null> = {}
  ) => ({
    embedder: vi.fn(async () => ({ model: "clip-vit-b32" }) as any),
    discography: vi.fn(async () =>
      Object.keys(outcomes).map((id) => ({ id, title: id }))
    ),
    vinylReleases: vi.fn(async () => new Map(Object.entries(mbVinyl))),
    discogsVinyl: vi.fn(async (_artist: string, title: string) =>
      title in discogs ? discogs[title] : 0
    ),
    saveVinyl: vi.fn(async () => undefined),
    ingest: vi.fn(async (_e: unknown, mbid: string, _opts?: unknown) => {
      const o = outcomes[mbid];
      if (o instanceof Error) throw o;
      return { status: o, mbid } as any;
    }),
  });

  it("ingests every vinyl release, counts outcomes, and marks the job done", async () => {
    const prisma = fakePrisma();
    const id = (await requestArtistCatalog(prisma, kdot, "scan_pick", NOW))!;
    await claimJob(prisma, id);
    const d = deps({
      gnx: "added",
      gkmc: "skipped",
      demo: "no-cover",
      broken: new Error("timeout"),
    });

    const stats = await runArtistJob(prisma, id, d);

    expect(d.discography).toHaveBeenCalledWith("kdot", expect.any(Number));
    expect(d.ingest).toHaveBeenCalledTimes(4);
    // Every release is vectorised with the full augment set.
    expect(d.ingest.mock.calls[0][2]).toEqual({ augment: true });
    expect(stats).toEqual({
      releases: 4,
      vinyl: 4,
      notVinyl: 0,
      unknown: 0,
      added: 1,
      skipped: 1,
      noCover: 1,
      failed: 1,
      known: 0,
      notVinylIds: [],
      learned: expect.any(Array),
      runs: 1,
    });
    expect(prisma.jobs[0]).toMatchObject({
      status: "done",
      attempts: 0,
      error: null,
    });
  });

  it("only vectorises albums pressed on vinyl, asking Discogs when MusicBrainz has none", async () => {
    const prisma = fakePrisma();
    const id = (await requestArtistCatalog(prisma, kdot, "scan_pick", NOW))!;
    await claimJob(prisma, id);
    const d = deps(
      {
        gkmc: "added",
        lostAndFound: "added",
        mixtape: "added",
        outage: "added",
      },
      { gkmc: 4, lostAndFound: 0, mixtape: 0, outage: 0 },
      { lostAndFound: 4, mixtape: 0, outage: null }
    );

    const stats = await runArtistJob(prisma, id, d);

    expect(d.ingest.mock.calls.map((c) => c[1])).toEqual([
      "gkmc",
      "lostAndFound",
    ]);
    // MusicBrainz already said yes for gkmc: no Discogs request.
    expect(d.discogsVinyl.mock.calls.map((c) => c[1])).toEqual([
      "lostAndFound",
      "mixtape",
      "outage",
    ]);
    expect(stats).toMatchObject({
      vinyl: 2,
      notVinyl: 1,
      unknown: 1,
      added: 2,
    });
    // Not on vinyl is remembered on the job (there's no album row to write
    // to); vinyl status is written once the album exists.
    expect(stats.notVinylIds).toEqual(["mixtape"]);
    expect(d.saveVinyl).not.toHaveBeenCalledWith("mixtape", expect.anything());
    expect(d.saveVinyl).toHaveBeenCalledWith("lostAndFound", {
      status: "yes",
      releases: 4,
      source: "discogs",
    });
  });

  it("doesn't load the model when no release is on vinyl", async () => {
    const prisma = fakePrisma();
    const id = (await requestArtistCatalog(prisma, kdot, "scan_pick", NOW))!;
    await claimJob(prisma, id);
    const d = deps({ tape: "added" }, { tape: 0 });
    await runArtistJob(prisma, id, d);
    expect(d.embedder).not.toHaveBeenCalled();
    expect(prisma.jobs[0]).toMatchObject({ status: "done" });
  });

  it("marks the job failed when the discography can't be fetched", async () => {
    const prisma = fakePrisma();
    const id = (await requestArtistCatalog(prisma, kdot, "scan_pick", NOW))!;
    await claimJob(prisma, id);
    const d = deps({});
    d.discography.mockRejectedValueOnce(new Error("MusicBrainz 503"));

    await runArtistJob(prisma, id, d);
    expect(prisma.jobs[0]).toMatchObject({
      status: "failed",
      error: "MusicBrainz 503",
    });
  });
});

describe("learnFromExplore", () => {
  const prismaWith = (recent: number) => {
    const count = vi.fn(async () => recent);
    return { count, prisma: { ingestJob: { count } } as never };
  };
  const artist = {
    mbid: "a1b2c3d4-0000-4000-8000-000000000001",
    name: "Mobb Deep",
  };

  it("queues the artist's catalog with the explore trigger", async () => {
    const { prisma, count } = prismaWith(0);
    const start = vi.fn();
    expect(
      await learnFromExplore(prisma, artist, "explore_record", start, NOW)
    ).toBe(true);
    expect(start).toHaveBeenCalledWith(artist, "explore_record");
    expect(count).toHaveBeenCalledWith({
      where: {
        trigger: {
          in: ["explore_record", "explore_person", "explore_similar"],
        },
        updatedAt: { gte: new Date(NOW - 60 * 60 * 1000) },
      },
    });
  });

  it("stops asking once Explore has queued its hourly share", async () => {
    const { prisma } = prismaWith(EXPLORE_LEARN_PER_HOUR);
    const start = vi.fn();
    expect(
      await learnFromExplore(prisma, artist, "explore_person", start, NOW)
    ).toBe(false);
    expect(start).not.toHaveBeenCalled();
  });

  it("never learns without an artist id, or Various Artists", async () => {
    const { prisma, count } = prismaWith(0);
    const start = vi.fn();
    await learnFromExplore(
      prisma,
      { mbid: null, name: "X" },
      "explore_record",
      start,
      NOW
    );
    await learnFromExplore(
      prisma,
      { mbid: "89ad4ac3-39f7-470e-963a-56509c546377", name: "Various Artists" },
      "explore_record",
      start,
      NOW
    );
    expect(start).not.toHaveBeenCalled();
    expect(count).not.toHaveBeenCalled();
  });
});

describe("smarter catalog jobs", () => {
  const base = (over: Row = {}) => ({
    embedder: vi.fn(async () => ({ model: "clip-vit-b32" }) as any),
    discography: vi.fn(async () => [
      { id: "own1", title: "Own One" },
      { id: "old", title: "Already Here" },
    ]),
    vinylReleases: vi.fn(
      async () =>
        new Map([
          ["own1", 1],
          ["old", 1],
        ])
    ),
    discogsVinyl: vi.fn(async () => 0),
    saveVinyl: vi.fn(async () => undefined),
    ingest: vi.fn(
      async (_e: unknown, mbid: string) => ({ status: "added", mbid }) as any
    ),
    known: vi.fn(
      async (ids: string[]) => new Set(ids.filter((id) => id === "old"))
    ),
    warmExplore: vi.fn(async () => undefined),
    ...over,
  });

  it("learns what a person is credited on, skipping records we already have", async () => {
    const prisma = fakePrisma();
    const id = await requestCatalog(
      prisma,
      "person",
      { mbid: "rubinson", name: "David Rubinson" },
      "explore_person",
      NOW
    );
    await claimJob(prisma, id!);
    const vinylInGroup = vi.fn(async (rg: string) =>
      rg === "headhunters" ? 3 : 0
    );
    const d = base({
      credited: vi.fn(async () => [
        { id: "headhunters", title: "Head Hunters" },
        { id: "old", title: "Already Here" },
        { id: "cd-only", title: "CD Only" },
      ]),
      vinylInGroup,
    });
    const stats = await runArtistJob(prisma, id!, d);

    expect(prisma.jobs[0].kind).toBe("person");
    expect(d.ingest.mock.calls.map((c) => c[1]).sort()).toEqual([
      "headhunters",
      "own1",
    ]);
    // Own releases come from the artist-wide vinyl lookup; only credits cost a call each.
    expect(vinylInGroup.mock.calls.map((c) => c[0]).sort()).toEqual([
      "cd-only",
      "headhunters",
    ]);
    // Discogs searches by artist name, which doesn't fit someone else's record.
    expect(d.discogsVinyl).not.toHaveBeenCalled();
    // No vinyl on MusicBrainz and no Discogs to ask: unknown, not "no".
    expect(stats).toMatchObject({ known: 1, unknown: 1, notVinylIds: [] });
    expect(d.warmExplore).toHaveBeenCalledWith(
      expect.arrayContaining(["headhunters", "own1"])
    );
  });

  it("counts only new records toward the limit, so later albums get learned", async () => {
    const prisma = fakePrisma();
    const id = await requestCatalog(prisma, "artist", kdot, "cli", NOW);
    await claimJob(prisma, id!);
    const d = base();
    await runArtistJob(prisma, id!, d);
    expect(d.ingest.mock.calls.map((c) => c[1])).toEqual(["own1"]);
  });

  it("doesn't re-ask about records it recently found weren't on vinyl", async () => {
    const prisma = fakePrisma();
    const id = await requestCatalog(prisma, "artist", kdot, "cli", NOW);
    prisma.jobs[0].stats = { notVinylIds: ["own1"] };
    prisma.jobs[0].finishedAt = ago(1000);
    await claimJob(prisma, id!);
    const d = base({ vinylReleases: vi.fn(async () => new Map()) });
    await runArtistJob(prisma, id!, d);
    expect(d.discogsVinyl).not.toHaveBeenCalledWith(
      "Kendrick Lamar",
      "Own One"
    );
  });

  it("forgets 'not on vinyl' after a while, since reissues happen", () => {
    expect(
      recentlyNotVinyl(
        { stats: { notVinylIds: ["a"] }, finishedAt: ago(1000) },
        NOW
      )
    ).toEqual(new Set(["a"]));
    expect(
      recentlyNotVinyl(
        {
          stats: { notVinylIds: ["a"] },
          finishedAt: ago(NOT_VINYL_RECHECK_MS + 1),
        },
        NOW
      ).size
    ).toBe(0);
    expect(recentlyNotVinyl({ stats: null, finishedAt: null }, NOW).size).toBe(
      0
    );
  });
});

describe("requestCatalog", () => {
  it("skips the artist job while a person job covers the same artist", async () => {
    const prisma = fakePrisma();
    const person = await requestCatalog(
      prisma,
      "person",
      kdot,
      "explore_person",
      NOW
    );
    expect(person).toBeTruthy();
    expect(
      await requestCatalog(prisma, "artist", kdot, "explore_record", NOW)
    ).toBeNull();
    expect(prisma.jobs).toHaveLength(1);
  });
});

describe("resumable jobs", () => {
  const base = (over: Row = {}) => ({
    embedder: vi.fn(async () => ({ model: "clip-vit-b32" }) as any),
    discography: vi.fn(async () => [
      { id: "deep-cut", title: "Deep Cut" },
      { id: "classic", title: "Classic" },
      { id: "mid", title: "Mid" },
    ]),
    // Pressings: the classic is in everyone's crate.
    vinylReleases: vi.fn(
      async () =>
        new Map([
          ["deep-cut", 1],
          ["classic", 40],
          ["mid", 6],
        ])
    ),
    discogsVinyl: vi.fn(async () => 0),
    saveVinyl: vi.fn(async () => undefined),
    ingest: vi.fn(
      async (_e: unknown, mbid: string) => ({ status: "added", mbid }) as any
    ),
    ...over,
  });

  it("learns the most-pressed records first", async () => {
    const prisma = fakePrisma();
    const id = (await requestCatalog(prisma, "artist", kdot, "cli", NOW))!;
    await claimJob(prisma, id);
    const d = base();
    await runArtistJob(prisma, id, d);
    expect(d.ingest.mock.calls.map((c) => c[1])).toEqual([
      "classic",
      "mid",
      "deep-cut",
    ]);
  });

  it("pauses at the deadline, saves its place, and the next run carries on", async () => {
    const prisma = fakePrisma();
    const id = (await requestCatalog(prisma, "artist", kdot, "cli", NOW))!;
    await claimJob(prisma, id);
    let t = NOW;
    // Each ingest takes a minute; the run has two.
    const d = base({
      now: () => t,
      deadline: NOW + 2 * 60_000 - 1,
      ingest: vi.fn(async (_e: unknown, mbid: string) => {
        t += 60_000;
        return { status: "added", mbid } as any;
      }),
    });
    const first = await runArtistJob(prisma, id, d);
    expect(prisma.jobs[0].status).toBe("pending");
    expect(first.learned).toEqual(["classic", "mid"]);
    expect(prisma.jobs[0].stats.plan.remaining.map((r: Row) => r.id)).toEqual([
      "deep-cut",
    ]);

    // Next run: no re-planning, picks up the deep cut, finishes.
    await claimJob(prisma, id);
    const next = base({ now: () => t });
    const done = await runArtistJob(prisma, id, next);
    expect(next.discography).not.toHaveBeenCalled();
    expect(next.ingest.mock.calls.map((c) => c[1])).toEqual(["deep-cut"]);
    expect(prisma.jobs[0].status).toBe("done");
    expect(done).toMatchObject({ added: 3, runs: 2 });
    expect(done.plan).toBeUndefined();
  });

  it("rebuilds a stale plan instead of resuming it", () => {
    const plan = { createdAt: new Date(NOW).toISOString(), remaining: [] };
    expect(resumablePlan({ plan }, NOW + 1000)).not.toBeNull();
    expect(resumablePlan({ plan }, NOW + 2 * 24 * 60 * 60 * 1000)).toBeNull();
    expect(resumablePlan(null, NOW)).toBeNull();
  });

  it("keeps MusicBrainz order between equally pressed records", () => {
    expect(
      byPressings([
        { id: "a", title: "A", pressings: 2 },
        { id: "b", title: "B", pressings: 5 },
        { id: "c", title: "C", pressings: 2 },
      ]).map((g) => g.id)
    ).toEqual(["b", "a", "c"]);
  });
});
