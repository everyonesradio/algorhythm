// ** React/Next.js Imports
import type { NextApiRequest, NextApiResponse } from "next";

// ** Custom Components, Hooks, Utils, etc.
import prisma from "@lib/prisma";

import { env } from "@/env";
import { CrateError, crateCsv } from "@/server/services/accounts/crates";
import { albumPath } from "@/utils/album-path";

/** GET /api/crates/:handle/csv — a crate as a spreadsheet. Crates are public. */
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    res.status(405).end();
    return;
  }
  try {
    const { handle, csv } = await crateCsv(
      prisma,
      String(req.query.handle ?? ""),
      env.NEXT_PUBLIC_BASE_URL.replace(/\/$/, ""),
      albumPath
    );
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${handle}-crate.csv"`
    );
    res.setHeader("Cache-Control", "private, no-store");
    res.status(200).send(csv);
  } catch (err) {
    if (err instanceof CrateError && err.code === "not-found") {
      res.status(404).json({ error: err.message });
      return;
    }
    throw err;
  }
}
