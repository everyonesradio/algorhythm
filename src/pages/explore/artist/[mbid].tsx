// ** React/Next.js Imports
import type { GetServerSideProps } from "next";
import Link from "next/link";
import React, { useState } from "react";

// ** Custom Components, Hooks, Utils, etc.
import {
  ArtistPhoto,
  PhotosFromSpotify,
  SimilarArtists,
  useExplorePrefetch,
  WorkedWith,
} from "@/components/explore-discovery";
import ExploreShell, {
  ExploreError,
  ExploreLoading,
  MBID_RE,
} from "@/components/explore-shell";
import type { PersonRecord } from "@/server/services/explore/credits";
import { api } from "@/utils/trpc";

type Props = { mbid: string };

const SHOWN = 12;
const CAA = "https://coverartarchive.org";

const Thumb = ({ r }: { r: PersonRecord }) => {
  const [failed, setFailed] = useState(false);
  const src = `${CAA}/${r.kind}/${r.mbid}/front-250`;
  return failed ? (
    <div className='flex aspect-square w-full items-center justify-center rounded-md bg-black/5 p-2 text-center text-[11px] leading-tight text-black/45'>
      {r.title}
    </div>
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=''
      loading='lazy'
      onError={() => setFailed(true)}
      className='aspect-square w-full rounded-md bg-black/5 object-cover'
    />
  );
};

const RecordGrid = ({
  title,
  records,
  library,
}: {
  title: string;
  records: PersonRecord[];
  library: Record<string, { path: string; count: number }>;
}) => {
  const [all, setAll] = useState(false);
  const prefetch = useExplorePrefetch();
  if (!records.length) return null;
  const shown = all ? records : records.slice(0, SHOWN);
  return (
    <section className='flex flex-col gap-3'>
      <h2 className='text-[11px] font-semibold uppercase tracking-[0.16em] text-black/50'>
        {title}
      </h2>
      <ul className='grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3 md:grid-cols-4'>
        {shown.map((r) => {
          const inLibrary =
            r.kind === "release-group" ? library[r.mbid] : undefined;
          return (
            <li key={`${r.kind}:${r.mbid}`}>
              <Link
                href={`/explore/${r.kind === "release-group" ? "record" : "release"}/${r.mbid}`}
                {...(r.kind === "release-group" ? prefetch.record(r.mbid) : {})}
                className='group flex flex-col gap-2'
              >
                <Thumb r={r} />
                <span className='flex flex-col'>
                  <span className='line-clamp-2 text-sm font-medium group-hover:underline'>
                    {r.title}
                  </span>
                  <span className='text-xs text-black/55'>
                    {[r.year, r.roles.slice(0, 2).join(", ")]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  {inLibrary && (
                    <span className='text-xs text-black/55'>
                      In the Library
                    </span>
                  )}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {!all && records.length > SHOWN && (
        <button
          type='button'
          onClick={() => setAll(true)}
          className='self-start text-sm text-black/65 underline underline-offset-4'
        >
          See all {records.length}
        </button>
      )}
    </section>
  );
};

const ExploreArtistPage = ({ mbid }: Props) => {
  const person = api.explore.person.useQuery(
    { mbid },
    { staleTime: 10 * 60 * 1000, retry: 1 }
  );
  const data = person.data;

  return (
    <ExploreShell title={data?.name ?? "Artist"}>
      {person.isLoading ? (
        <ExploreLoading label='Finding their records…' />
      ) : !data ? (
        <ExploreError
          notFound={person.error?.data?.code === "NOT_FOUND"}
          onRetry={() => void person.refetch()}
        />
      ) : (
        <>
          <header className='flex items-center gap-4'>
            {data.avatar && (
              <ArtistPhoto name={data.name} avatar={data.avatar} size={96} />
            )}
            <div className='flex min-w-0 flex-col gap-1'>
              <span className='text-[11px] font-semibold uppercase tracking-[0.16em] text-black/50'>
                Explore
              </span>
              <h1 className='font-eightbitdragon text-3xl leading-tight sm:text-4xl'>
                {data.name}
              </h1>
              {data.detail && (
                <p className='text-sm text-black/55'>{data.detail}</p>
              )}
              {data.avatar && (
                <span className='pt-1'>
                  <PhotosFromSpotify />
                </span>
              )}
            </div>
          </header>
          <WorkedWith mbid={mbid} />
          <RecordGrid
            title='Credited on'
            records={data.credited}
            library={data.library}
          />
          <RecordGrid
            title='Their records'
            records={data.own}
            library={data.library}
          />
          <SimilarArtists artistMbid={mbid} />
          {!data.credited.length && !data.own.length && (
            <section className='flex flex-col gap-2 rounded-2xl bg-white/70 p-5 ring-1 ring-black/5'>
              <p className='font-semibold'>No records listed yet</p>
              <p className='text-sm text-black/65'>
                MusicBrainz doesn&apos;t list other records for {data.name} yet.
              </p>
              <a
                href={`https://musicbrainz.org/artist/${mbid}`}
                target='_blank'
                rel='noreferrer'
                className='self-start text-sm font-medium underline underline-offset-4'
              >
                Add them on MusicBrainz
              </a>
            </section>
          )}
          <p className='text-xs text-black/45'>
            From{" "}
            <a
              href={`https://musicbrainz.org/artist/${mbid}`}
              target='_blank'
              rel='noreferrer'
              className='underline underline-offset-2'
            >
              MusicBrainz
            </a>
            .
          </p>
        </>
      )}
    </ExploreShell>
  );
};

export const getServerSideProps: GetServerSideProps<Props> = async ({
  params,
}) => {
  const mbid = String(params?.mbid ?? "").toLowerCase();
  if (!MBID_RE.test(mbid)) return { notFound: true };
  return { props: { mbid } };
};

export default ExploreArtistPage;
