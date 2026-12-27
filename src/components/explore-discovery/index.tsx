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

const Avatar = ({ name }: { name: string }) => (
  <span
    aria-hidden
    className='flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-black font-eightbitdragon text-lg text-white'
  >
    {name.trim().charAt(0).toUpperCase()}
  </span>
);

/** Listeners also play: from ListenBrainz listening data. */
export const SimilarArtists = ({ artistMbid }: { artistMbid: string }) => {
  const similar = api.explore.similar.useQuery(
    { mbid: artistMbid },
    { staleTime: STALE, retry: false }
  );
  const prefetch = useExplorePrefetch();
  const artists = similar.data?.slice(0, 6) ?? [];
  if (!artists.length) return null;
  return (
    <section className='flex flex-col gap-3'>
      <Label>Listeners also play</Label>
      <ul className='grid grid-cols-3 gap-3'>
        {artists.map((a) => (
          <li key={a.mbid}>
            <Link
              href={`/explore/artist/${a.mbid}`}
              {...prefetch.person(a.mbid)}
              className='flex h-full flex-col items-center gap-2 rounded-xl bg-white/70 p-3 text-center ring-1 ring-black/5 transition-transform duration-120 active:scale-[0.97]'
            >
              <Avatar name={a.name} />
              <span className='line-clamp-2 text-sm font-medium leading-tight'>
                {a.name}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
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
  const prefetch = useExplorePrefetch();
  const list = people.data ?? [];
  if (!list.length) return null;
  return (
    <section className='flex flex-col gap-3'>
      <Label>Often worked with</Label>
      <ul className='flex flex-wrap gap-2'>
        {list.map((p) => (
          <li key={p.mbid}>
            <Link
              href={`/explore/artist/${p.mbid}`}
              {...prefetch.person(p.mbid)}
              className='flex items-center gap-1.5 rounded-full border border-black/20 bg-white px-3 py-1.5 text-sm transition-transform duration-120 active:scale-[0.97]'
            >
              {p.name}
              <span className='text-black/40'>{p.records}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
};
