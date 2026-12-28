import type { NextApiRequest, NextApiResponse } from "next";

import prisma from "@lib/prisma";

import {
  JOB_BUDGET_MS,
  serverRunnerDeps,
} from "@/server/services/catalog/background";
import { runDueJobs } from "@/server/services/catalog/queue";
import { logger } from "@/utils/logger";

/**
 * Vercel Schedule (every 15 minutes): finish catalog jobs that were paused
 * at their time budget, cut off, or are due a retry. Scans first.
 *
 * Public route, so it requires `Authorization: Bearer $CRON_SECRET`, which
 * Vercel sends. No secret configured means nobody can run it.
 */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 16) {
    return res.status(503).json({ error: "not configured" });
  }
  if (req.headers.authorization !== `Bearer ${secret}`) {
    return res.status(401).json({ error: "unauthorized" });
  }
  const result = await runDueJobs(prisma, {
    ...serverRunnerDeps(prisma),
    deadline: Date.now() + JOB_BUDGET_MS,
    log: (m) => logger.info(m),
  });
  logger.info(`[schedule] ingest ${JSON.stringify(result)}`);
  return res.status(200).json(result);
}

export const config = { maxDuration: 300 };
