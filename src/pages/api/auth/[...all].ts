// ** React/Next.js Imports
import type { NextApiRequest, NextApiResponse } from "next";

// ** Third-Party Imports
import { toNodeHandler } from "better-auth/node";

// ** Custom Components, Hooks, Utils, etc.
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
