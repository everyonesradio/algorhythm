const UA =
  process.env.MUSICBRAINZ_USER_AGENT ??
  "algoRhythm/0.1 ( https://github.com/everyonesradio/algorhythm )";

const fetchJson = async <T>(
  url: string
): Promise<{ data: T | null; transient: boolean }> => {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(url, {
        headers: { "User-Agent": UA, Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      });
      if (res.ok) return { data: (await res.json()) as T, transient: false };
      if (res.status !== 429 && res.status < 500)
        return { data: null, transient: false };
    } catch {
      // network error or timeout: retry once
    }
    if (attempt === 0) await new Promise((r) => setTimeout(r, 1500));
  }
  return { data: null, transient: true };
};

const getJson = async <T>(url: string) => (await fetchJson<T>(url)).data;

const fetchText = async (
  url: string
): Promise<{ text: string | null; transient: boolean }> => {
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, "Api-User-Agent": UA, Accept: "text/html" },
      signal: AbortSignal.timeout(10000),
    });
    if (res.ok) return { text: await res.text(), transient: false };
    return { text: null, transient: res.status === 429 || res.status >= 500 };
  } catch {
    return { text: null, transient: true };
  }
};

/** The English Wikipedia article for a Wikidata item, if there is one. */
export const enwikiTitle = async (
  qid: string
): Promise<{ title: string | null; transient: boolean }> => {
  if (!/^Q\d+$/.test(qid)) return { title: null, transient: false };
  const { data, transient } = await fetchJson<{
    entities: Record<string, Entity>;
  }>(
    `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${qid}&props=sitelinks&sitefilter=enwiki&format=json`
  );
  const entity = data && Object.values(data.entities)[0];
  return { title: entity?.sitelinks?.enwiki?.title ?? null, transient };
};

/** Parsoid HTML for an article: MediaWiki's REST API, then RESTBase. */
export const wikipediaHtml = async (title: string) => {
  const path = encodeURIComponent(title.replace(/ /g, "_"));
  const core = await fetchText(
    `https://en.wikipedia.org/w/rest.php/v1/page/${path}/html`
  );
  if (core.text) return core;
  const legacy = await fetchText(
    `https://en.wikipedia.org/api/rest_v1/page/html/${path}`
  );
  return legacy.text
    ? legacy
    : { text: null, transient: core.transient || legacy.transient };
};

/** Song Exploder's WordPress search, for an artist name. */
export const songExploderSearch = async (artist: string) => {
  const q = encodeURIComponent(artist.slice(0, 100));
  return fetchJson<
    {
      title?: { rendered?: string };
      link?: string;
      excerpt?: { rendered?: string };
    }[]
  >(
    `https://songexploder.net/wp-json/wp/v2/posts?search=${q}&per_page=20&_fields=title,link,excerpt`
  );
};

type Snak = { datavalue?: { value: unknown } };
type Claim = { mainsnak: Snak; qualifiers?: Record<string, Snak[]> };
type Entity = {
  sitelinks?: { enwiki?: { title: string } };
  claims?: Record<string, Claim[]>;
  labels?: { en?: { value: string } };
};

const SITES: { prop: string; name: string; url: (id: string) => string }[] = [
  {
    prop: "P1729",
    name: "AllMusic",
    url: (id) => `https://www.allmusic.com/album/${id}`,
  },
  {
    prop: "P1712",
    name: "Metacritic",
    url: (id) => `https://www.metacritic.com/${id}`,
  },
  {
    prop: "P8392",
    name: "Rate Your Music",
    url: (id) => `https://rateyourmusic.com/release/${id}`,
  },
  {
    prop: "P6217",
    name: "Genius",
    url: (id) => `https://genius.com/albums/${id}`,
  },
  {
    prop: "P1954",
    name: "Discogs",
    url: (id) => `https://www.discogs.com/master/${id}`,
  },
];

export type SiteLink = { name: string; url: string };
export type ReviewScore = { source: string; score: string };

const stringValue = (s?: Snak) =>
  typeof s?.datavalue?.value === "string" ? s.datavalue.value : null;

const summary = async (title: string) => {
  const { data: page, transient } = await fetchJson<{
    type?: string;
    extract?: string;
    content_urls?: { desktop?: { page?: string } };
  }>(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, "_"))}`
  );
  if (!page?.extract || page.type === "disambiguation") {
    return { page: null, transient };
  }
  return {
    page: {
      extract: page.extract,
      url:
        page.content_urls?.desktop?.page ??
        `https://en.wikipedia.org/wiki/${encodeURIComponent(title)}`,
    },
    transient: false,
  };
};

export const wikidataInfo = async (qid: string) => {
  if (!/^Q\d+$/.test(qid)) return null;
  const data = await getJson<{ entities: Record<string, Entity> }>(
    `https://www.wikidata.org/wiki/Special:EntityData/${qid}.json`
  );
  const entity = data && Object.values(data.entities)[0];
  if (!entity) return null;
  const claims = entity.claims ?? {};

  const links: SiteLink[] = SITES.flatMap(({ prop, name, url }) => {
    const id = stringValue(claims[prop]?.[0]?.mainsnak);
    return id ? [{ name, url: url(id) }] : [];
  });

  // Only scores with a scale ("4/5"): a bare "3.5" is ambiguous.
  const raw = (claims.P444 ?? []).flatMap((c) => {
    const score = stringValue(c.mainsnak);
    const by = c.qualifiers?.P447?.[0]?.datavalue?.value as
      { id?: string } | undefined;
    return score && by?.id && /\/\s*\d/.test(score)
      ? [{ score: score.replace(/\s+/g, ""), by: by.id }]
      : [];
  });
  let scores: ReviewScore[] = [];
  if (raw.length) {
    const ids = [...new Set(raw.map((r) => r.by))].slice(0, 20).join("|");
    const labels = await getJson<{ entities: Record<string, Entity> }>(
      `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${ids}&props=labels&languages=en&format=json`
    );
    scores = raw.flatMap((r) => {
      const source = labels?.entities[r.by]?.labels?.en?.value;
      return source ? [{ source, score: r.score }] : [];
    });
  }

  const title = entity.sitelinks?.enwiki?.title;
  const wiki = title ? await summary(title) : { page: null, transient: false };
  return {
    wikipedia: wiki.page,
    transient: wiki.transient,
    links,
    scores,
  };
};

const MBID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const SPOTIFY_ARTIST_ID = /^[A-Za-z0-9]{22}$/;

/**
 * Spotify artist IDs for MusicBrainz artists, from Wikidata (P434 → P1902):
 * an exact match for most known artists, many at once, without MusicBrainz's
 * 1 request a second. Only validated MBIDs go into the query.
 */
export const spotifyIdsFromWikidata = async (
  mbids: string[]
): Promise<Map<string, string>> => {
  const ids = [...new Set(mbids.map((m) => m.toLowerCase()))]
    .filter((m) => MBID.test(m))
    .slice(0, 50);
  if (!ids.length) return new Map();
  const query = `SELECT ?mb ?sp WHERE { VALUES ?mb { ${ids
    .map((m) => `"${m}"`)
    .join(" ")} } ?item wdt:P434 ?mb ; wdt:P1902 ?sp . }`;
  const { data, transient } = await fetchJson<{
    results: { bindings: { mb: { value: string }; sp: { value: string } }[] };
  }>(
    `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`
  );
  if (!data) {
    if (transient) throw new Error("Wikidata unavailable");
    return new Map();
  }
  const out = new Map<string, string>();
  for (const b of data.results.bindings) {
    // Some items list several: keep the first valid one.
    if (!out.has(b.mb.value) && SPOTIFY_ARTIST_ID.test(b.sp.value)) {
      out.set(b.mb.value, b.sp.value);
    }
  }
  return out;
};
