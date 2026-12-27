// ** React/Next.js Imports
import type { GetServerSideProps } from "next";

// ** Custom Components, Hooks, Utils, etc.
import { MBID_RE } from "@/components/explore-shell";
import { releaseGroupOfRelease } from "@/server/services/catalog/musicbrainz";

// Credits point at a pressing (release); Explore pages are per record
// (release group). Resolve and redirect.
const ExploreRelease = () => null;

export const getServerSideProps: GetServerSideProps = async ({
  params,
  res,
}) => {
  const mbid = String(params?.mbid ?? "").toLowerCase();
  if (!MBID_RE.test(mbid)) return { notFound: true };
  // A MusicBrainz outage throws (500) rather than claiming the id is unknown.
  const rg = await releaseGroupOfRelease(mbid);
  if (!rg) return { notFound: true };
  res.setHeader("Cache-Control", "public, s-maxage=86400");
  return {
    redirect: { destination: `/explore/record/${rg}`, permanent: false },
  };
};

export default ExploreRelease;
