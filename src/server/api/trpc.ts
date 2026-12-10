// ** Third-Party Imports
import { initTRPC, TRPCError } from "@trpc/server";
import type { CreateNextContextOptions } from "@trpc/server/adapters/next";
import { fromNodeHeaders } from "better-auth/node";
import superjson from "superjson";
import { ZodError } from "zod";

// ** Custom Components, Hooks, Utils, etc.
import prisma from "@lib/prisma";

import type { Session } from "@/server/auth";

export const createTRPCContext = async (opts: CreateNextContextOptions) => {
  // Loaded here so routers (and their tests) don't need auth env at import.
  const { getAuth } = await import("@/server/auth");
  const auth = getAuth();
  const session: Session | null = auth
    ? await auth.api
        .getSession({ headers: fromNodeHeaders(opts.req.headers) })
        .catch(() => null)
    : null;

  return {
    prisma,
    session,
  };
};

const t = initTRPC.context<typeof createTRPCContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error }) {
    return {
      ...shape,
      data: {
        ...shape.data,
        zodError:
          error.cause instanceof ZodError ? error.cause.flatten() : null,
      },
    };
  },
});

export const createCallerFactory = t.createCallerFactory;

export const createTRPCRouter = t.router;

const timingMiddleware = t.middleware(async ({ next, path }) => {
  const start = Date.now();

  if (t._config.isDev) {
    const waitMs = Math.floor(Math.random() * 400) + 100;
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }

  const result = await next();

  const end = Date.now();
  console.log(`[TRPC] ${path} took ${end - start}ms to execute`);

  return result;
});

export const publicProcedure = t.procedure.use(timingMiddleware);

/** Signed-in only; `ctx.user` is the account. */
export const protectedProcedure = publicProcedure.use(({ ctx, next }) => {
  const user = ctx.session?.user;
  if (!user) {
    throw new TRPCError({ code: "UNAUTHORIZED", message: "Sign in first." });
  }
  return next({ ctx: { ...ctx, user } });
});
