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
    // The intent is for Google; NextAuth's state cookie does not say which
    // provider an attempt was started with.
    const linkTo = path[1] === "google" ? await readLinkIntent(req) : null;
    const res: Response = await NextAuth(req, context, authOptionsForRequest({ linkTo }));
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
