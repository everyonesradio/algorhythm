import { describe, expect, it, vi } from "vitest";

import type {
  MbArtistCredits,
  MbCreditRelease,
} from "@/server/services/catalog/musicbrainz";
import {
  creditCandidates,
  creditsFromRelease,
  personFromArtist,
} from "@/server/services/explore/credits";
import {
  type ExploreDeps,
  getExploreRecord,
} from "@/server/services/explore/explore";
import { DETAILS_TTL_MS } from "@/server/services/library/album-details";

import headHunters from "./fixtures/head-hunters-release.json";

const NOW = Date.parse("2026-12-27T12:00:00Z");
const release = headHunters as unknown as MbCreditRelease;

const group = (label: string) =>
  creditsFromRelease(release).groups.find((g) => g.label === label);

describe("creditsFromRelease (Head Hunters, real MusicBrainz data)", () => {
  it("lists the producers", () => {
    expect(group("Produced by")?.people.map((p) => p.name)).toEqual([
      "Herbie Hancock",
      "David Rubinson",
    ]);
  });

  it("merges release and track credits into one row per musician", () => {
    const musicians = group("Musicians")!.people;
    expect(musicians.map((p) => p.name)).toEqual([
      "Herbie Hancock",
      "Paul Jackson",
      "Harvey Mason",
      "Bennie Maupin",
      "Bill Summers",
    ]);
    const herbie = musicians.find((p) => p.name === "Herbie Hancock")!;
    expect(herbie.roles).toEqual(
      expect.arrayContaining(["Rhodes piano", "clavinet", "synthesizer"])
    );
    expect(new Set(herbie.roles).size).toBe(herbie.roles.length);
    expect(herbie.roles).not.toContain("other instruments");
  });

  it("keeps the studio and the label, and orders groups", () => {
    const c = creditsFromRelease(release);
    expect(c.places.length).toBeGreaterThan(0);
    expect(c.places[0].roles).toEqual(["Recorded"]);
    expect(c.labels.map((l) => l.name)).toEqual(["Columbia"]);
    expect(c.groups.map((g) => g.label)).toEqual([
      "Produced by",
      "Musicians",
      "Arranged by",
      "Artwork & notes",
    ]);
  });
});

describe("creditsFromRelease edge cases", () => {
  const artist = (id: string, name = id) => ({ id, name });

  it("reads modifiers into the role and writers from the work", () => {
    const c = creditsFromRelease({
      id: "r",
      title: "T",
      relations: [
        {
          type: "engineer",
          "target-type": "artist",
          attributes: ["assistant"],
          artist: artist("a1", "Ann"),
        },
        {
          type: "producer",
          "target-type": "artist",
          attributes: ["executive"],
          artist: artist("a2", "Bo"),
        },
        { type: "misc", "target-type": "artist", artist: artist("a3") },
      ],
      media: [
        {
          tracks: [
            {
              title: "Song",
              recording: {
                id: "rec",
                title: "Song",
                relations: [
                  {
                    type: "performance",
                    "target-type": "work",
                    work: {
                      id: "w",
                      title: "Song",
                      relations: [
                        {
                          type: "composer",
                          "target-type": "artist",
                          artist: artist("a4", "Cy"),
                        },
                      ],
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
      "label-info": [{ label: { id: "l", name: "[no label]" } }],
    });
    expect(c.groups).toEqual([
      {
        label: "Produced by",
        people: [{ mbid: "a2", name: "Bo", roles: ["Executive producer"] }],
      },
      {
        label: "Written by",
        people: [{ mbid: "a4", name: "Cy", roles: ["Composer"] }],
      },
      {
        label: "Engineering",
        people: [{ mbid: "a1", name: "Ann", roles: ["Assistant engineer"] }],
      },
    ]);
    expect(c.labels).toEqual([]);
  });

  it("returns empty groups for a release with no credits", () => {
    expect(creditsFromRelease({ id: "r", title: "T" })).toEqual({
      releaseId: "r",
      groups: [],
      places: [],
      labels: [],
    });
  });
});

describe("creditCandidates", () => {
  it("tries vinyl first, then the oldest, skipping releases without tracks", () => {
    const tracks = [{ number: "1", title: "x" }];
    expect(
      creditCandidates([
        {
          id: "cd",
          title: "T",
          date: "1990",
          media: [{ format: "CD", tracks }],
        },
        { id: "empty", title: "T", date: "1970", media: [] },
        {
          id: "lp",
          title: "T",
          date: "2008",
          media: [{ format: '12" Vinyl', tracks }],
        },
        {
          id: "cd2",
          title: "T",
          date: "1985",
          media: [{ format: "CD", tracks }],
        },
      ])
    ).toEqual(["lp", "cd2"]);
  });
});

describe("personFromArtist", () => {
  const rel = (over: Record<string, unknown>) => ({
    type: "producer",
    "target-type": "release",
    direction: "forward" as const,
    ...over,
  });

  it("collapses pressings into one record, oldest year, all roles, newest first", () => {
    const artist: MbArtistCredits = {
      id: "p",
      name: "David Rubinson",
      relations: [
        rel({ release: { id: "r1", title: "Head Hunters", date: "2008" } }),
        rel({
          release: { id: "r2", title: "Head Hunters", date: "1973-10-26" },
        }),
        rel({ type: "engineer", release: { id: "r3", title: "Head Hunters" } }),
        rel({ release: { id: "r4", title: "Thrust", date: "1974" } }),
        rel({ type: "misc", release: { id: "r5", title: "Ignored" } }),
        rel({
          direction: "backward",
          release: { id: "r6", title: "Backward" },
        }),
      ],
    };
    const p = personFromArtist(artist, []);
    expect(p.credited).toEqual([
      {
        kind: "release",
        mbid: "r4",
        title: "Thrust",
        year: 1974,
        roles: ["Producer"],
      },
      {
        kind: "release",
        mbid: "r1",
        title: "Head Hunters",
        year: 1973,
        roles: ["Producer", "Engineer"],
      },
    ]);
  });

  it("links the record page when a release group is known and skips their own albums", () => {
    const p = personFromArtist(
      {
        id: "h",
        name: "Herbie Hancock",
        relations: [
          rel({ release: { id: "r1", title: "Head Hunters" } }),
          rel({
            "target-type": "release_group",
            release_group: { id: "rg1", title: "Head Hunters" },
          }),
          rel({
            "target-type": "release_group",
            release_group: {
              id: "rg2",
              title: "Other",
              "first-release-date": "1980",
            },
          }),
        ],
      },
      [{ id: "rg-own", title: "Other", "first-release-date": "1980" }]
    );
    expect(p.credited).toEqual([
      expect.objectContaining({
        kind: "release-group",
        mbid: "rg1",
        title: "Head Hunters",
      }),
    ]);
    expect(p.own).toEqual([
      {
        kind: "release-group",
        mbid: "rg-own",
        title: "Other",
        year: 1980,
        roles: [],
      },
    ]);
  });
});

describe("getExploreRecord", () => {
  const fakePrisma = () => {
    const rows = new Map<string, { data: unknown }>();
    return {
      rows,
      prisma: {
        exploreCache: {
          findUnique: vi.fn(
            async ({ where }: { where: { key: string } }) =>
              rows.get(where.key) ?? null
          ),
          upsert: vi.fn(
            async ({
              where,
              create,
            }: {
              where: { key: string };
              create: { data: unknown };
            }) => {
              rows.set(where.key, { data: create.data });
            }
          ),
        },
      } as never,
    };
  };

  const deps = (over: Partial<ExploreDeps> = {}): ExploreDeps => ({
    releaseGroup: vi.fn(async () => ({
      id: "rg",
      title: "Head Hunters",
      "first-release-date": "1973-10-26",
      "artist-credit": [
        { name: "Herbie Hancock", artist: { id: "h", name: "Herbie Hancock" } },
      ],
    })),
    releases: vi.fn(async () => [
      {
        id: "lp",
        title: "Head Hunters",
        media: [
          { format: "Vinyl", tracks: [{ number: "A1", title: "Chameleon" }] },
        ],
      },
    ]),
    releaseCredits: vi.fn(async () => release),
    artist: vi.fn(),
    discography: vi.fn(),
    ...over,
  });

  it("builds the record once and serves it from the cache until it expires", async () => {
    const { prisma } = fakePrisma();
    const d = deps();
    const out = await getExploreRecord(prisma, "rg", d, NOW);
    expect(out.album.title).toBe("Head Hunters");
    expect(out.coverUrl).toBe(
      "https://coverartarchive.org/release-group/rg/front-500"
    );
    expect(out.credits.groups[0].label).toBe("Produced by");

    await getExploreRecord(prisma, "rg", d, NOW + 1000);
    expect(d.releaseGroup).toHaveBeenCalledTimes(1);
    await getExploreRecord(prisma, "rg", d, NOW + DETAILS_TTL_MS + 1);
    expect(d.releaseGroup).toHaveBeenCalledTimes(2);
  });

  it("still returns the record when credits fail, and retries sooner", async () => {
    const { prisma, rows } = fakePrisma();
    const out = await getExploreRecord(
      prisma,
      "rg",
      deps({
        releaseCredits: vi.fn(async () => Promise.reject(new Error("503"))),
      }),
      NOW
    );
    expect(out.credits.groups).toEqual([]);
    expect((rows.get("record:rg")!.data as { partial: boolean }).partial).toBe(
      true
    );
  });
});
