// ** React/Next.js Imports
import Link from "next/link";
import React from "react";

// ** Custom Components, Hooks, Utils, etc.
import { useExplorePrefetch } from "@/components/explore-discovery";
import type { RecordCredits } from "@/server/services/explore/credits";

type Props = {
  credits: RecordCredits;
  // MusicBrainz release group, for the "add credits" link.
  mbid: string;
};

const ROLE_LIMIT = 4;

const roleLine = (roles: string[]) =>
  roles.length > ROLE_LIMIT
    ? `${roles.slice(0, ROLE_LIMIT).join(", ")} +${roles.length - ROLE_LIMIT}`
    : roles.join(", ");

const ExploreCredits = ({ credits, mbid }: Props) => {
  const prefetch = useExplorePrefetch();
  const empty =
    !credits.groups.length && !credits.places.length && !credits.labels.length;

  if (empty) {
    return (
      <section className='flex flex-col gap-2 rounded-2xl bg-white/70 p-5 ring-1 ring-black/5'>
        <h2 className='font-semibold'>No credits yet</h2>
        <p className='text-sm text-black/65'>
          Nobody has added who made this record to MusicBrainz yet. Know who
          produced it or played on it? Add them and they&apos;ll show up here.
        </p>
        <a
          href={`https://musicbrainz.org/release-group/${mbid}`}
          target='_blank'
          rel='noreferrer'
          className='self-start text-sm font-medium underline underline-offset-4'
        >
          Add credits on MusicBrainz
        </a>
      </section>
    );
  }

  return (
    <section className='flex flex-col gap-6'>
      {credits.groups.map((g) => (
        <div key={g.label} className='flex flex-col gap-2'>
          <h2 className='text-[11px] font-semibold uppercase tracking-[0.16em] text-black/50'>
            {g.label}
          </h2>
          <ul className='flex flex-col'>
            {g.people.map((p) => (
              <li key={p.mbid}>
                <Link
                  href={`/explore/artist/${p.mbid}`}
                  {...prefetch.person(p.mbid)}
                  className='-mx-2 flex items-baseline justify-between gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-black/5'
                >
                  <span className='font-medium'>{p.name}</span>
                  {g.label !== "Produced by" && (
                    <span className='truncate text-right text-sm text-black/55'>
                      {roleLine(p.roles)}
                    </span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}

      {(credits.places.length > 0 || credits.labels.length > 0) && (
        <div className='flex flex-col gap-2'>
          <h2 className='text-[11px] font-semibold uppercase tracking-[0.16em] text-black/50'>
            Where & who released it
          </h2>
          <ul className='flex flex-col gap-1 text-sm'>
            {credits.places.map((p) => (
              <li key={p.mbid}>
                <span className='font-medium'>{p.name}</span>
                <span className='text-black/55'> · {p.roles.join(", ")}</span>
              </li>
            ))}
            {credits.labels.map((l) => (
              <li key={l.mbid}>
                <span className='font-medium'>{l.name}</span>
                <span className='text-black/55'> · Label</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className='text-xs text-black/45'>
        Credits from{" "}
        <a
          href={
            credits.releaseId
              ? `https://musicbrainz.org/release/${credits.releaseId}`
              : `https://musicbrainz.org/release-group/${mbid}`
          }
          target='_blank'
          rel='noreferrer'
          className='underline underline-offset-2'
        >
          MusicBrainz
        </a>
        . Something missing? You can add it there.
      </p>
    </section>
  );
};

export default ExploreCredits;
