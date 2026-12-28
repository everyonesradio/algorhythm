// ** React/Next.js Imports
import Link from "next/link";
import { type ReactNode, useCallback, useRef } from "react";

// ** Custom Components, Hooks, Utils, etc.
import { api } from "@/utils/trpc";

const STALE = 10 * 60 * 1000;

const Label = ({ children }: { children: ReactNode }) => (
  <h2 className='text-[11px] font-semibold uppercase tracking-[0.16em] text-black/50'>
    {children}
  </h2>
);

/**
 * Build the next page as soon as someone shows intent (hover, touch, focus),
 * so the tap opens instantly. Prefetches aren't visits: nothing is learned.
 */
export const useExplorePrefetch = () => {
  const utils = api.useUtils();
  const asked = useRef(new Set<string>());

  const person = useCallback(
    (mbid: string) => {
      const go = () => {
        if (asked.current.has(`p:${mbid}`)) return;
        asked.current.add(`p:${mbid}`);
        if (utils.explore.person.getData({ mbid })) return;
        void utils.explore.person
          .fetch({ mbid, prefetch: true }, { staleTime: STALE })
          .then((d) => utils.explore.person.setData({ mbid }, d))
          .catch(() => undefined);
      };
      return { onMouseEnter: go, onTouchStart: go, onFocus: go };
    },
    [utils]
  );

  const record = useCallback(
    (mbid: string) => {
      const go = () => {
        if (asked.current.has(`r:${mbid}`)) return;
        asked.current.add(`r:${mbid}`);
        if (utils.explore.record.getData({ mbid })) return;
        void utils.explore.record
          .fetch({ mbid, prefetch: true }, { staleTime: STALE })
          .then((d) => utils.explore.record.setData({ mbid }, d))
          .catch(() => undefined);
      };
      return { onMouseEnter: go, onTouchStart: go, onFocus: go };
    },
    [utils]
  );

  return { person, record };
};

type ArtistAvatar = { image: string; spotifyUrl: string } | null;

/** Spotify's full logo: required next to anything shown from Spotify. */
export const PhotosFromSpotify = () => (
  <span className='flex items-center gap-1.5 text-[11px] text-black/45'>
    Photos from
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img
      src='/images/spotify/full-logo-black.svg'
      alt='Spotify'
      width={70}
      height={19}
      className='h-auto w-[70px]'
    />
  </span>
);

/**
 * The artist's photo, uncropped with a small radius (Spotify's terms),
 * or their initial when we aren't sure who they are. A photo opens the
 * artist on Spotify: the link back Spotify's terms ask for.
 */
export const ArtistPhoto = ({
  name,
  avatar,
  size,
}: {
  name: string;
  avatar: ArtistAvatar;
  size: number;
}) =>
  avatar ? (
    <a
      href={avatar.spotifyUrl}
      target='_blank'
      rel='noreferrer'
      aria-label={`${name} on Spotify`}
      className='shrink-0 transition-transform duration-120 active:scale-[0.97]'
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={avatar.image}
        alt=''
        width={size}
        height={size}
        loading='lazy'
        style={{ width: size, height: size }}
        className='rounded-[4px] bg-black/5 object-contain'
      />
    </a>
  ) : (
    <span
      aria-hidden
      style={{ width: size, height: size, fontSize: size * 0.38 }}
      className='flex shrink-0 items-center justify-center rounded-[4px] bg-black font-eightbitdragon text-white'
    >
      {name.trim().charAt(0).toUpperCase()}
    </span>
  );

type TilePerson = {
  mbid: string;
  name: string;
  avatar: ArtistAvatar;
  detail?: string;
};

const PeopleGrid = ({
  title,
  people,
}: {
  title: string;
  people: TilePerson[];
}) => {
  const prefetch = useExplorePrefetch();
  return (
    <section className='flex flex-col gap-3'>
      <div className='flex items-center justify-between gap-3'>
        <Label>{title}</Label>
        {people.some((p) => p.avatar) && <PhotosFromSpotify />}
      </div>
      <ul className='grid grid-cols-3 gap-3'>
        {people.map((p) => (
          <li
            key={p.mbid}
            className='flex flex-col items-center gap-1.5 rounded-xl bg-white/70 p-3 text-center ring-1 ring-black/5'
          >
            {p.avatar ? (
              <ArtistPhoto name={p.name} avatar={p.avatar} size={64} />
            ) : (
              <Link
                href={`/explore/artist/${p.mbid}`}
                {...prefetch.person(p.mbid)}
                tabIndex={-1}
                aria-hidden
              >
                <ArtistPhoto name={p.name} avatar={null} size={64} />
              </Link>
            )}
            <Link
              href={`/explore/artist/${p.mbid}`}
              {...prefetch.person(p.mbid)}
              className='flex flex-col items-center gap-0.5 transition-transform duration-120 active:scale-[0.97]'
            >
              <span className='line-clamp-2 text-sm font-medium leading-tight'>
                {p.name}
              </span>
              {p.detail && (
                <span className='text-xs text-black/45'>{p.detail}</span>
              )}
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
};

/** Listeners also play: from ListenBrainz listening data. */
export const SimilarArtists = ({ artistMbid }: { artistMbid: string }) => {
  const similar = api.explore.similar.useQuery(
    { mbid: artistMbid },
    { staleTime: STALE, retry: false }
  );
  const artists = similar.data ?? [];
  if (!artists.length) return null;
  return <PeopleGrid title='Listeners also play' people={artists} />;
};

/** Records that share the most players with this one. */
export const DigNext = ({ mbid }: { mbid: string }) => {
  const next = api.explore.digNext.useQuery(
    { mbid },
    { staleTime: STALE, retry: false }
  );
  const prefetch = useExplorePrefetch();
  const records = next.data ?? [];
  if (!records.length) return null;
  return (
    <section className='flex flex-col gap-3'>
      <Label>Dig next</Label>
      <ul className='flex flex-col'>
        {records.map((r) => (
          <li key={r.mbid}>
            <Link
              href={`/explore/record/${r.mbid}`}
              {...prefetch.record(r.mbid)}
              className='-mx-2 flex items-center gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-black/5'
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={`https://coverartarchive.org/release-group/${r.mbid}/front-250`}
                alt=''
                loading='lazy'
                onError={(e) => (e.currentTarget.style.visibility = "hidden")}
                className='h-12 w-12 shrink-0 rounded bg-black/5 object-cover'
              />
              <span className='flex min-w-0 flex-col'>
                <span className='truncate font-medium'>{r.title}</span>
                <span className='truncate text-sm text-black/55'>
                  {r.artist}
                  {r.year ? ` · ${r.year}` : ""} · w/{" "}
                  {r.shared.slice(0, 2).join(", ")}
                  {r.shared.length > 2 ? ` +${r.shared.length - 2}` : ""}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
};

/** People who share the most records with this person. */
export const WorkedWith = ({ mbid }: { mbid: string }) => {
  const people = api.explore.workedWith.useQuery(
    { mbid },
    { staleTime: STALE, retry: false }
  );
  const list = (people.data ?? []).slice(0, 9);
  if (!list.length) return null;
  return (
    <PeopleGrid
      title='Often worked with'
      people={list.map((p) => ({
        ...p,
        detail: `${p.records} record${p.records === 1 ? "" : "s"}`,
      }))}
    />
  );
};
