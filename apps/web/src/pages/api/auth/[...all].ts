import type { NextApiRequest, NextApiResponse } from "next";
import { toNodeHandler } from "better-auth/node";

import { checkAuthHealth, getServerAuth } from "@subscriber.dev/auth/server";
import { createDrizzleClient } from "@subscriber.dev/db/client";

export const config = { api: { bodyParser: false } };

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  const db = createDrizzleClient();
  if (req.method === "GET" && req.url === "/api/auth/health") {
    res.setHeader("Cache-Control", "no-store");
    try {
      await checkAuthHealth(db);
      res.status(200).end();
    } catch {
      res.status(503).end();
    }
    return;
  }

  const auth = getServerAuth(db);
  return toNodeHandler(auth.handler)(req, res);
}
