// ** Custom Components, Hooks, Utils, etc.
import { createCallerFactory, createTRPCRouter } from "@/server/api/trpc";

import { crateRouter } from "./routers/crate";
import { exploreRouter } from "./routers/explore";
import { libraryRouter } from "./routers/library";
import { linksRouter } from "./routers/links";
import { vinylRouter } from "./routers/vinyl";
import { waitlistRouter } from "./routers/waitlist";

export const appRouter = createTRPCRouter({
  waitlist: waitlistRouter,
  vinyl: vinylRouter,
  links: linksRouter,
  library: libraryRouter,
  crate: crateRouter,
  explore: exploreRouter,
});

export type AppRouter = typeof appRouter;

export const createCaller = createCallerFactory(appRouter);
