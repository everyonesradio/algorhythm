// ** React/Next.js Imports
import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import React from "react";

// ** Third-Party Imports
import { Loader2 } from "lucide-react";

// ** Icon Imports
import { IoArrowBack } from "react-icons/io5";

export const MBID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

type Props = {
  title: string;
  children: React.ReactNode;
};

// Cream page frame shared by the Explore pages.
const ExploreShell = ({ title, children }: Props) => {
  const router = useRouter();
  return (
    <>
      <Head>
        <title>{`${title} · Explore · algoRhythm`}</title>
        <meta name='robots' content='noindex' />
      </Head>
      <main className='min-h-dvh bg-[#f4f0e8] pb-16 text-[#111]'>
        <div className='mx-auto flex max-w-3xl flex-col gap-8 px-4 pt-14 sm:px-6'>
          <nav className='flex items-center justify-between'>
            <button
              type='button'
              onClick={() =>
                window.history.length > 1
                  ? router.back()
                  : void router.push("/library")
              }
              className='flex items-center gap-1.5 text-sm text-black/70 hover:text-black'
            >
              <IoArrowBack /> Back
            </button>
            <Link
              href='/library'
              className='text-sm text-black/70 hover:text-black'
            >
              Library
            </Link>
          </nav>
          {children}
        </div>
      </main>
    </>
  );
};

export const ExploreLoading = ({ label }: { label: string }) => (
  <div
    className='flex items-center gap-2 py-16 text-sm text-black/60'
    aria-live='polite'
  >
    <Loader2 className='h-4 w-4 animate-spin' />
    {label}
  </div>
);

export const ExploreError = ({
  notFound,
  onRetry,
}: {
  notFound: boolean;
  onRetry: () => void;
}) => (
  <div className='flex flex-col gap-3 py-16' role='alert'>
    <p className='font-semibold'>
      {notFound
        ? "We couldn't find that on MusicBrainz."
        : "Couldn't load this right now."}
    </p>
    {!notFound && (
      <button
        type='button'
        onClick={onRetry}
        className='self-start rounded-full border border-black/20 px-3 py-1.5 text-sm hover:border-black'
      >
        Try again
      </button>
    )}
  </div>
);

export default ExploreShell;
