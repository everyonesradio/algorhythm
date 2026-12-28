import type { NextApiRequest, NextApiResponse } from "next";

import { toNodeHandler } from "better-auth/node";

import { getAuth } from "@/server/auth";

// Better Auth reads the raw body itself.
export const config = { api: { bodyParser: false } };

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse
) {
  const auth = getAuth();
  if (!auth) {
    res.status(404).json({ error: "Accounts aren't switched on yet." });
    return;
  }
  await toNodeHandler(auth.handler)(req, res);
}
