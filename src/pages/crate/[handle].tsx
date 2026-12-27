// ** React/Next.js Imports
import type { GetServerSideProps } from "next";
import dynamic from "next/dynamic";
import Head from "next/head";
import Link from "next/link";
import React, { useState } from "react";

// ** Third-Party Imports
import { Loader2 } from "lucide-react";

// ** Custom Components, Hooks, Utils, etc.
import prisma from "@lib/prisma";

import LibraryCard from "@/components/library-card";
import { normalizeHandle } from "@/server/services/accounts/handle";
import type { VinylAlbum } from "@/types/api";
import { albumPath } from "@/utils/album-path";
import { api } from "@/utils/trpc";

// three.js is ~900KB: load it when an album opens, not with the page.
const DigitalAlbum = dynamic(() => import("@/components/digital-album"), {
  ssr: false,
});

interface Props {
  handle: string;
}

const foundOn = (d: Date) =>
  `Found ${d.toLocaleDateString(undefined, { month: "short", year: "numeric" })}`;

const CratePage = ({ handle }: Props) => {
  const utils = api.useUtils();
  const me = api.crate.me.useQuery();
  const crate = api.crate.byHandle.useInfiniteQuery(
    { handle, limit: 24 },
    {
      getNextPageParam: (last) => last.nextOffset ?? undefined,
      staleTime: 30_000,
    }
  );
  const refresh = () => utils.crate.byHandle.invalidate({ handle });
  const follow = api.crate.follow.useMutation({ onSuccess: refresh });
  const unfollow = api.crate.unfollow.useMutation({ onSuccess: refresh });
  const [selected, setSelected] = useState<VinylAlbum | null>(null);
  const [open, setOpen] = useState(false);

  const first = crate.data?.pages[0];
  const items = crate.data?.pages.flatMap((p) => p.items) ?? [];
  const busy = follow.isPending || unfollow.isPending;

  return (
    <>
      <Head>
        <title>{`@${handle}'s crate · algoRhythm`}</title>
        <meta
          name='description'
          content={`Records @${handle} has scanned with algoRhythm.`}
        />
      </Head>
      <main className='min-h-dvh bg-[#f4f0e8] pb-16 text-[#111]'>
        <div className='mx-auto flex max-w-6xl flex-col gap-8 px-4 pt-10 sm:px-6 sm:pt-14'>
          <header className='flex flex-wrap items-end justify-between gap-6'>
            <div className='flex max-w-xl flex-col gap-3'>
              <h1 className='font-eightbitdragon break-all text-3xl sm:text-5xl'>
                @{handle}
              </h1>
              {first && (
                <p className='text-sm tabular-nums text-black/55'>
                  {first.records.toLocaleString()}{" "}
                  {first.records === 1 ? "record" : "records"} ·{" "}
                  {first.followers.toLocaleString()}{" "}
                  {first.followers === 1 ? "follower" : "followers"}
                </p>
              )}
            </div>
            <div className='flex flex-wrap items-center gap-3'>
              {first?.isOwner ? (
                <Link
                  href='/account'
                  className='rounded-full border border-black/20 px-4 py-2.5 text-sm transition-colors hover:border-black'
                >
                  Edit
                </Link>
              ) : me.data?.user ? (
                <button
                  type='button'
                  aria-pressed={!!first?.isFollowing}
                  disabled={busy || !first}
                  onClick={() =>
                    first?.isFollowing
                      ? unfollow.mutate({ handle })
                      : follow.mutate({ handle })
                  }
                  className={`flex items-center gap-2 rounded-full px-4 py-2.5 text-sm font-medium transition-transform duration-120 active:scale-[0.97] disabled:opacity-60 ${
                    first?.isFollowing
                      ? "border border-black/20 bg-transparent"
                      : "bg-black text-white"
                  }`}
                >
                  {busy && <Loader2 className='h-4 w-4 animate-spin' />}
                  {first?.isFollowing ? "Following" : "Follow"}
                </button>
              ) : me.data?.enabled ? (
                <Link
                  href='/sign-in'
                  className='rounded-full bg-black px-4 py-2.5 text-sm font-medium text-white'
                >
                  Sign in to follow
                </Link>
              ) : null}
              <a
                href={`/api/crates/${handle}/csv`}
                className='text-sm underline underline-offset-2'
              >
                Download CSV
              </a>
            </div>
          </header>

          {crate.isLoading ? (
            <div className='flex justify-center py-20'>
              <Loader2 className='h-8 w-8 animate-spin' />
            </div>
          ) : crate.isError ? (
            <p className='py-16 text-center text-black/60'>
              This crate didn&apos;t load. Check your connection and refresh.
            </p>
          ) : items.length === 0 ? (
            <div className='flex flex-col items-center gap-3 py-16 text-center'>
              <p className='text-lg font-medium'>No records yet</p>
              <p className='max-w-sm text-black/60'>
                {first?.isOwner
                  ? "Scan a record while signed in and it lands here."
                  : `@${handle} hasn't added a record yet.`}
              </p>
              {first?.isOwner && (
                <Link
                  href='/scan-vinyl'
                  className='text-sm underline underline-offset-2'
                >
                  Scan a record
                </Link>
              )}
            </div>
          ) : (
            <>
              <ul className='grid grid-cols-2 gap-x-3 gap-y-6 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-6'>
                {items.map((item) => (
                  <li key={item.entryId} className='min-w-0'>
                    <LibraryCard
                      title={item.album.title}
                      artist={item.album.artist}
                      year={item.album.releaseYear}
                      coverUrl={item.album.coverUrl || null}
                      count={0}
                      note={foundOn(item.foundAt)}
                      onOpen={() => {
                        setSelected(item.album);
                        setOpen(true);
                      }}
                    />
                  </li>
                ))}
              </ul>
              {crate.hasNextPage && (
                <button
                  type='button'
                  onClick={() => void crate.fetchNextPage()}
                  disabled={crate.isFetchingNextPage}
                  className='mx-auto flex items-center gap-2 rounded-full border border-black/20 px-5 py-2 text-sm transition-colors hover:border-black disabled:opacity-60'
                >
                  {crate.isFetchingNextPage && (
                    <Loader2 className='h-4 w-4 animate-spin' />
                  )}
                  Load more
                </button>
              )}
            </>
          )}
        </div>
      </main>

      {selected && (
        <DigitalAlbum
          open={open}
          onClose={() => setOpen(false)}
          onExitComplete={() => {
            if (!open) setSelected(null);
          }}
          album={selected}
          pageHref={albumPath(selected)}
        />
      )}
    </>
  );
};

export const getServerSideProps: GetServerSideProps<Props> = async ({
  params,
}) => {
  const raw = String(params?.handle ?? "");
  const handle = normalizeHandle(raw);
  const crate = await prisma.crate.findUnique({
    where: { handle },
    select: { handle: true },
  });
  if (!crate) return { notFound: true };
  if (raw !== crate.handle) {
    return { redirect: { destination: `/@${crate.handle}`, permanent: false } };
  }
  return { props: { handle: crate.handle } };
};

export default CratePage;
