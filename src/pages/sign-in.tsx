// ** React/Next.js Imports
import Head from "next/head";
import Link from "next/link";
import type React from "react";
import { useState } from "react";

// ** Third-Party Imports
import { Loader2 } from "lucide-react";

// ** Custom Components, Hooks, Utils, etc.
import { authClient } from "@/lib/auth/client";
import { api } from "@/utils/trpc";

type State =
  | { step: "form"; error?: string }
  | { step: "sending" }
  | { step: "sent"; email: string };

const SignInPage = () => {
  const me = api.crate.me.useQuery();
  const [email, setEmail] = useState("");
  const [state, setState] = useState<State>({ step: "form" });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const address = email.trim();
    setState({ step: "sending" });
    const { error } = await authClient.signIn.magicLink({
      email: address,
      callbackURL: "/account",
    });
    setState(
      error
        ? {
            step: "form",
            error: "That didn't send. Check the address and try again.",
          }
        : { step: "sent", email: address }
    );
  };

  return (
    <>
      <Head>
        <title>Sign in · algoRhythm</title>
        <meta name='robots' content='noindex' />
      </Head>
      <main className='min-h-dvh bg-[#f4f0e8] text-[#111]'>
        <div className='mx-auto flex max-w-md flex-col gap-6 px-4 pt-16 sm:pt-24'>
          <h1 className='font-eightbitdragon text-3xl sm:text-4xl'>
            Your crate
          </h1>

          {me.data && !me.data.enabled ? (
            <p className='text-black/70'>
              Accounts aren&apos;t open yet. Your finds are still saved to the{" "}
              <Link href='/library' className='underline underline-offset-2'>
                library
              </Link>
              .
            </p>
          ) : me.data?.user ? (
            <p className='text-black/70'>
              You&apos;re signed in as {me.data.user.email}.{" "}
              <Link href='/account' className='underline underline-offset-2'>
                Go to your account
              </Link>
              .
            </p>
          ) : state.step === "sent" ? (
            <div className='flex flex-col gap-3' role='status'>
              <p className='text-lg font-medium'>Check your email</p>
              <p className='text-black/70'>
                We sent a sign-in link to {state.email}. It works once and
                expires in 15 minutes.
              </p>
              <button
                type='button'
                onClick={() => setState({ step: "form" })}
                className='self-start text-sm underline underline-offset-2'
              >
                Use a different email
              </button>
            </div>
          ) : (
            <>
              <p className='text-black/70'>
                Sign in to keep every record you scan in one crate, on any
                phone, at your own page. No password: we email you a link.
              </p>
              <form
                onSubmit={(e) => void submit(e)}
                className='flex flex-col gap-3'
              >
                <label htmlFor='email' className='text-sm font-medium'>
                  Email
                </label>
                <input
                  id='email'
                  type='email'
                  required
                  autoComplete='email'
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-invalid={state.step === "form" && !!state.error}
                  aria-describedby={
                    state.step === "form" && state.error
                      ? "email-error"
                      : undefined
                  }
                  className='rounded-xl border border-black/20 bg-white px-4 py-3 outline-none focus-visible:ring-2 focus-visible:ring-black'
                />
                {state.step === "form" && state.error && (
                  <p id='email-error' className='text-sm text-[#a3261c]'>
                    {state.error}
                  </p>
                )}
                <button
                  type='submit'
                  disabled={state.step === "sending"}
                  className='flex items-center justify-center gap-2 rounded-full bg-black px-4 py-3 text-sm font-medium text-white transition-transform duration-120 active:scale-[0.97] disabled:opacity-60'
                >
                  {state.step === "sending" && (
                    <Loader2 className='h-4 w-4 animate-spin' />
                  )}
                  Email me a link
                </button>
              </form>
              <p className='text-xs text-black/50'>
                Records you&apos;ve already scanned on this phone move into your
                crate when you sign in. See our{" "}
                <Link href='/privacy' className='underline underline-offset-2'>
                  privacy policy
                </Link>
                .
              </p>
            </>
          )}
        </div>
      </main>
    </>
  );
};

export default SignInPage;
