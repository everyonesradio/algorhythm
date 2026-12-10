// ** Third-Party Imports
import { TRPCError } from "@trpc/server";
import { z } from "zod";

// ** Custom Components, Hooks, Utils, etc.
import { albumSelect } from "@/server/api/album-select";
import {
  createTRPCRouter,
  protectedProcedure,
  publicProcedure,
} from "@/server/api/trpc";
import { accountsEnabled } from "@/server/auth";
import {
  claimDeviceFinds,
  crateByHandle,
  CrateError,
  follow,
  followingFeed,
  setHandle,
  unfollow,
} from "@/server/services/accounts/crates";

const handle = z.string().min(1).max(40);
const deviceKey = z.string().regex(/^[\w-]{20,100}$/);

const toTrpc = (err: unknown) => {
  if (!(err instanceof CrateError)) return err;
  const code =
    err.code === "not-found"
      ? "NOT_FOUND"
      : err.code === "handle-taken"
        ? "CONFLICT"
        : "BAD_REQUEST";
  return new TRPCError({ code, message: err.message, cause: err });
};

const run = async <T>(fn: () => Promise<T>) => {
  try {
    return await fn();
  } catch (err) {
    throw toTrpc(err);
  }
};

export const crateRouter = createTRPCRouter({
  /** Who's signed in, and their crate handle if they've picked one. */
  me: publicProcedure.query(async ({ ctx }) => {
    const user = ctx.session?.user;
    if (!user) return { enabled: accountsEnabled(), user: null };
    const crate = await ctx.prisma.crate.findUnique({
      where: { userId: user.id },
      select: { handle: true },
    });
    return {
      enabled: true,
      user: { email: user.email, handle: crate?.handle ?? null },
    };
  }),

  setHandle: protectedProcedure
    .input(z.object({ handle }))
    .mutation(({ ctx, input }) =>
      run(() => setHandle(ctx.prisma, ctx.user.id, input.handle))
    ),

  /** First sign-in on a device: move its anonymous finds into the crate. */
  claim: protectedProcedure
    .input(z.object({ deviceKey }))
    .mutation(({ ctx, input }) =>
      claimDeviceFinds(ctx.prisma, ctx.user.id, input.deviceKey)
    ),

  byHandle: publicProcedure
    .input(
      z.object({
        handle,
        cursor: z.number().int().min(0).max(10_000).nullish(),
        limit: z.number().int().min(1).max(48).default(24),
      })
    )
    .query(({ ctx, input }) =>
      run(() =>
        crateByHandle(
          ctx.prisma,
          {
            handle: input.handle,
            offset: input.cursor ?? 0,
            limit: input.limit,
            viewerId: ctx.session?.user.id,
          },
          albumSelect
        )
      )
    ),

  follow: protectedProcedure
    .input(z.object({ handle }))
    .mutation(({ ctx, input }) =>
      run(() => follow(ctx.prisma, ctx.user.id, input.handle))
    ),

  unfollow: protectedProcedure
    .input(z.object({ handle }))
    .mutation(({ ctx, input }) =>
      run(() => unfollow(ctx.prisma, ctx.user.id, input.handle))
    ),

  feed: protectedProcedure.query(({ ctx }) =>
    followingFeed(ctx.prisma, ctx.user.id, 48, albumSelect)
  ),
});
