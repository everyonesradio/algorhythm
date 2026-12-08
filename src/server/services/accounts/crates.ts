// ** Third-Party Imports
import { Prisma, type PrismaClient } from "@prisma/client";

// ** Custom Components, Hooks, Utils, etc.
import { hashDeviceKey } from "@/server/services/library/library";

import { handleProblem, HANDLE_RULES, normalizeHandle } from "./handle";

export class CrateError extends Error {
  constructor(
    readonly code: "invalid-handle" | "handle-taken" | "not-found" | "self",
    message: string
  ) {
    super(message);
  }
}

/** Entries with no owner yet; older rows have no `userId` field at all. */
const unowned: Prisma.LibraryEntryWhereInput = {
  OR: [{ userId: null }, { userId: { isSet: false } }],
};

/**
 * Moves this device's anonymous finds onto the account. A record already in
 * the crate (found on another phone) stays anonymous, so each record shows
 * once per crate. Public library counts don't change: the finds stay.
 */
export const claimDeviceFinds = async (
  prisma: PrismaClient,
  userId: string,
  deviceKey: string
) => {
  const owned = await prisma.libraryEntry.findMany({
    where: { userId },
    select: { albumId: true },
  });
  const { count } = await prisma.libraryEntry.updateMany({
    where: {
      AND: [
        unowned,
        { deviceKeyHash: hashDeviceKey(deviceKey) },
        { albumId: { notIn: owned.map((e) => e.albumId) } },
      ],
    },
    data: { userId },
  });
  return { claimed: count };
};

export const setHandle = async (
  prisma: PrismaClient,
  userId: string,
  raw: string
) => {
  const handle = normalizeHandle(raw);
  const problem = handleProblem(handle);
  if (problem === "reserved") {
    throw new CrateError("invalid-handle", "That handle is reserved.");
  }
  if (problem) throw new CrateError("invalid-handle", `Handles are ${HANDLE_RULES}`);
  try {
    const crate = await prisma.crate.upsert({
      where: { userId },
      create: { userId, handle },
      update: { handle },
      select: { handle: true },
    });
    return crate;
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      throw new CrateError("handle-taken", "That handle is taken.");
    }
    throw err;
  }
};

const findCrate = async (prisma: PrismaClient, rawHandle: string) => {
  const crate = await prisma.crate.findUnique({
    where: { handle: normalizeHandle(rawHandle) },
    select: { id: true, userId: true, handle: true, createdAt: true },
  });
  if (!crate) throw new CrateError("not-found", "No crate with that handle.");
  return crate;
};

export const crateByHandle = async <S extends Prisma.AlbumSelect>(
  prisma: PrismaClient,
  input: { handle: string; offset: number; limit: number; viewerId?: string },
  select: S
) => {
  const crate = await findCrate(prisma, input.handle);
  const [entries, records, followers, following] = await Promise.all([
    prisma.libraryEntry.findMany({
      where: { userId: crate.userId },
      orderBy: { createdAt: "desc" },
      skip: input.offset,
      take: input.limit + 1,
      select: { id: true, createdAt: true, album: { select } },
    }),
    prisma.libraryEntry.count({ where: { userId: crate.userId } }),
    prisma.follow.count({ where: { crateId: crate.id } }),
    input.viewerId
      ? prisma.follow.findUnique({
          where: {
            followerId_crateId: {
              followerId: input.viewerId,
              crateId: crate.id,
            },
          },
          select: { id: true },
        })
      : null,
  ]);
  return {
    handle: crate.handle,
    since: crate.createdAt,
    records,
    followers,
    isOwner: input.viewerId === crate.userId,
    isFollowing: !!following,
    items: entries.slice(0, input.limit).map((e) => ({
      entryId: e.id,
      foundAt: e.createdAt,
      album: e.album as Prisma.AlbumGetPayload<{ select: S }>,
    })),
    nextOffset:
      entries.length > input.limit ? input.offset + input.limit : null,
  };
};

export const follow = async (
  prisma: PrismaClient,
  userId: string,
  handle: string
) => {
  const crate = await findCrate(prisma, handle);
  if (crate.userId === userId) {
    throw new CrateError("self", "That's your own crate.");
  }
  await prisma.follow.upsert({
    where: { followerId_crateId: { followerId: userId, crateId: crate.id } },
    create: { followerId: userId, crateId: crate.id },
    update: {},
  });
  return { following: true };
};

export const unfollow = async (
  prisma: PrismaClient,
  userId: string,
  handle: string
) => {
  const crate = await findCrate(prisma, handle);
  await prisma.follow.deleteMany({
    where: { followerId: userId, crateId: crate.id },
  });
  return { following: false };
};

/** Latest finds from the crates this account follows. */
export const followingFeed = async <S extends Prisma.AlbumSelect>(
  prisma: PrismaClient,
  userId: string,
  limit: number,
  select: S
) => {
  const follows = await prisma.follow.findMany({
    where: { followerId: userId },
    select: { crate: { select: { userId: true, handle: true } } },
  });
  const handles = new Map(follows.map((f) => [f.crate.userId, f.crate.handle]));
  if (!handles.size) return { crates: [], items: [] };
  const entries = await prisma.libraryEntry.findMany({
    where: { userId: { in: [...handles.keys()] } },
    orderBy: { createdAt: "desc" },
    take: limit,
    select: { id: true, createdAt: true, userId: true, album: { select } },
  });
  return {
    crates: [...handles.values()].sort(),
    items: entries.map((e) => ({
      entryId: e.id,
      foundAt: e.createdAt,
      handle: handles.get(e.userId!)!,
      album: e.album as Prisma.AlbumGetPayload<{ select: S }>,
    })),
  };
};

const csvCell = (value: unknown) => {
  let s = value == null ? "" : String(value);
  // Spreadsheet apps run cells that start with these as formulas.
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const CSV_COLUMNS = [
  "artist",
  "title",
  "year",
  "genres",
  "labels",
  "found_at",
  "url",
] as const;

/** The whole crate as CSV, newest first. */
export const crateCsv = async (
  prisma: PrismaClient,
  handle: string,
  siteUrl: string,
  albumUrl: (a: { id: string; artist: string; title: string }) => string
) => {
  const crate = await findCrate(prisma, handle);
  const entries = await prisma.libraryEntry.findMany({
    where: { userId: crate.userId },
    orderBy: { createdAt: "desc" },
    take: 10_000,
    select: {
      createdAt: true,
      album: {
        select: {
          id: true,
          artist: true,
          title: true,
          releaseYear: true,
          genres: true,
          labels: true,
        },
      },
    },
  });
  const rows = entries.map(({ album, createdAt }) =>
    [
      album.artist,
      album.title,
      album.releaseYear,
      album.genres.join("; "),
      album.labels.join("; "),
      createdAt.toISOString(),
      `${siteUrl}${albumUrl(album)}`,
    ]
      .map(csvCell)
      .join(",")
  );
  return {
    handle: crate.handle,
    csv: [CSV_COLUMNS.join(","), ...rows].join("\r\n") + "\r\n",
  };
};
