// ** React/Next.js Imports
import type { GetServerSideProps } from "next";
import Link from "next/link";
import React, { useState } from "react";

// ** Custom Components, Hooks, Utils, etc.
import ExploreCredits from "@/components/explore-credits";
import { DigNext, SimilarArtists } from "@/components/explore-discovery";
import ExploreShell, {
  ExploreError,
  ExploreLoading,
  MBID_RE,
} from "@/components/explore-shell";
import {
  ReadMore,
  SongExploderCard,
  StorySection,
} from "@/components/explore-story";
import { scannedTimes } from "@/components/library-card";
import { api } from "@/utils/trpc";

type Props = { mbid: string };

const Cover = ({ src, title }: { src: string; title: string }) => {
  const [failed, setFailed] = useState(false);
  return failed ? (
    <div className='flex aspect-square w-40 shrink-0 items-center justify-center rounded-md bg-black/5 p-3 text-center text-xs text-black/50 sm:w-48'>
      {title}
    </div>
  ) : (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=''
      onError={() => setFailed(true)}
      className='aspect-square w-40 shrink-0 rounded-md bg-black/5 object-cover shadow-sm sm:w-48'
    />
  );
};

const ExploreRecordPage = ({ mbid }: Props) => {
  const record = api.explore.record.useQuery(
    { mbid },
    { staleTime: 10 * 60 * 1000, retry: 1 }
  );
  const data = record.data;
  const story = api.explore.story.useQuery(
    { mbid },
    { enabled: !!data, staleTime: 10 * 60 * 1000, retry: false }
  );
  const s = story.data;

  return (
    <ExploreShell
      title={data ? `${data.album.title} by ${data.album.artist}` : "Record"}
    >
      {record.isLoading ? (
        <ExploreLoading label='Pulling the liner notes…' />
      ) : !data ? (
        <ExploreError
          notFound={record.error?.data?.code === "NOT_FOUND"}
          onRetry={() => void record.refetch()}
        />
      ) : (
        <>
          <header className='flex flex-col gap-5 sm:flex-row sm:items-end'>
            <Cover src={data.coverUrl} title={data.album.title} />
            <div className='flex min-w-0 flex-col gap-2'>
              <span className='text-[11px] font-semibold uppercase tracking-[0.16em] text-black/50'>
                Explore
              </span>
              <h1 className='font-eightbitdragon text-3xl leading-tight sm:text-4xl'>
                {data.album.title}
              </h1>
              <p className='text-lg font-medium'>
                {data.album.artistMbid ? (
                  <Link
                    href={`/explore/artist/${data.album.artistMbid}`}
                    className='underline-offset-4 hover:underline'
                  >
                    {data.album.artist}
                  </Link>
                ) : (
                  data.album.artist
                )}
                {data.album.releaseYear ? ` · ${data.album.releaseYear}` : ""}
              </p>
              {data.album.genres.length > 0 && (
                <p className='text-sm text-black/55'>
                  {data.album.genres.slice(0, 4).join(" · ")}
                </p>
              )}
              {data.library && (
                <Link
                  href={data.library.path}
                  className='self-start text-sm font-medium underline underline-offset-4'
                >
                  {scannedTimes(data.library.count)} · Open in the Library
                </Link>
              )}
            </div>
          </header>
          {story.isLoading ? (
            <div aria-hidden className='flex flex-col gap-2'>
              <div className='h-3 w-24 rounded bg-black/10' />
              <div className='h-4 w-full animate-pulse rounded bg-black/5' />
              <div className='h-4 w-5/6 animate-pulse rounded bg-black/5' />
            </div>
          ) : (
            s?.wikipedia && <StorySection story={s.wikipedia} />
          )}
          {s?.songExploder && <SongExploderCard episode={s.songExploder} />}
          <ExploreCredits credits={data.credits} mbid={mbid} />
          <DigNext mbid={mbid} />
          {data.album.artistMbid && (
            <SimilarArtists artistMbid={data.album.artistMbid} />
          )}
          {s && s.reading.length > 0 && <ReadMore reading={s.reading} />}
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

export default ExploreRecordPage;
