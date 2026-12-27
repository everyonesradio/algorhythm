// ** React/Next.js Imports
import Head from "next/head";
import Link from "next/link";
import type React from "react";
import { useEffect, useState } from "react";

// ** Third-Party Imports
import { Loader2 } from "lucide-react";

// ** Custom Components, Hooks, Utils, etc.
import { authClient } from "@/lib/auth/client";
import { api } from "@/utils/trpc";

type State =
  | { step: "form"; error?: string }
  | { step: "sending" }
  | { step: "code"; email: string; error?: string; resent?: boolean }
  | { step: "verifying"; email: string };

const CODE_LENGTH = 6;
const RESEND_AFTER_S = 30;

const codeError = (code?: string) =>
  code === "OTP_EXPIRED"
    ? "That code has expired. Send a new one."
    : code === "TOO_MANY_ATTEMPTS"
      ? "Too many tries. Send a new code."
      : "That code didn't match. Check the email and try again.";

const SignInPage = () => {
  const me = api.crate.me.useQuery();
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [state, setState] = useState<State>({ step: "form" });
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const send = async (address: string) => {
    const { error } = await authClient.emailOtp.sendVerificationOtp({
      email: address,
      type: "sign-in",
    });
    if (!error) setResendIn(RESEND_AFTER_S);
    return !error;
  };

  const submitEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    const address = email.trim();
    setState({ step: "sending" });
    const ok = await send(address);
    setCode("");
    setState(
      ok
        ? { step: "code", email: address }
        : {
            step: "form",
            error: "That didn't send. Check the address and try again.",
          }
    );
  };

  const verify = async (address: string, value: string) => {
    setState({ step: "verifying", email: address });
    const { error } = await authClient.signIn.emailOtp({
      email: address,
      otp: value,
    });
    if (error) {
      setCode("");
      setState({ step: "code", email: address, error: codeError(error.code) });
      return;
    }
    // A full load, like the old email link: client caches still say "signed
    // out" and would bounce /account straight back here. The account page
    // then moves this phone's finds into the crate.
    window.location.assign("/account");
  };

  const resend = async (address: string) => {
    setCode("");
    const ok = await send(address);
    setState({
      step: "code",
      email: address,
      ...(ok
        ? { resent: true }
        : { error: "That didn't send. Try again in a minute." }),
    });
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
          ) : state.step === "code" || state.step === "verifying" ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (code.length === CODE_LENGTH) void verify(state.email, code);
              }}
              className='flex flex-col gap-3'
            >
              <p className='text-lg font-medium'>Check your email</p>
              <p className='text-black/70'>
                We sent a 6-digit code to {state.email}. It expires in 10
                minutes.
              </p>
              <label htmlFor='code' className='text-sm font-medium'>
                Code
              </label>
              <input
                id='code'
                autoFocus
                inputMode='numeric'
                autoComplete='one-time-code'
                pattern='[0-9]*'
                maxLength={CODE_LENGTH}
                value={code}
                disabled={state.step === "verifying"}
                onChange={(e) => {
                  const digits = e.target.value
                    .replace(/\D/g, "")
                    .slice(0, CODE_LENGTH);
                  setCode(digits);
                  // Paste or autofill fills all six: go straight in.
                  if (digits.length === CODE_LENGTH)
                    void verify(state.email, digits);
                }}
                aria-invalid={state.step === "code" && !!state.error}
                aria-describedby={
                  state.step === "code" && state.error
                    ? "code-error"
                    : undefined
                }
                className='rounded-xl border border-black/20 bg-white px-4 py-3 text-center font-mono text-2xl tracking-[0.5em] outline-none focus-visible:ring-2 focus-visible:ring-black disabled:opacity-60'
              />
              {state.step === "code" && state.error && (
                <p
                  id='code-error'
                  role='alert'
                  className='text-sm text-[#a3261c]'
                >
                  {state.error}
                </p>
              )}
              {state.step === "code" && state.resent && !state.error && (
                <p role='status' className='text-sm text-black/60'>
                  New code sent.
                </p>
              )}
              <button
                type='submit'
                disabled={
                  state.step === "verifying" || code.length !== CODE_LENGTH
                }
                className='flex items-center justify-center gap-2 rounded-full bg-black px-4 py-3 text-sm font-medium text-white transition-transform duration-120 active:scale-[0.97] disabled:opacity-60'
              >
                {state.step === "verifying" && (
                  <Loader2 className='h-4 w-4 animate-spin' />
                )}
                Sign in
              </button>
              <div className='flex items-center justify-between text-sm'>
                <button
                  type='button'
                  disabled={resendIn > 0 || state.step === "verifying"}
                  onClick={() => void resend(state.email)}
                  className='underline underline-offset-2 disabled:no-underline disabled:opacity-50'
                >
                  {resendIn > 0
                    ? `Send a new code in ${resendIn}s`
                    : "Send a new code"}
                </button>
                <button
                  type='button'
                  onClick={() => {
                    setCode("");
                    setState({ step: "form" });
                  }}
                  className='underline underline-offset-2'
                >
                  Use a different email
                </button>
              </div>
            </form>
          ) : (
            <>
              <p className='text-black/70'>
                Sign in to keep every record you scan in one crate, on any
                phone, at your own page. No password: we email you a 6-digit
                code.
              </p>
              <form
                onSubmit={(e) => void submitEmail(e)}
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
                  Email me a code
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
