/**
 * Finish catalog ingest jobs that didn't complete in the background.
 *
 *   npm run vinyl:worker                     # run every due job, then exit
 *   npm run vinyl:worker -- --artist-mbid <id> --name "Kendrick Lamar"
 *
 * Scans start ingest jobs themselves (see src/server/services/catalog). This
 * picks up anything that was cut short: a serverless timeout, a crashed
 * instance, or a failure worth retrying. Safe to run on a schedule.
 */
import "./lib/load-env";

import { PrismaClient } from "@prisma/client";
import { parseArgs } from "node:util";

import { serverRunnerDeps } from "@/server/services/catalog/background";
import {
  requestArtistCatalog,
  runDueJobs,
} from "@/server/services/catalog/queue";
import { dropOldScanVectors } from "@/server/services/vinyl/scan-log";

const { values } = parseArgs({
  options: {
    "artist-mbid": { type: "string" },
    name: { type: "string" },
  },
});

const prisma = new PrismaClient();
const deps = {
  ...serverRunnerDeps(prisma),
  log: (m: string) => console.log(m),
};

const main = async () => {
  if (values["artist-mbid"]) {
    await requestArtistCatalog(
      prisma,
      {
        mbid: values["artist-mbid"],
        name: values.name ?? values["artist-mbid"],
      },
      "cli"
    );
  }

  const { due, open, ran } = await runDueJobs(prisma, deps);
  console.log(`[worker] ran ${ran} of ${due} due (${open} open jobs)`);

  // Housekeeping: vectors of scans too old to confirm (see scan-log.ts).
  const dropped = await dropOldScanVectors(prisma);
  console.log(`[worker] dropped vectors from ${dropped} old scans`);
};

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => void prisma.$disconnect());
