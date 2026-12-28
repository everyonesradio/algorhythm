import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

export const env = createEnv({
  shared: {
    NEXT_PUBLIC_BASE_URL: z.string().url(),
  },

  server: {
    DATABASE_URL: z.string().url(),

    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),

    DISCOGS_TOKEN: z.string().optional(),
    // Vercel sends it to the ingest schedule; unset means the route refuses.
    CRON_SECRET: z.string().min(16).optional(),
    SPOTIFY_CLIENT_ID: z.string().optional(),
    SPOTIFY_CLIENT_SECRET: z.string().optional(),

    // Without these, signups are stored but no email goes out.
    SENDGRID_API_KEY: z.string().optional(),
    SENDGRID_FROM_EMAIL: z.string().email().optional(),
    SENDGRID_WAITLIST_TEMPLATE_ID: z.string().optional(),
    SENDGRID_UNSUBSCRIBE_GROUP_ID: z.string().regex(/^\d+$/).optional(),

    // Rotating this signs everyone out. Without it, sign-in is off.
    BETTER_AUTH_SECRET: z.string().min(32).optional(),
  },

  client: {},

  runtimeEnv: {
    DATABASE_URL: process.env.DATABASE_URL,
    NODE_ENV: process.env.NODE_ENV,
    NEXT_PUBLIC_BASE_URL: process.env.NEXT_PUBLIC_BASE_URL,
    DISCOGS_TOKEN: process.env.DISCOGS_TOKEN,
    CRON_SECRET: process.env.CRON_SECRET,
    SPOTIFY_CLIENT_ID: process.env.SPOTIFY_CLIENT_ID,
    SPOTIFY_CLIENT_SECRET: process.env.SPOTIFY_CLIENT_SECRET,
    SENDGRID_API_KEY: process.env.SENDGRID_API_KEY,
    SENDGRID_FROM_EMAIL: process.env.SENDGRID_FROM_EMAIL,
    SENDGRID_WAITLIST_TEMPLATE_ID: process.env.SENDGRID_WAITLIST_TEMPLATE_ID,
    SENDGRID_UNSUBSCRIBE_GROUP_ID: process.env.SENDGRID_UNSUBSCRIBE_GROUP_ID,
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
  },

  skipValidation: !!process.env.SKIP_ENV_VALIDATION,
  emptyStringAsUndefined: true,
});
