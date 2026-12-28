import prisma from "@lib/prisma";

import { cachedDiscography } from "@/server/services/catalog/discography-cache";
import {
  artistUrlRelations,
  artistWithCredits,
  lookupReleaseGroup,
  releaseGroupLinks,
  releaseWithCredits,
} from "@/server/services/catalog/musicbrainz";
import { cachedReleasesWithTracks } from "@/server/services/catalog/release-cache";
import {
  searchSpotifyArtists,
  spotifyArtists,
} from "@/server/services/catalog/spotify";
import {
  type AvatarDeps,
  spotifyIdOf,
} from "@/server/services/explore/avatars";
import {
  cachedRecordLinks,
  type ExploreDeps,
  type SimilarDeps,
  type StoryDeps,
} from "@/server/services/explore/explore";
import { listenBrainzSimilar } from "@/server/services/explore/similar";
import type { DetailsDeps } from "@/server/services/library/album-details";
import {
  enwikiTitle,
  songExploderSearch,
  spotifyIdsFromWikidata,
  wikipediaHtml,
} from "@/server/services/library/wikidata";

// The real network calls behind Explore, shared by the API and the ingest job.
export const exploreDeps: ExploreDeps = {
  releaseGroup: lookupReleaseGroup,
  releases: (id) => cachedReleasesWithTracks(prisma, id),
  releaseCredits: releaseWithCredits,
  artist: artistWithCredits,
  discography: (id) => cachedDiscography(prisma, id, 60),
};

export const storyDeps: ExploreDeps & StoryDeps = {
  ...exploreDeps,
  releaseGroupLinks,
  enwikiTitle,
  wikipediaHtml,
  songExploderSearch,
};

export const similarDeps: SimilarDeps = { similar: listenBrainzSimilar };

// Album details: same releases and links as Explore, from the same caches.
export const detailsDeps: Pick<
  DetailsDeps,
  "releasesWithTracks" | "releaseGroupLinks"
> = {
  releasesWithTracks: (id) => cachedReleasesWithTracks(prisma, id),
  releaseGroupLinks: async (id) =>
    (await cachedRecordLinks(prisma, id)) ?? releaseGroupLinks(id),
};

export const avatarDeps: AvatarDeps = {
  byIds: spotifyArtists,
  search: searchSpotifyArtists,
  spotifyIdFor: async (mbid) => spotifyIdOf(await artistUrlRelations(mbid)),
  wikidataIds: spotifyIdsFromWikidata,
};
