// ** React/Next.js Imports
import dynamic from "next/dynamic";
import Head from "next/head";
import Link from "next/link";
import type React from "react";
import { useState } from "react";

// ** Third-Party Imports
import { Loader2 } from "lucide-react";

// ** Custom Components, Hooks, Utils, etc.
import LibraryCard from "@/components/library-card";
import type { VinylAlbum } from "@/types/api";
import { albumPath } from "@/utils/album-path";
import { api } from "@/utils/trpc";

// ** Icon Imports
import { IoCameraOutline } from "react-icons/io5";

// three.js is ~900KB: load it when an album opens, not with the page.
const DigitalAlbum = dynamic(() => import("@/components/digital-album"), {
  ssr: false,
});

type Sort = "recent" | "most";

const Chip = ({
  active,
  onClick,
  children,
  capitalize = false,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
  capitalize?: boolean;
}) => (
  <button
    type='button'
    aria-pressed={active}
    onClick={onClick}
    className={`shrink-0 rounded-full border px-3 py-1 text-sm transition-colors duration-150 ${
      active
        ? "border-black bg-black text-white"
        : "border-black/15 bg-white/60 text-black/75 hover:border-black/40"
    } ${capitalize ? "capitalize" : ""}`}
  >
    {children}
  </button>
);

const LibraryPage = () => {
  const [sort, setSort] = useState<Sort>("recent");
  const [genre, setGenre] = useState<string | null>(null);
  const [decade, setDecade] = useState<number | null>(null);
  const [selected, setSelected] = useState<VinylAlbum | null>(null);
  const [open, setOpen] = useState(false);

  const me = api.crate.me.useQuery(undefined, { staleTime: 60_000 });
  const stats = api.library.stats.useQuery(undefined, { staleTime: 60_000 });
  const facets = api.library.facets.useQuery(undefined, { staleTime: 300_000 });
  const list = api.library.list.useInfiniteQuery(
    { sort, genre, decade, limit: 24 },
    {
      getNextPageParam: (last) => last.nextOffset ?? undefined,
      staleTime: 30_000,
    }
  );
  // Offset paging can repeat a record if a new find lands meanwhile.
  const items = (list.data?.pages.flatMap((p) => p.items) ?? []).filter(
    (item, i, all) => all.findIndex((x) => x.album.id === item.album.id) === i
  );
  const filtered = !!genre || decade !== null;

  return (
    <>
      <Head>
        <title>Library · algoRhythm</title>
        <meta
          name='description'
          content='Every record listeners have scanned and added, from around the world.'
        />
      </Head>
      <main className='min-h-dvh bg-[#f4f0e8] pb-16 text-[#111]'>
        <div className='mx-auto flex max-w-6xl flex-col gap-8 px-4 pt-10 sm:px-6 sm:pt-14'>
          <header className='flex flex-wrap items-end justify-between gap-6'>
            <div className='flex max-w-xl flex-col gap-3'>
              <h1 className='font-eightbitdragon text-3xl sm:text-5xl'>
                Library
              </h1>
              <p className='text-black/70'>
                Every record listeners have scanned and added, from around the
                world.
              </p>
              {stats.data && stats.data.records > 0 && (
                <p className='text-sm tabular-nums text-black/55'>
                  {stats.data.records.toLocaleString()}{" "}
                  {stats.data.records === 1 ? "record" : "records"} ·{" "}
                  {stats.data.finds.toLocaleString()}{" "}
                  {stats.data.finds === 1 ? "find" : "finds"}
                </p>
              )}
            </div>
            <div className='flex items-center gap-4'>
              {me.data?.user ? (
                <Link
                  href={
                    me.data.user.handle
                      ? `/@${me.data.user.handle}`
                      : "/account"
                  }
                  className='text-sm underline underline-offset-2'
                >
                  Your crate
                </Link>
              ) : me.data?.enabled ? (
                <Link
                  href='/sign-in'
                  className='text-sm underline underline-offset-2'
                >
                  Sign in
                </Link>
              ) : null}
              <Link
                href='/'
                className='flex items-center gap-2 rounded-full bg-black px-4 py-2.5 text-sm font-medium text-white transition-transform duration-120 active:scale-[0.97]'
              >
                <IoCameraOutline className='text-lg' />
                Scan a record
              </Link>
            </div>
          </header>

          <div className='flex flex-col gap-3'>
            <div className='flex gap-2' role='group' aria-label='Sort'>
              <Chip
                active={sort === "recent"}
                onClick={() => setSort("recent")}
              >
                Recent
              </Chip>
              <Chip active={sort === "most"} onClick={() => setSort("most")}>
                Most scanned
              </Chip>
            </div>
            {(facets.data?.genres.length ?? 0) > 0 && (
              <div
                className='-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0'
                role='group'
                aria-label='Genre'
              >
                {facets.data?.genres.map((g) => (
                  <Chip
                    key={g}
                    capitalize
                    active={genre === g}
                    onClick={() => setGenre(genre === g ? null : g)}
                  >
                    {g}
                  </Chip>
                ))}
              </div>
            )}
            {(facets.data?.decades.length ?? 0) > 1 && (
              <div
                className='-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:px-0'
                role='group'
                aria-label='Decade'
              >
                {facets.data?.decades.map((d) => (
                  <Chip
                    key={d}
                    active={decade === d}
                    onClick={() => setDecade(decade === d ? null : d)}
                  >
                    {`${d}s`}
                  </Chip>
                ))}
              </div>
            )}
          </div>

          {list.isLoading ? (
            <div className='flex justify-center py-20'>
              <Loader2 className='h-8 w-8 animate-spin' />
            </div>
          ) : list.isError ? (
            <p className='py-16 text-center text-black/60'>
              The library didn&apos;t load. Check your connection and refresh.
            </p>
          ) : items.length === 0 ? (
            <div className='flex flex-col items-center gap-3 py-16 text-center'>
              <p className='text-lg font-medium'>
                {filtered ? "Nothing here yet" : "The library is empty so far"}
              </p>
              <p className='max-w-sm text-black/60'>
                {filtered
                  ? "No one has added a record that fits these filters yet."
                  : "Scan a record, then tap Add to library to put the first one on the shelf."}
              </p>
              {filtered ? (
                <button
                  type='button'
                  className='text-sm underline underline-offset-2'
                  onClick={() => {
                    setGenre(null);
                    setDecade(null);
                  }}
                >
                  Clear filters
                </button>
              ) : (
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
                  <li key={item.album.id} className='min-w-0'>
                    <LibraryCard
                      title={item.album.title}
                      artist={item.album.artist}
                      year={item.album.releaseYear}
                      coverUrl={item.album.coverUrl || null}
                      count={item.count}
                      onOpen={() => {
                        setSelected(item.album);
                        setOpen(true);
                      }}
                    />
                  </li>
                ))}
              </ul>
              {list.hasNextPage && (
                <button
                  type='button'
                  onClick={() => void list.fetchNextPage()}
                  disabled={list.isFetchingNextPage}
                  className='mx-auto flex items-center gap-2 rounded-full border border-black/20 px-5 py-2 text-sm transition-colors hover:border-black disabled:opacity-60'
                >
                  {list.isFetchingNextPage && (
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

export default LibraryPage;
