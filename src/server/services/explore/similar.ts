// Similar artists from ListenBrainz listening data: who people play together.
// Free, keyed on MusicBrainz ids, and nobody pays to appear.

export type SimilarArtist = { mbid: string; name: string };

const UA =
  process.env.MUSICBRAINZ_USER_AGENT ??
  "algoRhythm/0.1 ( https://github.com/everyonesradio/algorhythm )";

const ALGORITHM =
  "session_based_days_7500_session_300_contribution_5_threshold_10_limit_100_filter_True_skip_30";
const MBID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const SIMILAR_LIMIT = 12;

type Row = { artist_mbid?: string; name?: string; score?: number };

export const similarFromRows = (
  rows: unknown,
  self: string
): SimilarArtist[] => {
  // The labs API has answered both a flat list and [{ data: [...] }].
  const list: Row[] = Array.isArray(rows)
    ? rows.flatMap((r: Row & { data?: Row[] }) => r.data ?? [r])
    : [];
  const seen = new Set<string>([self]);
  return [...list]
    .sort((a, b) => (b.score ?? 0) - (a.score ?? 0))
    .flatMap(({ artist_mbid: raw, name }) => {
      if (!raw || !MBID.test(raw) || !name) return [];
      const mbid = raw.toLowerCase();
      if (seen.has(mbid)) return [];
      seen.add(mbid);
      return [{ mbid, name: name.slice(0, 120) }];
    })
    .slice(0, SIMILAR_LIMIT);
};

export const listenBrainzSimilar = async (
  artistMbid: string
): Promise<{ artists: SimilarArtist[]; transient: boolean }> => {
  if (!MBID.test(artistMbid)) return { artists: [], transient: false };
  try {
    const res = await fetch(
      `https://labs.api.listenbrainz.org/similar-artists/json?artist_mbids=${artistMbid}&algorithm=${ALGORITHM}`,
      {
        headers: { "User-Agent": UA, Accept: "application/json" },
        // Labs API: often slow, and it loads in its own section.
        signal: AbortSignal.timeout(15_000),
      }
    );
    if (!res.ok) {
      return {
        artists: [],
        transient: res.status === 429 || res.status >= 500,
      };
    }
    return {
      artists: similarFromRows(await res.json(), artistMbid),
      transient: false,
    };
  } catch {
    return { artists: [], transient: true };
  }
};
