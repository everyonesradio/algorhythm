import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { createTRPCRouter, publicProcedure } from "@/server/api/trpc";
import { learnArtistCatalog } from "@/server/services/catalog/background";
import {
  artistWithCredits,
  discographyForArtist,
  lookupReleaseGroup,
  releaseGroupLinks,
  releaseWithCredits,
  releasesWithTracks,
} from "@/server/services/catalog/musicbrainz";
import {
  learnFromExplore,
  type Trigger,
} from "@/server/services/catalog/queue";
import {
  type ExploreDeps,
  getExplorePerson,
  getExploreRecord,
  getExploreStory,
  libraryPathsFor,
  type StoryDeps,
} from "@/server/services/explore/explore";
import {
  enwikiTitle,
  songExploderSearch,
  wikipediaHtml,
} from "@/server/services/library/wikidata";
import { logger } from "@/utils/logger";

const mbid = z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i);

const deps: ExploreDeps = {
  releaseGroup: lookupReleaseGroup,
  releases: releasesWithTracks,
  releaseCredits: releaseWithCredits,
  artist: artistWithCredits,
  discography: (id) => discographyForArtist(id, 60),
};

const storyDeps: ExploreDeps & StoryDeps = {
  ...deps,
  releaseGroupLinks,
  enwikiTitle,
  wikipediaHtml,
  songExploderSearch,
};

// Every Explore visit teaches the app something; it never fails the page.
const learn = (
  prisma: Parameters<typeof learnFromExplore>[0],
  artist: { mbid: string | null; name: string },
  trigger: Extract<Trigger, "explore_record" | "explore_person">
) =>
  learnFromExplore(prisma, artist, trigger, (a, t) =>
    learnArtistCatalog(prisma, a, t)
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
  record: publicProcedure
    .input(z.object({ mbid }))
    .query(async ({ ctx, input }) => {
      const id = input.mbid.toLowerCase();
      const record = await getExploreRecord(ctx.prisma, id, deps).catch(
        notFoundOr
      );
      const [library] = await Promise.all([
        libraryPathsFor(ctx.prisma, [id]),
        learn(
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

  person: publicProcedure
    .input(z.object({ mbid }))
    .query(async ({ ctx, input }) => {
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
        learn(
          ctx.prisma,
          { mbid: person.mbid, name: person.name },
          "explore_person"
        ),
      ]);
      return { ...person, library };
    }),
});
