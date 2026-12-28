import { describe, expect, it } from "vitest";

import {
  creditLinksFor,
  digNext,
  getSimilarArtists,
  workedWith,
} from "@/server/services/explore/explore";
import { similarFromRows } from "@/server/services/explore/similar";

type Link = ReturnType<typeof creditLinksFor>[number];
type Where = Record<string, unknown>;

const matches = (row: Link, where: Where) =>
  Object.entries(where).every(([k, cond]) => {
    const v = row[k as keyof Link];
    if (cond && typeof cond === "object") {
      const c = cond as { in?: unknown[]; not?: unknown };
      if (c.in) return c.in.includes(v);
      if ("not" in c) return v !== c.not;
    }
    return v === cond;
  });

/** In-memory stand-in for prisma.creditLink. */
const fakePrisma = (links: Link[]) =>
  ({
    creditLink: {
      findMany: async ({ where }: { where: Where }) =>
        links.filter((l) => matches(l, where)),
    },
  }) as never;

const album = (
  title: string,
  artist: string,
  artistMbid: string,
  year: number
) => ({
  title,
  artist,
  artistMbid,
  releaseYear: year,
});

// Head Hunters and Thrust share Maupin and Jackson; Flood shares Maupin.
const people = {
  herbie: { mbid: "herbie", name: "Herbie Hancock", roles: ["keyboards"] },
  maupin: { mbid: "maupin", name: "Bennie Maupin", roles: ["saxophone"] },
  jackson: { mbid: "jackson", name: "Paul Jackson", roles: ["bass"] },
  mason: { mbid: "mason", name: "Harvey Mason", roles: ["drums"] },
};
const credits = (...ps: (typeof people)[keyof typeof people][]) => ({
  releaseId: "r",
  groups: [{ label: "Musicians", people: ps }],
  places: [],
  labels: [],
});
const map = [
  ...creditLinksFor(
    "headhunters",
    album("Head Hunters", "Herbie Hancock", "herbie", 1973),
    credits(people.herbie, people.maupin, people.jackson, people.mason)
  ),
  ...creditLinksFor(
    "thrust",
    album("Thrust", "Herbie Hancock", "herbie", 1974),
    credits(people.herbie, people.maupin, people.jackson)
  ),
  ...creditLinksFor(
    "flood",
    album("Flood", "Herbie Hancock", "herbie", 1975),
    credits(people.herbie, people.maupin)
  ),
  ...creditLinksFor(
    "sextant",
    album("Sextant", "Herbie Hancock", "herbie", 1973),
    credits(people.herbie)
  ),
];

describe("creditLinksFor", () => {
  it("keeps one row per person, with every role they had", () => {
    const rows = creditLinksFor("rg", album("X", "A", "a", 2000), {
      releaseId: "r",
      groups: [
        { label: "Produced by", people: [{ mbid: "p", name: "P", roles: [] }] },
        {
          label: "Musicians",
          people: [{ mbid: "p", name: "P", roles: ["bass"] }],
        },
      ],
      places: [],
      labels: [],
    });
    expect(rows).toHaveLength(1);
    expect(rows[0].roles).toEqual(["Produced by", "bass"]);
  });
});

describe("digNext", () => {
  it("follows the players, not just the band's other albums", async () => {
    const next = await digNext(fakePrisma(map), "headhunters");
    expect(next.map((r) => r.mbid)).toEqual(["thrust", "flood"]);
    expect(next[0].shared).toEqual(["Bennie Maupin", "Paul Jackson"]);
    // Sextant shares only the band leader, so it isn't a lead.
    expect(next.some((r) => r.mbid === "sextant")).toBe(false);
  });

  it("is empty for a record we haven't mapped yet", async () => {
    expect(await digNext(fakePrisma(map), "unknown")).toEqual([]);
  });
});

describe("workedWith", () => {
  it("ranks people by how many records they share", async () => {
    const list = await workedWith(fakePrisma(map), "maupin");
    expect(list[0]).toEqual({
      mbid: "herbie",
      name: "Herbie Hancock",
      records: 3,
    });
    expect(list[1]).toEqual({
      mbid: "jackson",
      name: "Paul Jackson",
      records: 2,
    });
    expect(list.some((p) => p.mbid === "maupin")).toBe(false);
  });
});

describe("similarFromRows", () => {
  const self = "27613b78-1b9d-4ec3-9db5-fa0743465fdd";
  const miles = "561d854a-6a28-4aa7-8c99-323e6ce46c2a";
  const trane = "b625448e-bf4a-41c3-a421-72ad46cdb831";

  it("ranks by score, drops the artist itself, duplicates and bad ids", () => {
    const rows = [
      { artist_mbid: trane, name: "John Coltrane", score: 50 },
      { artist_mbid: miles, name: "Miles Davis", score: 90 },
      { artist_mbid: self, name: "Herbie Hancock", score: 99 },
      { artist_mbid: miles, name: "Miles Davis", score: 10 },
      { artist_mbid: "not-an-id", name: "Bad", score: 100 },
    ];
    expect(similarFromRows(rows, self)).toEqual([
      { mbid: miles, name: "Miles Davis" },
      { mbid: trane, name: "John Coltrane" },
    ]);
  });

  it("reads the nested shape too, and nothing from junk", () => {
    expect(
      similarFromRows(
        [{ data: [{ artist_mbid: miles, name: "Miles Davis" }] }],
        self
      )
    ).toEqual([{ mbid: miles, name: "Miles Davis" }]);
    expect(similarFromRows({ error: "nope" }, self)).toEqual([]);
  });
});

describe("getSimilarArtists", () => {
  it("doesn't cache a failed ListenBrainz call, so the next visit tries again", async () => {
    const rows = new Map<string, unknown>();
    const prisma = {
      exploreCache: {
        findUnique: async ({ where }: { where: { key: string } }) =>
          rows.has(where.key) ? { data: rows.get(where.key) } : null,
        upsert: async ({
          where,
          create,
        }: {
          where: { key: string };
          create: { data: unknown };
        }) => {
          rows.set(where.key, create.data);
        },
      },
    } as never;
    const down = { similar: async () => ({ artists: [], transient: true }) };
    expect(await getSimilarArtists(prisma, "h", down)).toEqual([]);
    expect(rows.size).toBe(0);
    const up = {
      similar: async () => ({
        artists: [{ mbid: "m", name: "Miles Davis" }],
        transient: false,
      }),
    };
    expect(await getSimilarArtists(prisma, "h", up)).toEqual([
      { mbid: "m", name: "Miles Davis" },
    ]);
  });
});
