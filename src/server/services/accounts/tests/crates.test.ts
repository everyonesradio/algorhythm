import { Prisma } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  claimDeviceFinds,
  crateCsv,
  follow,
  setHandle,
} from "@/server/services/accounts/crates";
import { hashDeviceKey } from "@/server/services/library/library";

type Row = Record<string, any>;
const KEY = "device-key-aaaaaaaaaaaaaaaa";
const USER = "u".repeat(24);
const OTHER_USER = "v".repeat(24);

/** Evaluates the slice of Prisma's where syntax these services use. */
const matches = (row: Row, where: Row = {}): boolean =>
  Object.entries(where).every(([k, v]) => {
    if (k === "AND") return (v as Row[]).every((w) => matches(row, w));
    if (k === "OR") return (v as Row[]).some((w) => matches(row, w));
    if (v && typeof v === "object" && !Array.isArray(v)) {
      if ("isSet" in v) return k in row === v.isSet;
      if ("notIn" in v) return !v.notIn.includes(row[k]);
      if ("in" in v) return v.in.includes(row[k]);
    }
    return row[k] === v;
  });

const fakePrisma = (entries: Row[]) => {
  const crates: Row[] = [];
  const follows: Row[] = [];
  return {
    crates,
    follows,
    prisma: {
      libraryEntry: {
        findMany: async ({ where }: Row) =>
          entries.filter((e) => matches(e, where)),
        updateMany: async ({ where, data }: Row) => {
          const hit = entries.filter((e) => matches(e, where));
          hit.forEach((e) => Object.assign(e, data));
          return { count: hit.length };
        },
      },
      crate: {
        upsert: async ({ where, create, update }: Row) => {
          if (
            crates.some(
              (c) =>
                c.handle === (update.handle ?? create.handle) &&
                c.userId !== where.userId
            )
          ) {
            throw new Prisma.PrismaClientKnownRequestError("dup", {
              code: "P2002",
              clientVersion: "test",
            });
          }
          const found = crates.find((c) => c.userId === where.userId);
          if (found) return Object.assign(found, update);
          const row = { id: `c${crates.length + 1}`, ...create };
          crates.push(row);
          return row;
        },
        findUnique: async ({ where }: Row) =>
          crates.find((c) => c.handle === where.handle) ?? null,
      },
      follow: {
        upsert: async ({ create }: Row) => {
          follows.push(create);
          return create;
        },
      },
    } as any,
  };
};

const entry = (over: Row): Row => ({
  id: `e${Math.random()}`,
  albumId: "a".repeat(24),
  deviceKeyHash: hashDeviceKey(KEY),
  createdAt: new Date("2026-12-01T12:00:00Z"),
  ...over,
});

describe("claimDeviceFinds", () => {
  it("moves this phone's anonymous finds into the crate", async () => {
    const mine = entry({}); // older rows have no userId field at all
    const nulled = entry({ albumId: "b".repeat(24), userId: null });
    const otherPhone = entry({
      albumId: "c".repeat(24),
      deviceKeyHash: hashDeviceKey("another-phone-aaaaaaaaaa"),
    });
    const { prisma } = fakePrisma([mine, nulled, otherPhone]);
    expect(await claimDeviceFinds(prisma, USER, KEY)).toEqual({ claimed: 2 });
    expect(mine.userId).toBe(USER);
    expect(nulled.userId).toBe(USER);
    expect("userId" in otherPhone).toBe(false);
  });

  it("never takes finds that already belong to someone", async () => {
    const theirs = entry({ userId: OTHER_USER });
    const { prisma } = fakePrisma([theirs]);
    expect(await claimDeviceFinds(prisma, USER, KEY)).toEqual({ claimed: 0 });
    expect(theirs.userId).toBe(OTHER_USER);
  });

  it("keeps one find per record in a crate", async () => {
    const owned = entry({
      deviceKeyHash: hashDeviceKey("first-phone-aaaaaaaaaaaa"),
      userId: USER,
    });
    const dupe = entry({});
    const { prisma } = fakePrisma([owned, dupe]);
    expect(await claimDeviceFinds(prisma, USER, KEY)).toEqual({ claimed: 0 });
    expect("userId" in dupe).toBe(false);
  });
});

describe("setHandle", () => {
  it("saves a normalized handle", async () => {
    const { prisma, crates } = fakePrisma([]);
    await expect(setHandle(prisma, USER, "@Digger")).resolves.toEqual(
      expect.objectContaining({ handle: "digger" })
    );
    expect(crates).toHaveLength(1);
  });

  it("refuses bad, reserved and taken handles", async () => {
    const { prisma } = fakePrisma([]);
    await setHandle(prisma, OTHER_USER, "digger");
    await expect(setHandle(prisma, USER, "no")).rejects.toMatchObject({
      code: "invalid-handle",
    });
    await expect(setHandle(prisma, USER, "library")).rejects.toMatchObject({
      code: "invalid-handle",
    });
    await expect(setHandle(prisma, USER, "Digger")).rejects.toMatchObject({
      code: "handle-taken",
    });
  });
});

describe("follow", () => {
  it("follows someone else's crate, not your own", async () => {
    const { prisma, follows } = fakePrisma([]);
    await setHandle(prisma, OTHER_USER, "digger");
    await setHandle(prisma, USER, "me.too");
    await follow(prisma, USER, "digger");
    expect(follows).toHaveLength(1);
    await expect(follow(prisma, USER, "me.too")).rejects.toMatchObject({
      code: "self",
    });
    await expect(follow(prisma, USER, "nobody")).rejects.toMatchObject({
      code: "not-found",
    });
  });
});

describe("crateCsv", () => {
  it("exports the crate and defuses spreadsheet formulas", async () => {
    const album = {
      id: "a".repeat(24),
      artist: '=HYPERLINK("x")',
      title: 'Blonde, "Deluxe"',
      releaseYear: 2016,
      genres: ["r&b", "soul"],
      labels: [],
    };
    const { prisma } = fakePrisma([entry({ userId: USER, album })]);
    await setHandle(prisma, USER, "digger");
    const { csv, handle } = await crateCsv(
      prisma,
      "digger",
      "https://example.com",
      (a) => `/library/${a.id}`
    );
    expect(handle).toBe("digger");
    const [header, row] = csv.trim().split("\r\n");
    expect(header).toBe("artist,title,year,genres,labels,found_at,url");
    expect(row).toBe(
      `"'=HYPERLINK(""x"")","Blonde, ""Deluxe""",2016,r&b; soul,,2026-12-01T12:00:00.000Z,https://example.com/library/${"a".repeat(24)}`
    );
  });
});
