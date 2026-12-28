import type { PrismaClient } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { createTRPCRouter, publicProcedure } from "@/server/api/trpc";
import {
  fillAvatars,
  learnArtistCatalog,
} from "@/server/services/catalog/background";
import {
  type ExploreTrigger,
  learnFromExplore,
} from "@/server/services/catalog/queue";
import {
  type AvatarResult,
  getAvatars,
} from "@/server/services/explore/avatars";
import {
  avatarDeps,
  exploreDeps as deps,
  similarDeps,
  storyDeps,
} from "@/server/services/explore/deps";
import {
  digNext,
  getExplorePerson,
  getExploreRecord,
  getExploreStory,
  getSimilarArtists,
  libraryPathsFor,
  workedWith,
} from "@/server/services/explore/explore";
import { logger } from "@/utils/logger";

const mbid = z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);
// Hover/touch prefetches build the page early but aren't a visit: no learning.
const pageInput = z.object({ mbid, prefetch: z.boolean().optional() });

const SIMILAR_TO_LEARN = 3;
// Spotify down: initials, and nothing breaks.
const NO_AVATARS: AvatarResult = { avatars: {}, unresolved: [] };

const SIMILAR_SHOWN = 6;

const headerAvatar = async (
  prisma: PrismaClient,
  person: { mbid: string; name: string; spotifyId?: string | null }
) => {
  const mode = person.spotifyId ? "cached" : "name";
  const { avatars } = await getAvatars(prisma, [person], mode, avatarDeps);
  return avatars[person.mbid] ?? null;
};

// Every Explore visit teaches the app something; it never fails the page.
const learn = (
  prisma: Parameters<typeof learnFromExplore>[0],
  artist: { mbid: string | null; name: string },
  trigger: ExploreTrigger
) =>
  learnFromExplore(prisma, artist, trigger, (a, t) =>
    learnArtistCatalog(
      prisma,
      a,
      t,
      t === "explore_person" ? "person" : "artist"
    )
  ).catch((err: unknown) =>
    logger.warn(`[explore] learn ${artist.name}: ${(err as Error).message}`)
  );

// mbGet throws "MusicBrainz <status> for <url>"; a 400/404 means no such id.
const notFoundOr = (err: unknown): never => {
  if (err instanceof Error && /MusicBrainz (400|404)\b/.test(err.message)) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Not on MusicBrainz" });
  }
  throw err;
};

export const exploreRouter = createTRPCRouter({
  record: publicProcedure.input(pageInput).query(async ({ ctx, input }) => {
    const id = input.mbid.toLowerCase();
    const record = await getExploreRecord(ctx.prisma, id, deps).catch(
      notFoundOr
    );
    const [library] = await Promise.all([
      libraryPathsFor(ctx.prisma, [id]),
      input.prefetch
        ? null
        : learn(
            ctx.prisma,
            { mbid: record.album.artistMbid, name: record.album.artist },
            "explore_record"
          ),
    ]);
    return { ...record, library: library[id] ?? null };
  }),

  // Separate from record so credits never wait on Wikipedia.
  story: publicProcedure
    .input(z.object({ mbid }))
    .query(({ ctx, input }) =>
      getExploreStory(ctx.prisma, input.mbid.toLowerCase(), storyDeps).catch(
        notFoundOr
      )
    ),

  person: publicProcedure.input(pageInput).query(async ({ ctx, input }) => {
    const person = await getExplorePerson(
      ctx.prisma,
      input.mbid.toLowerCase(),
      deps
    ).catch(notFoundOr);
    const [library] = await Promise.all([
      libraryPathsFor(
        ctx.prisma,
        [...person.credited, ...person.own]
          .filter((r) => r.kind === "release-group")
          .map((r) => r.mbid)
      ),
      input.prefetch
        ? null
        : learn(
            ctx.prisma,
            { mbid: person.mbid, name: person.name },
            "explore_person"
          ),
    ]);
    return {
      ...person,
      library,
      avatar: await headerAvatar(ctx.prisma, person).catch(() => null),
    };
  }),

  digNext: publicProcedure
    .input(z.object({ mbid }))
    .query(({ ctx, input }) => digNext(ctx.prisma, input.mbid.toLowerCase())),

  workedWith: publicProcedure
    .input(z.object({ mbid }))
    .query(async ({ ctx, input }) => {
      const people = await workedWith(ctx.prisma, input.mbid.toLowerCase());
      const { avatars, unresolved } = await getAvatars(
        ctx.prisma,
        people,
        "cached",
        avatarDeps
      ).catch(() => NO_AVATARS);
      fillAvatars(ctx.prisma, unresolved);
      return people.map((p) => ({ ...p, avatar: avatars[p.mbid] ?? null }));
    }),

  similar: publicProcedure
    .input(z.object({ mbid }))
    .query(async ({ ctx, input }) => {
      const artists = await getSimilarArtists(
        ctx.prisma,
        input.mbid.toLowerCase(),
        similarDeps
      );
      for (const a of artists.slice(0, SIMILAR_TO_LEARN)) {
        await learn(ctx.prisma, a, "explore_similar");
      }
      // A unique exact-name match is safe; ambiguous names get the exact link later.
      const shown = artists.slice(0, SIMILAR_SHOWN);
      const { avatars, unresolved } = await getAvatars(
        ctx.prisma,
        shown,
        "name",
        avatarDeps
      ).catch(() => NO_AVATARS);
      fillAvatars(ctx.prisma, unresolved);
      return shown.map((a) => ({ ...a, avatar: avatars[a.mbid] ?? null }));
    }),
});
