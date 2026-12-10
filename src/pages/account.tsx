// ** React/Next.js Imports
import Head from "next/head";
import Link from "next/link";
import { useRouter } from "next/router";
import React, { useEffect, useRef, useState } from "react";

// ** Third-Party Imports
import { Loader2 } from "lucide-react";

// ** Custom Components, Hooks, Utils, etc.
import { getDeviceKey } from "@/hooks/use-device-key";
import { authClient } from "@/lib/auth/client";
import { api } from "@/utils/trpc";

const HandleForm = ({ current }: { current: string | null }) => {
  const utils = api.useUtils();
  const [value, setValue] = useState(current ?? "");
  const save = api.crate.setHandle.useMutation({
    onSuccess: () => void utils.crate.me.invalidate(),
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate({ handle: value });
      }}
      className='flex flex-col gap-2'
    >
      <label htmlFor='handle' className='text-sm font-medium'>
        {current ? "Your handle" : "Pick a handle for your crate page"}
      </label>
      <div className='flex gap-2'>
        <div className='flex flex-1 items-center rounded-xl border border-black/20 bg-white px-3 focus-within:ring-2 focus-within:ring-black'>
          <span className='text-black/45'>@</span>
          <input
            id='handle'
            required
            autoCapitalize='none'
            autoCorrect='off'
            spellCheck={false}
            maxLength={30}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            aria-invalid={save.isError}
            aria-describedby='handle-help'
            className='w-full bg-transparent py-3 pl-0.5 outline-none'
          />
        </div>
        <button
          type='submit'
          disabled={save.isPending || value.trim().toLowerCase() === current}
          className='flex items-center gap-2 rounded-full bg-black px-5 text-sm font-medium text-white transition-transform duration-120 active:scale-[0.97] disabled:opacity-50'
        >
          {save.isPending && <Loader2 className='h-4 w-4 animate-spin' />}
          Save
        </button>
      </div>
      <p
        id='handle-help'
        className={`text-sm ${save.isError ? "text-[#a3261c]" : "text-black/55"}`}
        aria-live='polite'
      >
        {save.isError
          ? save.error.message
          : "Your crate is public at this address. You can change it later; the old address stops working."}
      </p>
    </form>
  );
};

const AccountPage = () => {
  const router = useRouter();
  const me = api.crate.me.useQuery();
  const claim = api.crate.claim.useMutation();
  const feed = api.crate.feed.useQuery(undefined, {
    enabled: !!me.data?.user,
  });
  const claimed = useRef(false);
  const [signingOut, setSigningOut] = useState(false);

  // Each visit, move any anonymous finds from this phone into the crate.
  const signedIn = !!me.data?.user;
  useEffect(() => {
    if (!signedIn || claimed.current) return;
    claimed.current = true;
    claim.mutate({ deviceKey: getDeviceKey() });
  }, [signedIn, claim]);

  useEffect(() => {
    if (me.data && !me.data.user) void router.replace("/sign-in");
  }, [me.data, router]);

  const user = me.data?.user;
  const moved = claim.data?.claimed ?? 0;

  return (
    <>
      <Head>
        <title>Account · algoRhythm</title>
        <meta name='robots' content='noindex' />
      </Head>
      <main className='min-h-dvh bg-[#f4f0e8] pb-16 text-[#111]'>
        <div className='mx-auto flex max-w-xl flex-col gap-10 px-4 pt-14 sm:pt-20'>
          {!user ? (
            <div className='flex justify-center py-20'>
              <Loader2 className='h-8 w-8 animate-spin' />
            </div>
          ) : (
            <>
              <header className='flex flex-col gap-2'>
                <h1 className='font-eightbitdragon text-3xl sm:text-4xl'>
                  Your crate
                </h1>
                <p className='text-black/60'>Signed in as {user.email}</p>
                {moved > 0 && (
                  <p role='status' className='text-black/80'>
                    Moved {moved} {moved === 1 ? "record" : "records"} from this
                    phone into your crate.
                  </p>
                )}
              </header>

              <HandleForm key={user.handle ?? ""} current={user.handle} />

              {user.handle && (
                <div className='flex flex-wrap gap-3'>
                  <Link
                    href={`/@${user.handle}`}
                    className='rounded-full bg-black px-4 py-2.5 text-sm font-medium text-white'
                  >
                    Open your crate
                  </Link>
                  <a
                    href={`/api/crates/${user.handle}/csv`}
                    className='rounded-full border border-black/20 px-4 py-2.5 text-sm transition-colors hover:border-black'
                  >
                    Download CSV
                  </a>
                </div>
              )}

              <section className='flex flex-col gap-3'>
                <h2 className='text-lg font-semibold'>Following</h2>
                {feed.data && feed.data.crates.length > 0 ? (
                  <>
                    <p className='text-sm text-black/60'>
                      {feed.data.crates.map((h, i) => (
                        <React.Fragment key={h}>
                          {i > 0 && ", "}
                          <Link
                            href={`/@${h}`}
                            className='underline underline-offset-2'
                          >
                            @{h}
                          </Link>
                        </React.Fragment>
                      ))}
                    </p>
                    <ul className='flex flex-col divide-y divide-black/10'>
                      {feed.data.items.map((item) => (
                        <li
                          key={item.entryId}
                          className='flex items-center gap-3 py-2.5'
                        >
                          {item.album.coverUrl && (
                            // eslint-disable-next-line @next/next/no-img-element -- covers come from several CDNs
                            <img
                              src={item.album.coverUrl}
                              alt=''
                              loading='lazy'
                              className='h-10 w-10 rounded-[3px] object-cover'
                            />
                          )}
                          <div className='min-w-0 flex-1 text-sm'>
                            <p className='truncate font-medium'>
                              {item.album.title}
                            </p>
                            <p className='truncate text-black/55'>
                              {item.album.artist}
                            </p>
                          </div>
                          <Link
                            href={`/@${item.handle}`}
                            className='shrink-0 text-xs text-black/55 underline underline-offset-2'
                          >
                            @{item.handle}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </>
                ) : (
                  <p className='text-sm text-black/60'>
                    Follow diggers from their crate page to see what they find.
                  </p>
                )}
              </section>

              <button
                type='button'
                disabled={signingOut}
                onClick={() => {
                  setSigningOut(true);
                  void authClient.signOut().then(() => router.push("/library"));
                }}
                className='self-start text-sm text-black/60 underline underline-offset-2'
              >
                Sign out
              </button>
            </>
          )}
        </div>
      </main>
    </>
  );
};

export default AccountPage;
