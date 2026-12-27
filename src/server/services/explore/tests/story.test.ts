import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import {
  type ExploreDeps,
  getExploreStory,
  type StoryDeps,
} from "@/server/services/explore/explore";
import {
  mergeReading,
  readingFromReviewUrls,
  readingFromWikipediaHtml,
  songExploderFor,
  storyFromWikipediaHtml,
} from "@/server/services/explore/story";
import { PARTIAL_TTL_MS } from "@/server/services/library/album-details";

const NOW = Date.parse("2026-12-27T12:00:00Z");

// The real Head Hunters article (Parsoid HTML), trimmed of tables and styles.
const html = readFileSync(
  join(__dirname, "fixtures/head-hunters-wikipedia.html"),
  "utf8"
);

describe("storyFromWikipediaHtml", () => {
  const story = storyFromWikipediaHtml(html, "Head Hunters")!;

  it("keeps how it was made, not how it charted", () => {
    expect(story.url).toBe("https://en.wikipedia.org/wiki/Head_Hunters");
    expect(story.sections.map((s) => s.heading)).toEqual([
      "Background and recording",
      "Album cover",
    ]);
  });

  it("keeps the quote with its attribution and drops footnote markers", () => {
    const [first] = story.sections;
    const quote = first.blocks.find((b) => b.kind === "quote");
    expect(quote).toMatchObject({
      kind: "quote",
      cite: "Hancock's sleeve notes: 1997 CD reissue",
    });
    expect(quote!.text).toMatch(/^I began to feel/);
    const all = story.sections.flatMap((s) => s.blocks.map((b) => b.text));
    expect(all.join(" ")).not.toMatch(/\[\d+\]/);
    expect(all.some((t) => t.startsWith("—"))).toBe(false);
  });

  it("stays short: capped per section and overall, never a stub", () => {
    const all = story.sections.flatMap((s) => s.blocks);
    expect(all.length).toBeLessThanOrEqual(4);
    expect(story.sections.every((s) => s.blocks.length <= 2)).toBe(true);
    expect(all.reduce((n, b) => n + b.text.length, 0)).toBeLessThanOrEqual(
      1500
    );
    expect(all.every((b) => b.text.length >= 40)).toBe(true);
    expect(story.sections[1].blocks[0].text).toMatch(/Victor Moscoso/);
  });

  it("falls back to the opening when there's no making-of section", () => {
    const lead = `<section data-mw-section-id="0"><p>${"An album by someone, released in 1999 on a small label. ".repeat(2)}</p></section>
      <section><h2>Track listing</h2><p>${"Side one has four songs on it and they are all long. ".repeat(2)}</p></section>`;
    const s = storyFromWikipediaHtml(lead, "Some Album")!;
    expect(s.sections).toHaveLength(1);
    expect(s.sections[0].heading).toBe("About");
  });

  it("returns nothing for an article with no prose", () => {
    expect(
      storyFromWikipediaHtml("<section><h2>Charts</h2></section>", "X")
    ).toBeNull();
  });
});

describe("readingFromWikipediaHtml", () => {
  it("lists the publications cited, one per outlet, no databases or charts", () => {
    const reading = readingFromWikipediaHtml(html);
    expect(reading.map((r) => r.publication)).toEqual([
      "Pitchfork",
      "AllMusic",
      "NPR",
      "Jazzwise",
      "Rolling Stone",
      "The New York Times",
    ]);
    expect(reading[0]).toEqual({
      publication: "Pitchfork",
      title: "Herbie Hancock: Head Hunters Album Review",
      url: "https://pitchfork.com/reviews/albums/herbie-hancock-head-hunters/",
    });
    expect(
      reading.some((r) => /discogs|billboard|google|musicbrainz/.test(r.url))
    ).toBe(false);
  });

  it("ignores links that aren't http(s)", () => {
    const evil = `<ol class="references"><li><cite><a href="javascript:alert(1)">"A great review"</a> <i>Evil</i></cite></li>
      <li><cite><a href="data:text/html,hi">"Another review"</a></cite></li></ol>`;
    expect(readingFromWikipediaHtml(evil)).toEqual([]);
  });

  it("names unknown outlets from the citation, else the host", () => {
    const refs = `<ol class="references">
      <li><cite><a href="https://smallzine.example/review">"Deep dive"</a>. <i>Small Zine</i>.</cite></li>
      <li><cite><a href="https://blog.example.org/post">"Notes on it"</a>.</cite></li></ol>`;
    expect(readingFromWikipediaHtml(refs).map((r) => r.publication)).toEqual([
      "Small Zine",
      "blog.example.org",
    ]);
  });
});

describe("reading from MusicBrainz reviews", () => {
  it("names the outlet and drops duplicates of what Wikipedia cited", () => {
    const reviews = readingFromReviewUrls([
      "https://pitchfork.com/reviews/albums/other/",
      "https://www.theguardian.com/music/review",
      "https://www.discogs.com/master/1",
    ]);
    expect(reviews.map((r) => r.publication)).toEqual([
      "Pitchfork",
      "The Guardian",
    ]);
    const merged = mergeReading(readingFromWikipediaHtml(html), reviews);
    expect(merged.filter((r) => r.publication === "Pitchfork")).toHaveLength(1);
    expect(merged.length).toBeLessThanOrEqual(6);
  });
});

describe("songExploderFor", () => {
  const posts = [
    {
      title: { rendered: "Episode 186: Mobb Deep" },
      link: "https://songexploder.net/mobb-deep",
      excerpt: {
        rendered:
          "<p>&#8220;Shook Ones, Pt. II&#8221; LISTEN: APPLE PODCASTS &#8230;</p>",
      },
    },
    {
      title: { rendered: "Episode 300: Mobb Deep Tribute Band" },
      link: "https://songexploder.net/tribute",
      excerpt: { rendered: "<p>&#8220;Cover&#8221;</p>" },
    },
  ];

  it("matches the exact artist and says when the song is on this record", () => {
    expect(
      songExploderFor(posts, "Mobb Deep", [
        "Survival of the Fittest",
        "Shook Ones, Pt. II",
      ])
    ).toEqual({
      episode: 186,
      artist: "Mobb Deep",
      song: "Shook Ones, Pt. II",
      url: "https://songexploder.net/mobb-deep",
      onRecord: true,
    });
    expect(
      songExploderFor(posts, "Mobb Deep", ["Hell on Earth"])?.onRecord
    ).toBe(false);
  });

  it("never matches a different artist or a link off the site", () => {
    expect(songExploderFor(posts, "Mobb", [])).toBeNull();
    expect(
      songExploderFor(
        [{ ...posts[0], link: "https://evil.example/mobb-deep" }],
        "Mobb Deep",
        []
      )
    ).toBeNull();
  });
});

describe("getExploreStory", () => {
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

  const deps = (
    over: Partial<ExploreDeps & StoryDeps> = {}
  ): ExploreDeps & StoryDeps => ({
    releaseGroup: vi.fn(async () => ({
      id: "rg",
      title: "Head Hunters",
      "artist-credit": [
        { name: "Herbie Hancock", artist: { id: "h", name: "Herbie Hancock" } },
      ],
      relations: [
        {
          type: "wikidata",
          url: { resource: "https://www.wikidata.org/wiki/Q1" },
        },
        {
          type: "review",
          url: { resource: "https://www.theguardian.com/music/review" },
        },
      ],
    })),
    releases: vi.fn(async () => [
      {
        id: "lp",
        title: "Head Hunters",
        media: [{ tracks: [{ number: "A1", title: "Chameleon" }] }],
      },
    ]),
    releaseCredits: vi.fn(async () => ({ id: "lp", title: "Head Hunters" })),
    artist: vi.fn(),
    discography: vi.fn(),
    releaseGroupLinks: vi.fn(async () => ({
      wikidata: "Q1",
      reviews: ["https://www.theguardian.com/music/review"],
    })),
    enwikiTitle: vi.fn(async () => ({
      title: "Head Hunters",
      transient: false,
    })),
    wikipediaHtml: vi.fn(async () => ({ text: html, transient: false })),
    songExploderSearch: vi.fn(async () => ({ data: [], transient: false })),
    ...over,
  });

  it("puts the story, the reading and Song Exploder together once", async () => {
    const { prisma } = fakePrisma();
    const d = deps();
    const out = await getExploreStory(prisma, "rg", d, NOW);
    expect(out.wikipedia?.sections[0].heading).toBe("Background and recording");
    expect(out.reading.map((r) => r.publication)).toContain("The Guardian");
    expect(out.songExploder).toBeNull();
    expect(d.songExploderSearch).toHaveBeenCalledWith("Herbie Hancock");
    // The record's own MusicBrainz call carried the links.
    expect(d.releaseGroupLinks).not.toHaveBeenCalled();

    await getExploreStory(prisma, "rg", d, NOW + 1000);
    expect(d.wikipediaHtml).toHaveBeenCalledTimes(1);
  });

  it("retries within a day when Wikipedia rate-limits us", async () => {
    const { prisma } = fakePrisma();
    const d = deps({
      wikipediaHtml: vi.fn(async () => ({ text: null, transient: true })),
    });
    const out = await getExploreStory(prisma, "rg", d, NOW);
    expect(out.wikipedia).toBeNull();
    await getExploreStory(prisma, "rg", d, NOW + PARTIAL_TTL_MS + 1);
    expect(d.wikipediaHtml).toHaveBeenCalledTimes(2);
  });

  it("skips Wikipedia when MusicBrainz has no Wikidata link", async () => {
    const d = deps({
      releaseGroup: vi.fn(async () => ({ id: "rg", title: "Head Hunters" })),
    });
    const out = await getExploreStory(fakePrisma().prisma, "rg", d, NOW);
    expect(d.enwikiTitle).not.toHaveBeenCalled();
    expect(out).toEqual({ wikipedia: null, reading: [], songExploder: null });
  });
});
