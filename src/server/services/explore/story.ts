import { type HTMLElement, parse } from "node-html-parser";

// Sourced, never generated. Wikipedia text is CC BY-SA and shown attributed,
// capped, as plain text. Publications are headline + link only: we never copy
// their writing. Song Exploder is a link out.

export type StoryBlock =
  | { kind: "p"; text: string }
  | { kind: "quote"; text: string; cite: string | null };

export type StorySection = { heading: string; blocks: StoryBlock[] };

export type Reading = { publication: string; title: string; url: string };

export type WikipediaStory = {
  title: string;
  url: string;
  sections: StorySection[];
};

export type SongExploderEpisode = {
  episode: number | null;
  artist: string;
  song: string | null;
  url: string;
  onRecord: boolean;
};

export type ExploreStory = {
  wikipedia: WikipediaStory | null;
  reading: Reading[];
  songExploder: SongExploderEpisode | null;
};

// How it was made, not how it charted.
const STORY_HEADING =
  /background|recording|production|conception|composition|writing|development|music|lyrics|theme|concept|artwork|cover|packaging|title|inspiration|sound|style/i;
const NOT_STORY =
  /reception|track|personnel|chart|certification|release|reference|external|note|legacy|accolade|tour|promotion|sales|see also|citation|bibliography|source|further/i;

const MAX_SECTIONS = 3;
const MAX_BLOCKS = 7;
const MAX_CHARS = 2600;
const MAX_SECTION_BLOCKS = 3;
const MAX_SECTION_CHARS = 1300;
const MAX_BLOCK_CHARS = 700;
const MIN_BLOCK_CHARS = 120;
export const MAX_READING = 6;

const clean = (s: string) =>
  s
    .replace(/\[\s*(\d+|[a-z]|note \d+|citation needed)\s*\]/gi, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .trim();

const clip = (s: string, max: number) => {
  if (s.length <= max) return s;
  const cut = s.slice(0, max);
  const end = cut.lastIndexOf(". ");
  return (end > max * 0.5 ? cut.slice(0, end + 1) : `${cut.trimEnd()}…`).trim();
};

const textOf = (el: HTMLElement) => {
  // Footnote markers, hidden bits and inline styles aren't prose.
  for (const junk of el.querySelectorAll(
    "sup, style, script, .mw-ref, .reference, .noprint, .mw-empty-elt, .error, link"
  ))
    junk.remove();
  return clean(el.textContent);
};

const blocksOf = (section: HTMLElement): StoryBlock[] => {
  const out: StoryBlock[] = [];
  const walk = (el: HTMLElement) => {
    for (const child of el.childNodes) {
      if (!("tagName" in child) || !child.tagName) continue;
      const node = child as HTMLElement;
      const tag = node.tagName.toLowerCase();
      if (tag === "p") {
        const text = textOf(node);
        const last = out.at(-1);
        // A quote's attribution often sits in the next paragraph: "— Who".
        if (/^[—–]/.test(text) && last?.kind === "quote" && !last.cite) {
          last.cite = text.replace(/^[—–]\s*/, "");
        } else if (text.length > 40) out.push({ kind: "p", text });
      } else if (tag === "blockquote") {
        const citeEl = node.querySelector(".templatequotecite, cite");
        const cite = citeEl ? textOf(citeEl).replace(/^[—–-]\s*/, "") : null;
        citeEl?.remove();
        const text = textOf(node);
        if (text) out.push({ kind: "quote", text, cite: cite || null });
      } else if (tag === "section" || tag === "div") {
        walk(node);
      }
    }
  };
  walk(section);
  return out;
};

const topSections = (root: HTMLElement) =>
  root.querySelectorAll("section").flatMap((s) => {
    const h = s.childNodes.find(
      (c) => "tagName" in c && (c as HTMLElement).tagName === "H2"
    ) as HTMLElement | undefined;
    return h ? [{ heading: clean(h.textContent), el: s }] : [];
  });

export const storyFromWikipediaHtml = (
  html: string,
  title: string
): WikipediaStory | null => {
  const root = parse(html);
  const url = `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
  const sections: StorySection[] = [];
  let chars = 0;
  let blocks = 0;

  const add = (heading: string, found: StoryBlock[]) => {
    const kept: StoryBlock[] = [];
    let sectionChars = 0;
    for (const b of found) {
      if (blocks >= MAX_BLOCKS || kept.length >= MAX_SECTION_BLOCKS) break;
      const room = Math.min(
        MAX_BLOCK_CHARS,
        MAX_CHARS - chars,
        MAX_SECTION_CHARS - sectionChars
      );
      // Too little room left: stop rather than show a stub.
      if (room < Math.min(MIN_BLOCK_CHARS, b.text.length)) break;
      const text = clip(b.text, room);
      kept.push({ ...b, text });
      chars += text.length;
      sectionChars += text.length;
      blocks++;
    }
    if (kept.length) sections.push({ heading, blocks: kept });
  };

  for (const { heading, el } of topSections(root)) {
    if (sections.length >= MAX_SECTIONS) break;
    if (!STORY_HEADING.test(heading) || NOT_STORY.test(heading)) continue;
    add(heading, blocksOf(el));
  }

  // No making-of sections: fall back to the article's opening.
  if (!sections.length) {
    const lead = root.querySelector('section[data-mw-section-id="0"]');
    if (lead)
      add(
        "About",
        blocksOf(lead).filter((b) => b.kind === "p")
      );
  }
  return sections.length ? { title, url, sections } : null;
};

const PUBLICATIONS: Record<string, string> = {
  "pitchfork.com": "Pitchfork",
  "npr.org": "NPR",
  "nytimes.com": "The New York Times",
  "theguardian.com": "The Guardian",
  "guardian.co.uk": "The Guardian",
  "rollingstone.com": "Rolling Stone",
  "allmusic.com": "AllMusic",
  "bbc.co.uk": "BBC",
  "bbc.com": "BBC",
  "newyorker.com": "The New Yorker",
  "jazzwise.com": "Jazzwise",
  "jazztimes.com": "JazzTimes",
  "downbeat.com": "DownBeat",
  "stereogum.com": "Stereogum",
  "thequietus.com": "The Quietus",
  "factmag.com": "FACT",
  "ra.co": "Resident Advisor",
  "residentadvisor.net": "Resident Advisor",
  "nme.com": "NME",
  "spin.com": "Spin",
  "vulture.com": "Vulture",
  "vice.com": "Vice",
  "complex.com": "Complex",
  "xxlmag.com": "XXL",
  "billboard.com": "Billboard",
  "consequence.net": "Consequence",
  "avclub.com": "The A.V. Club",
  "latimes.com": "Los Angeles Times",
  "washingtonpost.com": "The Washington Post",
  "theatlantic.com": "The Atlantic",
  "independent.co.uk": "The Independent",
  "telegraph.co.uk": "The Telegraph",
  "mojo4music.com": "Mojo",
  "uncut.co.uk": "Uncut",
  "loudersound.com": "Louder",
  "popmatters.com": "PopMatters",
  "slantmagazine.com": "Slant",
  "musicomh.com": "musicOMH",
  "thewire.co.uk": "The Wire",
  "okayplayer.com": "Okayplayer",
  "hiphopdx.com": "HipHopDX",
  "songexploder.net": "Song Exploder",
  "redbullmusicacademy.com": "Red Bull Music Academy",
  "daily.redbullmusicacademy.com": "Red Bull Music Academy",
  "djbooth.net": "DJBooth",
  "pastemagazine.com": "Paste",
  "theringer.com": "The Ringer",
  "passionweiss.com": "Passion of the Weiss",
  "albumism.com": "Albumism",
  "wbur.org": "WBUR",
  "kcrw.com": "KCRW",
  "bandcamp.com": "Bandcamp Daily",
};

// Databases, stores, charts and archives aren't something to read.
const NOT_READING =
  /(^|\.)(wikipedia|wikimedia|wikidata|archive|archive-it|google|amazon|apple|itunes|spotify|youtube|discogs|musicbrainz|worldcat|doi|isbn|jstor|officialcharts|ultratop|hitparade|dutchcharts|swedishcharts|norwegiancharts|austriancharts|italiancharts|spanishcharts|lescharts|offiziellecharts|oricon|riaa|bpi|musiccanada|aria|ifpi|tower|cduniverse|45cat|45worlds|rateyourmusic|genius|setlist|imdb|ghostarchive|webcitation)\./i;

const hostOf = (url: string) => {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return u.hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
};

const publicationFor = (host: string, work: string | null) => {
  const known = Object.entries(PUBLICATIONS).find(
    ([h]) => host === h || host.endsWith(`.${h}`)
  )?.[1];
  return known ?? (work && work.length <= 60 ? work : host);
};

const isReadable = (url: string) => {
  const host = hostOf(url);
  return (
    !!host &&
    !NOT_READING.test(`${host}.`) &&
    !/chart-history|\/charts?\//i.test(url)
  );
};

/** The publications an article cites, first-cited first, one per outlet. */
export const readingFromWikipediaHtml = (html: string): Reading[] => {
  const root = parse(html);
  const out: Reading[] = [];
  const seen = new Set<string>();
  // Citations first, then the article's own "External links" and
  // "Further reading" lists.
  const items = [
    ...root.querySelectorAll("ol.references > li"),
    ...topSections(root)
      .filter((s) => /external links|further reading/i.test(s.heading))
      .flatMap((s) => s.el.querySelectorAll("li")),
  ];
  for (const li of items) {
    const cite = li.querySelector("cite") ?? li;
    const link = cite
      .querySelectorAll("a")
      .find((a) => isReadable(a.getAttribute("href") ?? ""));
    const url = link?.getAttribute("href");
    const host = url ? hostOf(url) : null;
    if (!link || !url || !host) continue;
    const title = clean(link.textContent).replace(/^["“]|["”]$/g, "");
    if (!title || title.length < 4 || /^https?:/i.test(title)) continue;
    const work = cite.querySelector("i");
    const publication = publicationFor(
      host,
      work ? clean(work.textContent) : null
    );
    if (seen.has(publication.toLowerCase())) continue;
    seen.add(publication.toLowerCase());
    out.push({ publication, title: clip(title, 140), url });
    if (out.length >= MAX_READING) break;
  }
  return out;
};

/** MusicBrainz review links: we only know the outlet, not the headline. */
export const readingFromReviewUrls = (urls: string[]): Reading[] =>
  urls.flatMap((url) => {
    const host = isReadable(url) ? hostOf(url) : null;
    if (!host) return [];
    const publication = publicationFor(host, null);
    return [{ publication, title: `${publication} review`, url }];
  });

export const mergeReading = (...lists: Reading[][]) => {
  const seen = new Set<string>();
  return lists
    .flat()
    .filter((r) => {
      const key = r.publication.toLowerCase();
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, MAX_READING);
};

const norm = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/^the\s+/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const decode = (s: string) => clean(parse(`<p>${s}</p>`).textContent);

type WpPost = {
  title?: { rendered?: string };
  link?: string;
  excerpt?: { rendered?: string };
};

/** The artist's Song Exploder episode, matched on the exact artist name. */
export const songExploderFor = (
  posts: WpPost[],
  artist: string,
  tracks: string[]
): SongExploderEpisode | null => {
  const want = norm(artist);
  const trackSet = new Set(tracks.map(norm));
  const matches = posts.flatMap((p) => {
    const title = decode(p.title?.rendered ?? "");
    const m = /^(?:Episode\s+(\d+)\s*:\s*)?(.+)$/i.exec(title);
    const url = p.link ?? "";
    if (!m || !url.startsWith("https://songexploder.net/")) return [];
    if (norm(m[2]) !== want) return [];
    const excerpt = decode(p.excerpt?.rendered ?? "");
    const song = /“([^”]{1,80})”|"([^"]{1,80})"/.exec(excerpt);
    const songTitle = song ? song[1] || song[2] || null : null;
    return [
      {
        episode: m[1] ? Number(m[1]) : null,
        artist: m[2],
        song: songTitle,
        url,
        onRecord: !!songTitle && trackSet.has(norm(songTitle)),
      },
    ];
  });
  return (
    matches.find((m) => m.onRecord) ?? (matches.length ? matches[0] : null)
  );
};
