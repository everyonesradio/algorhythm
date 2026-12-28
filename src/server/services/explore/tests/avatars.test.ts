import { describe, expect, it, vi } from "vitest";

import type { SpotifyArtist } from "@/server/services/catalog/spotify";
import {
  AVATAR_RETRY_MS,
  AVATAR_TTL_MS,
  avatarOf,
  getAvatars,
  matchByName,
  spotifyIdOf,
} from "@/server/services/explore/avatars";

const NOW = Date.parse("2026-12-28T00:00:00Z");

const artist = (id: string, name: string, image = true): SpotifyArtist => ({
  id,
  name,
  images: image
    ? [
        { url: `https://i.scdn.co/image/${id}-640`, width: 640, height: 640 },
        { url: `https://i.scdn.co/image/${id}-320`, width: 320, height: 320 },
        { url: `https://i.scdn.co/image/${id}-160`, width: 160, height: 160 },
        { url: `https://i.scdn.co/image/${id}-64`, width: 64, height: 64 },
      ]
    : [],
  external_urls: { spotify: `https://open.spotify.com/artist/${id}` },
});

const HERBIE = "2ZvrvbQNrHKwjT7qfGFFUW";
const BILL_PIANO = "4jXfFzeP66Zy67HM2mvIIF";
const BILL_SAX = "0aGSPzQvKpsxDXvYkTAHvZ";

/** In-memory stand-in for prisma.exploreCache. */
const fakePrisma = () => {
  const rows = new Map<string, unknown>();
  return {
    rows,
    exploreCache: {
      findMany: async ({ where }: { where: { key: { in: string[] } } }) =>
        where.key.in
          .filter((k) => rows.has(k))
          .map((k) => ({ key: k, data: rows.get(k) })),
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
  };
};

const deps = (over: Partial<Record<string, unknown>> = {}) => ({
  byIds: vi.fn(async (ids: string[]) =>
    ids.map((id) => artist(id, id === HERBIE ? "Herbie Hancock" : "x"))
  ),
  search: vi.fn(async (name: string) =>
    name === "Bill Evans"
      ? [artist(BILL_PIANO, "Bill Evans"), artist(BILL_SAX, "Bill Evans")]
      : name === "Miles Davis"
        ? [
            artist("0kbYTNQb4Pb1rPbbaF0pT4", "Miles Davis"),
            artist("1x", "Miles Davis Tribute Band"),
          ]
        : []
  ),
  spotifyIdFor: vi.fn(async (mbid: string) =>
    mbid === "bill-piano" ? BILL_PIANO : null
  ),
  ...over,
});

describe("spotifyIdOf", () => {
  it("reads the Spotify artist link MusicBrainz holds", () => {
    expect(
      spotifyIdOf([
        { url: { resource: "https://www.wikidata.org/wiki/Q1" } },
        { url: { resource: `https://open.spotify.com/artist/${HERBIE}` } },
      ])
    ).toBe(HERBIE);
    expect(
      spotifyIdOf([{ url: { resource: "https://open.spotify.com/album/x" } }])
    ).toBeNull();
  });
});

describe("matchByName", () => {
  it("takes a unique exact name, ignoring case, accents and 'The'", () => {
    expect(
      matchByName("Miles Davis", [
        artist("a", "miles davis"),
        artist("b", "Miles Davis Quintet"),
      ])?.id
    ).toBe("a");
    expect(matchByName("The Meters", [artist("m", "Meters")])?.id).toBe("m");
  });

  it("ignores a photo-less duplicate profile (the real Miles Davis case)", () => {
    expect(
      matchByName("Miles Davis", [
        artist("0kbYTNQb4Pb1rPbbaF0pT4", "Miles Davis"),
        artist("dupe", "Miles Davis", false),
      ])?.id
    ).toBe("0kbYTNQb4Pb1rPbbaF0pT4");
  });

  it("refuses when Spotify's top exact match has no photo", () => {
    expect(
      matchByName("Miles Davis", [
        artist("dupe", "Miles Davis", false),
        artist("0kbYTNQb4Pb1rPbbaF0pT4", "Miles Davis"),
      ])
    ).toBeNull();
  });

  it("refuses when two artists share the name: a wrong face is worse than a letter", () => {
    expect(
      matchByName("Bill Evans", [
        artist(BILL_PIANO, "Bill Evans"),
        artist(BILL_SAX, "Bill Evans"),
      ])
    ).toBeNull();
  });
});

describe("avatarOf", () => {
  it("picks the smallest image that's still sharp, with the artist link", () => {
    expect(avatarOf(artist(HERBIE, "Herbie Hancock"))).toEqual({
      image: `https://i.scdn.co/image/${HERBIE}-160`,
      spotifyUrl: `https://open.spotify.com/artist/${HERBIE}`,
    });
  });

  it("is nothing without an image or a Spotify link", () => {
    expect(avatarOf(artist(HERBIE, "Herbie Hancock", false))).toBeNull();
    expect(
      avatarOf({
        ...artist(HERBIE, "x"),
        external_urls: { spotify: "javascript:alert(1)" },
      })
    ).toBeNull();
  });
});

describe("getAvatars", () => {
  it("resolves a known Spotify ID in one batched call and caches it", async () => {
    const prisma = fakePrisma();
    const d = deps();
    const first = await getAvatars(
      prisma as never,
      [{ mbid: "herbie", name: "Herbie Hancock", spotifyId: HERBIE }],
      "cached",
      d,
      NOW
    );
    expect(first.avatars.herbie?.spotifyUrl).toContain(HERBIE);
    await getAvatars(
      prisma as never,
      [{ mbid: "herbie", name: "Herbie Hancock" }],
      "cached",
      d,
      NOW + 1000
    );
    expect(d.byIds).toHaveBeenCalledTimes(1);
  });

  it("looks again after a week: Spotify allows temporary caching only", async () => {
    const prisma = fakePrisma();
    const d = deps();
    const herbie = {
      mbid: "herbie",
      name: "Herbie Hancock",
      spotifyId: HERBIE,
    };
    await getAvatars(prisma as never, [herbie], "cached", d, NOW);
    await getAvatars(
      prisma as never,
      [herbie],
      "cached",
      d,
      NOW + AVATAR_TTL_MS + 1
    );
    expect(d.byIds).toHaveBeenCalledTimes(2);
  });

  it("matches well-known names, and leaves ambiguous ones for the exact lookup", async () => {
    const prisma = fakePrisma();
    const people = [
      { mbid: "miles", name: "Miles Davis" },
      { mbid: "bill-piano", name: "Bill Evans" },
    ];
    const res = await getAvatars(prisma as never, people, "name", deps(), NOW);
    expect(res.avatars.miles?.image).toContain("0kbYTNQb4Pb1rPbbaF0pT4");
    expect(res.avatars["bill-piano"]).toBeNull();
    expect(res.unresolved.map((p) => p.mbid)).toEqual(["bill-piano"]);
    // Not cached as "none": the exact lookup can still find him.
    expect(prisma.rows.has("avatar:bill-piano")).toBe(false);

    const exact = await getAvatars(
      prisma as never,
      res.unresolved,
      "lookup",
      deps(),
      NOW
    );
    expect(exact.avatars["bill-piano"]?.spotifyUrl).toContain(BILL_PIANO);
  });

  it("finds the exact Spotify ID on Wikidata before trying names", async () => {
    const prisma = fakePrisma();
    const d = deps({
      wikidataIds: vi.fn(async () => new Map([["bill-piano", BILL_PIANO]])),
    });
    const res = await getAvatars(
      prisma as never,
      [{ mbid: "bill-piano", name: "Bill Evans" }],
      "name",
      d,
      NOW
    );
    expect(res.avatars["bill-piano"]?.spotifyUrl).toContain(BILL_PIANO);
    expect(d.search).not.toHaveBeenCalled();
  });

  it("falls back to names when Wikidata is down", async () => {
    const prisma = fakePrisma();
    const d = deps({
      wikidataIds: vi.fn(async () => {
        throw new Error("Wikidata unavailable");
      }),
    });
    const res = await getAvatars(
      prisma as never,
      [{ mbid: "miles", name: "Miles Davis" }],
      "name",
      d,
      NOW
    );
    expect(res.avatars.miles?.image).toContain("0kbYTNQb4Pb1rPbbaF0pT4");
  });

  it("caches 'no Spotify link' as settled after the exact lookup", async () => {
    const prisma = fakePrisma();
    const d = deps();
    const res = await getAvatars(
      prisma as never,
      [{ mbid: "session-player", name: "Paul Jackson" }],
      "lookup",
      d,
      NOW
    );
    expect(res.avatars["session-player"]).toBeNull();
    await getAvatars(
      prisma as never,
      [{ mbid: "session-player", name: "Paul Jackson" }],
      "lookup",
      d,
      NOW + 1000
    );
    expect(d.spotifyIdFor).toHaveBeenCalledTimes(1);
  });

  it("keeps initials and retries within the hour when Spotify is down", async () => {
    const prisma = fakePrisma();
    const down = deps({
      byIds: vi.fn(async () => Promise.reject(new Error("503"))),
    });
    const herbie = {
      mbid: "herbie",
      name: "Herbie Hancock",
      spotifyId: HERBIE,
    };
    expect(
      (await getAvatars(prisma as never, [herbie], "cached", down, NOW)).avatars
        .herbie
    ).toBeNull();
    const up = deps();
    await getAvatars(prisma as never, [herbie], "cached", up, NOW + 60_000);
    expect(up.byIds).not.toHaveBeenCalled();
    const later = await getAvatars(
      prisma as never,
      [herbie],
      "cached",
      up,
      NOW + AVATAR_RETRY_MS + 1
    );
    expect(later.avatars.herbie?.image).toContain(HERBIE);
  });

  it("cached mode makes no calls for people we know nothing about", async () => {
    const prisma = fakePrisma();
    const d = deps();
    const res = await getAvatars(
      prisma as never,
      [{ mbid: "x", name: "X" }],
      "cached",
      d,
      NOW
    );
    expect(res.avatars).toEqual({});
    expect(res.unresolved).toHaveLength(1);
    expect(d.search).not.toHaveBeenCalled();
    expect(d.spotifyIdFor).not.toHaveBeenCalled();
  });
});
