import { waitUntil } from "@vercel/functions";
import { z } from "zod";

import { env } from "@/env";
import { createTRPCRouter, publicProcedure } from "@/server/api/trpc";
import {
  sendgridConfigured,
  sendWaitlistWelcome,
} from "@/server/services/waitlist/sendgrid";
import { signup } from "@/server/services/waitlist/waitlist";
import { logger } from "@/utils/logger";

const ANSWER = { message: "Added to waitlist!" };

export const waitlistRouter = createTRPCRouter({
  add: publicProcedure
    .input(
      z.object({
        email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
        hp: z.string().max(200).optional(),
      })
    )
    .mutation(({ ctx, input }) => {
      if (input.hp) return ANSWER;
      waitUntil(
        signup(
          ctx.prisma,
          { email: input.email, source: "landing" },
          {
            sendWelcome: async (to) => {
              if (!sendgridConfigured() && env.NODE_ENV !== "production") {
                logger.warn(
                  "waitlist: SendGrid not configured, no welcome email"
                );
                return;
              }
              await sendWaitlistWelcome(to);
            },
          }
        ).catch((err: unknown) =>
          logger.error({ err }, "waitlist: signup failed")
        )
      );
      return ANSWER;
    }),
});
