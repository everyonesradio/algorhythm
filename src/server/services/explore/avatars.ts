import type { Prisma, PrismaClient } from "@prisma/client";

import type { SpotifyArtist } from "@/server/services/catalog/spotify";

/**
 * Artist photos from Spotify, only when we're sure it's the right person.
 *
 * Spotify's terms allow temporary caching of artwork, not keeping it: we store
 * the image URL (never the image) and look again after a week. Images are
 * shown uncropped with Spotify's logo and a link back to the artist.
 */
export type Avatar = { image: string; spotifyUrl: string };

export const AVATAR_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// Spotify down or rate-limited: try again soon.
export const AVATAR_RETRY_MS = 60 * 60 * 1000;

const SPOTIFY_ARTIST = /open\.spotify\.com\/artist\/([A-Za-z0-9]{22})/;

/** The Spotify artist MusicBrainz links to: an exact match, no guessing. */
export const spotifyIdOf = (
  relations?: { url?: { resource: string } }[]
): string | null => {
  for (const r of relations ?? []) {
    const m = r.url?.resource.match(SPOTIFY_ARTIST);
    if (m) return m[1];
  }
  return null;
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/^the\s+/, "")
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "");

/**
 * A name match counts only when Spotify's top-ranked exact-name result is the
 * only exact-name result with photos. Empty duplicate profiles (there's a
 * photo-less second "Miles Davis") don't count against it; three Bill Evanses
 * with photos do, so: no photo.
 */
export const matchByName = (
  name: string,
  candidates: SpotifyArtist[]
): SpotifyArtist | null => {
  const exact = candidates.filter((c) => norm(c.name) === norm(name));
  const withPhotos = exact.filter((c) => c.images.length > 0);
  return withPhotos.length === 1 && exact[0] === withPhotos[0]
    ? withPhotos[0]
    : null;
};

/** The smallest image that's still sharp at our size, else the largest. */
export const avatarOf = (artist: SpotifyArtist | null): Avatar | null => {
  if (!artist?.images.length || !artist.external_urls.spotify) return null;
  const bySize = [...artist.images].sort(
    (a, b) => (a.width ?? 0) - (b.width ?? 0)
  );
  const image = bySize.find((i) => (i.width ?? 0) >= 160) ?? bySize.at(-1);
  const link = artist.external_urls.spotify;
  if (!image?.url.startsWith("https://")) return null;
  if (!link.startsWith("https://open.spotify.com/")) return null;
  return { image: image.url, spotifyUrl: link };
};

// ---- Cache ------------------------------------------------------------------

type Stored = { fetchedAt: string; transient: boolean; value: Avatar | null };

const keyOf = (mbid: string) => `avatar:${mbid}`;

const isFresh = (s: Stored | null, now: number): s is Stored =>
  !!s &&
  now - Date.parse(s.fetchedAt) <
    (s.transient ? AVATAR_RETRY_MS : AVATAR_TTL_MS);

const readAvatars = async (
  prisma: PrismaClient,
  mbids: string[],
  now: number
) => {
  const rows = await prisma.exploreCache.findMany({
    where: { key: { in: mbids.map(keyOf) } },
    select: { key: true, data: true },
  });
  const found = new Map<string, Avatar | null>();
  for (const r of rows) {
    const s = r.data as Stored | null;
    if (isFresh(s, now)) found.set(r.key.slice("avatar:".length), s.value);
  }
  return found;
};

const writeAvatar = async (
  prisma: PrismaClient,
  mbid: string,
  value: Avatar | null,
  transient: boolean,
  now: number
) => {
  const data = {
    fetchedAt: new Date(now).toISOString(),
    transient,
    value,
  } satisfies Stored as unknown as Prisma.InputJsonValue;
  await prisma.exploreCache.upsert({
    where: { key: keyOf(mbid) },
    create: { key: keyOf(mbid), data, fetchedAt: new Date(now) },
    update: { data, fetchedAt: new Date(now) },
  });
};

// ---- Resolve ----------------------------------------------------------------

export type AvatarDeps = {
  /** Spotify artists by ID, batched. */
  byIds: (ids: string[]) => Promise<SpotifyArtist[]>;
  /** Spotify artist search by name. */
  search: (name: string) => Promise<SpotifyArtist[]>;
  /** The artist's Spotify link on MusicBrainz (one call each, 1/s). */
  spotifyIdFor: (mbid: string) => Promise<string | null>;
  /** Spotify IDs from Wikidata, many artists in one call. */
  wikidataIds?: (mbids: string[]) => Promise<Map<string, string>>;
};

export type AvatarPerson = {
  mbid: string;
  name: string;
  spotifyId?: string | null;
};

/**
 * - `cached`: only what's already known (instant; for lists).
 * - `name`: Wikidata (exact, batched), then an exact-name match on Spotify.
 * - `lookup`: Wikidata, then the MusicBrainz link (exact; slow, background).
 * People with a known Spotify ID are always resolved by ID.
 */
export type AvatarMode = "cached" | "name" | "lookup";

export type AvatarResult = {
  avatars: Record<string, Avatar | null>;
  /** Not settled yet: worth an exact MusicBrainz lookup in the background. */
  unresolved: AvatarPerson[];
};

export const getAvatars = async (
  prisma: PrismaClient,
  people: AvatarPerson[],
  mode: AvatarMode,
  deps: AvatarDeps,
  now = Date.now()
): Promise<AvatarResult> => {
  const unique = [...new Map(people.map((p) => [p.mbid, p])).values()];
  const known = await readAvatars(
    prisma,
    unique.map((p) => p.mbid),
    now
  );
  const avatars: Record<string, Avatar | null> = Object.fromEntries(known);
  const missing = unique.filter((p) => !known.has(p.mbid));
  const unresolved: AvatarPerson[] = [];
  if (!missing.length) return { avatars, unresolved };

  // 1. A Spotify ID per person: given, or from their MusicBrainz link.
  const ids = new Map<string, string>();
  const failed = new Set<string>();
  for (const p of missing) {
    if (p.spotifyId) ids.set(p.mbid, p.spotifyId);
  }
  // Exact and batched: Wikidata knows most well-known artists' Spotify IDs.
  if (mode !== "cached" && deps.wikidataIds) {
    const ask = missing.filter((p) => !ids.has(p.mbid)).map((p) => p.mbid);
    if (ask.length) {
      const found = await deps
        .wikidataIds(ask)
        .catch(() => new Map<string, string>());
      for (const [mbid, id] of found) ids.set(mbid, id);
    }
  }
  if (mode === "lookup") {
    for (const p of missing) {
      if (ids.has(p.mbid)) continue;
      const id = await deps.spotifyIdFor(p.mbid).catch(() => {
        failed.add(p.mbid);
        return null;
      });
      if (id) ids.set(p.mbid, id);
    }
  }

  // 2. Or a unique exact-name match.
  const byName = new Map<string, SpotifyArtist | null>();
  if (mode === "name") {
    await Promise.all(
      missing
        .filter((p) => !ids.has(p.mbid))
        .map(async (p) => {
          const hit = await deps
            .search(p.name)
            .then((c) => matchByName(p.name, c))
            .catch(() => {
              failed.add(p.mbid);
              return null;
            });
          byName.set(p.mbid, hit);
        })
    );
  }

  // 3. One batched call for everyone with an ID.
  let artists = new Map<string, SpotifyArtist>();
  if (ids.size) {
    try {
      artists = new Map(
        (await deps.byIds([...ids.values()])).map((a) => [a.id, a])
      );
    } catch {
      for (const mbid of ids.keys()) failed.add(mbid);
    }
  }

  for (const p of missing) {
    const id = ids.get(p.mbid);
    if (failed.has(p.mbid)) {
      // Spotify or MusicBrainz hiccup: initials for now, retry within the hour.
      avatars[p.mbid] = null;
      await writeAvatar(prisma, p.mbid, null, true, now);
    } else if (id) {
      avatars[p.mbid] = avatarOf(artists.get(id) ?? null);
      await writeAvatar(prisma, p.mbid, avatars[p.mbid], false, now);
    } else if (byName.get(p.mbid)) {
      avatars[p.mbid] = avatarOf(byName.get(p.mbid) ?? null);
      await writeAvatar(prisma, p.mbid, avatars[p.mbid], false, now);
    } else if (mode === "lookup") {
      // No Spotify link on MusicBrainz: settled, initials.
      avatars[p.mbid] = null;
      await writeAvatar(prisma, p.mbid, null, false, now);
    } else {
      // Not looked up, or no unique name match: the exact link may still
      // turn one up, so nothing is cached as "none" yet.
      if (mode === "name") avatars[p.mbid] = null;
      unresolved.push(p);
    }
  }
  return { avatars, unresolved };
};
