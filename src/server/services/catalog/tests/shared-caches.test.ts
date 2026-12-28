import { describe, expect, it, vi } from "vitest";

import { cachedDiscography, DISCOGRAPHY_CACHE_MS } from "../discography-cache";
import type { MbTrackRelease } from "../musicbrainz";
import { cachedReleasesWithTracks, trimReleases } from "../release-cache";

const NOW = Date.parse("2026-12-28T00:00:00Z");

const fakePrisma = () => {
  const rows = new Map<string, unknown>();
  return {
    rows,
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
  };
};

describe("cachedDiscography", () => {
  const groups = Array.from({ length: 100 }, (_, i) => ({
    id: `rg${i}`,
    title: `Album ${i}`,
  }));

  it("fetches once and serves every caller its own slice", async () => {
    const prisma = fakePrisma();
    const fetch = vi.fn(async () => groups);
    expect(
      await cachedDiscography(prisma as never, "a", 60, NOW, fetch)
    ).toHaveLength(60);
    expect(
      await cachedDiscography(prisma as never, "a", 100, NOW + 1, fetch)
    ).toHaveLength(100);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith("a", 100);
  });

  it("refreshes after a day", async () => {
    const prisma = fakePrisma();
    const fetch = vi.fn(async () => groups);
    await cachedDiscography(prisma as never, "a", 60, NOW, fetch);
    await cachedDiscography(
      prisma as never,
      "a",
      60,
      NOW + DISCOGRAPHY_CACHE_MS + 1,
      fetch
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe("cachedReleasesWithTracks", () => {
  const release = {
    id: "r1",
    title: "Head Hunters",
    date: "1973-10-26",
    status: "Official",
    media: [
      {
        format: '12" Vinyl',
        position: 1,
        tracks: [
          { number: "A1", title: "Chameleon", length: 941000, extra: "x" },
        ],
        junk: { big: true },
      },
    ],
    "label-info": [{ huge: "payload" }],
  } as unknown as MbTrackRelease;

  it("keeps only what Explore and album details read", () => {
    expect(trimReleases([release])).toEqual([
      {
        id: "r1",
        title: "Head Hunters",
        date: "1973-10-26",
        status: "Official",
        media: [
          {
            format: '12" Vinyl',
            position: 1,
            tracks: [{ number: "A1", title: "Chameleon", length: 941000 }],
          },
        ],
      },
    ]);
  });

  it("asks MusicBrainz once for both readers", async () => {
    const prisma = fakePrisma();
    const fetch = vi.fn(async () => [release]);
    await cachedReleasesWithTracks(prisma as never, "rg", NOW, fetch);
    const again = await cachedReleasesWithTracks(
      prisma as never,
      "rg",
      NOW + 1000,
      fetch
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(again[0].media?.[0].tracks?.[0].title).toBe("Chameleon");
  });
});
