// ** React/Next.js Imports
import { type ReactNode, useState } from "react";

// ** Custom Components, Hooks, Utils, etc.
import type {
  Reading,
  SongExploderEpisode,
  WikipediaStory,
} from "@/server/services/explore/story";

// ** Third-Party Imports
import { IoArrowForward, IoInformationCircleOutline } from "react-icons/io5";

const Label = ({ children }: { children: ReactNode }) => (
  <h2 className='text-[11px] font-semibold uppercase tracking-[0.16em] text-black/50'>
    {children}
  </h2>
);

// Everything here leaves the app: never pass referrer or window access.
const OUT = { target: "_blank", rel: "noopener noreferrer" } as const;

const PREVIEW_BLOCKS = 2;

export const StorySection = ({ story }: { story: WikipediaStory }) => {
  const [open, setOpen] = useState(false);
  const [showSource, setShowSource] = useState(false);
  const total = story.sections.reduce((n, s) => n + s.blocks.length, 0);
  // Only the first couple of paragraphs until asked: a wall of text on a phone.
  const sections = open
    ? story.sections
    : story.sections.reduce<{ shown: number; out: WikipediaStory["sections"] }>(
        (acc, sec) => {
          const room = PREVIEW_BLOCKS - acc.shown;
          if (room <= 0) return acc;
          const blocks = sec.blocks.slice(0, room);
          return {
            shown: acc.shown + blocks.length,
            out: [...acc.out, { ...sec, blocks }],
          };
        },
        { shown: 0, out: [] }
      ).out;
  return (
    <section className='flex flex-col gap-3'>
      <div className='flex items-center justify-between'>
        <Label>The story</Label>
        {/* The licence needs a credit; it lives here, out of the way. */}
        <button
          type='button'
          aria-label='Where this text comes from'
          aria-expanded={showSource}
          onClick={() => setShowSource((v) => !v)}
          className='-m-2 p-2 text-black/35 hover:text-black/60'
        >
          <IoInformationCircleOutline className='h-4 w-4' />
        </button>
      </div>
      {showSource && (
        <p className='rounded-xl bg-black/5 px-3 py-2 text-xs text-black/60'>
          Text adapted from the{" "}
          <a href={story.url} {...OUT} className='underline underline-offset-2'>
            Wikipedia article
          </a>{" "}
          under{" "}
          <a
            href='https://creativecommons.org/licenses/by-sa/4.0/'
            {...OUT}
            className='underline underline-offset-2'
          >
            CC BY-SA 4.0
          </a>
          .
        </p>
      )}
      {sections.map((s, i) => (
        <div key={s.heading} className='flex flex-col gap-3'>
          {sections.length > 1 && i > 0 && (
            <h3 className='text-sm font-semibold'>{s.heading}</h3>
          )}
          {s.blocks.map((b, j) =>
            b.kind === "quote" ? (
              <blockquote
                key={j}
                className='border-l-2 border-black pl-4 leading-relaxed text-black/75'
              >
                &ldquo;{b.text}&rdquo;
                {b.cite && (
                  <span className='mt-1 block text-sm text-black/50'>
                    {b.cite}
                  </span>
                )}
              </blockquote>
            ) : (
              <p key={j} className='leading-relaxed'>
                {b.text}
              </p>
            )
          )}
        </div>
      ))}
      {!open && total > PREVIEW_BLOCKS && (
        <button
          type='button'
          onClick={() => setOpen(true)}
          className='self-start rounded-full border border-black/20 px-4 py-2 text-sm font-medium transition-transform duration-120 active:scale-[0.97]'
        >
          Keep reading
        </button>
      )}
    </section>
  );
};

export const SongExploderCard = ({
  episode,
}: {
  episode: SongExploderEpisode;
}) => (
  <section className='flex flex-col gap-3'>
    <Label>Hear it taken apart</Label>
    <a
      href={episode.url}
      {...OUT}
      className='flex flex-col gap-3 rounded-2xl bg-black p-5 text-white transition-transform duration-150 active:scale-[0.99]'
    >
      <span className='text-xs font-semibold uppercase tracking-[0.16em] text-white/60'>
        Song Exploder
        {episode.episode ? ` · Episode ${episode.episode}` : ""}
      </span>
      <span className='text-lg font-semibold leading-snug'>
        {episode.song
          ? `${episode.artist} take apart “${episode.song}”, piece by piece`
          : `${episode.artist} take apart one of their songs, piece by piece`}
      </span>
      <span className='text-sm text-white/70'>
        {episode.onRecord ? "On this record. " : ""}Hear how it was made, from
        the people who made it.
      </span>
      <span className='self-start rounded-full bg-white px-4 py-2 text-sm font-semibold text-black'>
        Listen on Song Exploder →
      </span>
    </a>
  </section>
);

export const ReadMore = ({ reading }: { reading: Reading[] }) => (
  <section className='flex flex-col gap-3'>
    <Label>Read more</Label>
    <ul className='flex flex-col divide-y divide-black/10 rounded-2xl bg-white/70 ring-1 ring-black/5'>
      {reading.map((r) => (
        <li key={r.url}>
          <a
            href={r.url}
            {...OUT}
            className='flex items-center justify-between gap-3 px-4 py-3 hover:bg-black/[0.03]'
          >
            <span className='flex min-w-0 flex-col'>
              <span className='text-xs font-semibold uppercase tracking-wide text-black/50'>
                {r.publication}
              </span>
              <span className='truncate font-medium'>{r.title}</span>
            </span>
            <IoArrowForward className='shrink-0 text-black/40' />
          </a>
        </li>
      ))}
    </ul>
  </section>
);
