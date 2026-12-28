import {
  artistUrlRelations,
  artistWithCredits,
  discographyForArtist,
  lookupReleaseGroup,
  releaseGroupLinks,
  releaseWithCredits,
  releasesWithTracks,
} from "@/server/services/catalog/musicbrainz";
import {
  searchSpotifyArtists,
  spotifyArtists,
} from "@/server/services/catalog/spotify";
import {
  type AvatarDeps,
  spotifyIdOf,
} from "@/server/services/explore/avatars";
import type {
  ExploreDeps,
  SimilarDeps,
  StoryDeps,
} from "@/server/services/explore/explore";
import { listenBrainzSimilar } from "@/server/services/explore/similar";
import {
  enwikiTitle,
  songExploderSearch,
  spotifyIdsFromWikidata,
  wikipediaHtml,
} from "@/server/services/library/wikidata";

// The real network calls behind Explore, shared by the API and the ingest job.
export const exploreDeps: ExploreDeps = {
  releaseGroup: lookupReleaseGroup,
  releases: releasesWithTracks,
  releaseCredits: releaseWithCredits,
  artist: artistWithCredits,
  discography: (id) => discographyForArtist(id, 60),
};

export const storyDeps: ExploreDeps & StoryDeps = {
  ...exploreDeps,
  releaseGroupLinks,
  enwikiTitle,
  wikipediaHtml,
  songExploderSearch,
};

export const similarDeps: SimilarDeps = { similar: listenBrainzSimilar };

export const avatarDeps: AvatarDeps = {
  byIds: spotifyArtists,
  search: searchSpotifyArtists,
  spotifyIdFor: async (mbid) => spotifyIdOf(await artistUrlRelations(mbid)),
  wikidataIds: spotifyIdsFromWikidata,
};
