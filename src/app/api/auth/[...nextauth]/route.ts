import NextAuth from "next-auth";
import type { NextRequest } from "next/server";
import { authOptionsForRequest, getSession } from "@/lib/auth";
import {
  clearLinkIntent,
  readLinkIntent,
  rememberLinkIntent,
  startsClassroomConnection,
} from "@/lib/link-intent";

async function handler(req: NextRequest, context: { params: { nextauth: string[] } }) {
  const path = context.params.nextauth;
  if (path[0] === "callback") {
    const options = authOptionsForRequest({ linkTo: await readLinkIntent(req) });
    const res: Response = await NextAuth(req, context, options);
    clearLinkIntent(req, res);
    return res;
  }
  const res: Response = await NextAuth(req, context, authOptionsForRequest());
  if (startsClassroomConnection(req, path)) {
    await rememberLinkIntent(res, await getSession());
  }
  return res;
}

export { handler as GET, handler as POST };
