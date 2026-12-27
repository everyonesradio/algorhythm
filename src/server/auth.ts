// ** Third-Party Imports
import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { emailOTP } from "better-auth/plugins/email-otp";

// ** Custom Components, Hooks, Utils, etc.
import prisma from "@lib/prisma";

import { env } from "@/env";
import {
  CODE_TTL_MINUTES,
  sendSignInCode,
} from "@/server/services/accounts/sign-in-email";

/**
 * Accounts for personal crates (docs/adr/0001-accounts-better-auth.md):
 * 6-digit email code sign-in only, sessions in MongoDB next to the library.
 */
const createAuth = (secret: string) =>
  betterAuth({
    appName: "algoRhythm",
    baseURL: env.NEXT_PUBLIC_BASE_URL,
    secret,
    database: prismaAdapter(prisma, { provider: "mongodb" }),
    session: {
      expiresIn: 60 * 60 * 24 * 60,
      updateAge: 60 * 60 * 24,
      // Every tRPC call reads the session; cache it in a signed cookie.
      cookieCache: { enabled: true, maxAge: 60 * 5 },
    },
    emailAndPassword: { enabled: false },
    // Prisma makes MongoDB ObjectIds (@default(auto())).
    advanced: { database: { generateId: false } },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: CODE_TTL_MINUTES * 60,
        // Three wrong tries burn the code; a new one needs a new email.
        allowedAttempts: 3,
        storeOTP: "hashed",
        // Sign-up and sign-in are the same step, so every address gets a code
        // and awaiting the send leaks nothing about who has an account.
        sendVerificationOTP: async ({ email, otp, type }) => {
          if (type !== "sign-in") return;
          await sendSignInCode(email, otp);
        },
      }),
    ],
  });

type Auth = ReturnType<typeof createAuth>;
let instance: Auth | undefined;

export const accountsEnabled = () => !!env.BETTER_AUTH_SECRET;

/** Null when BETTER_AUTH_SECRET isn't set: sign-in is off. */
export const getAuth = (): Auth | null => {
  if (!env.BETTER_AUTH_SECRET) return null;
  instance ??= createAuth(env.BETTER_AUTH_SECRET);
  return instance;
};

export type Session = Auth["$Infer"]["Session"];
