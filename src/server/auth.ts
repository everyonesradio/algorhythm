import { betterAuth } from "better-auth";
import { prismaAdapter } from "better-auth/adapters/prisma";
import { emailOTP } from "better-auth/plugins/email-otp";

import prisma from "@lib/prisma";

import { env } from "@/env";
import {
  CODE_TTL_MINUTES,
  sendSignInCode,
} from "@/server/services/accounts/sign-in-email";

// See docs/adr/0001-accounts-better-auth.md. Every address gets a code, so
// sending one never reveals who has an account.
const createAuth = (secret: string) =>
  betterAuth({
    appName: "algoRhythm",
    baseURL: env.NEXT_PUBLIC_BASE_URL,
    secret,
    database: prismaAdapter(prisma, { provider: "mongodb" }),
    session: {
      expiresIn: 60 * 60 * 24 * 60,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: true, maxAge: 60 * 5 },
    },
    emailAndPassword: { enabled: false },
    advanced: { database: { generateId: false } },
    plugins: [
      emailOTP({
        otpLength: 6,
        expiresIn: CODE_TTL_MINUTES * 60,
        allowedAttempts: 3,
        storeOTP: "hashed",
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
