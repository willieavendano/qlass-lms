import { SystemRole } from "@prisma/client";
import type { Session } from "next-auth";
import { decode, encode } from "next-auth/jwt";
import { createHash } from "node:crypto";
import type { NextRequest } from "next/server";
import { requestsClassroom } from "@/lib/account-linking";

/**
 * NextAuth links a new identity to whoever is signed in when the provider
 * returns. Only "Connect Google Classroom" should do that, so its start request
 * leaves this cookie, naming the user and the one sign-in attempt it is for.
 * Without a matching cookie the callback ignores the session.
 */
const COOKIE = "qlass.link-intent";
const MAX_AGE = 15 * 60; // as long as NextAuth's own state cookie
const STATE = /^((?:__Secure-)?next-auth\.state)=([^;]+)/;

// As NextAuth resolves it. Encoding throws if this is empty.
const secret = () => process.env.NEXTAUTH_SECRET ?? process.env.AUTH_SECRET ?? "";
const digest = (state: string) => createHash("sha256").update(state).digest("hex");

function setCookie(res: Response, value: string, maxAge: number, secure: boolean) {
  res.headers.append(
    "Set-Cookie",
    `${COOKIE}=${value}; Path=/api/auth; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`
  );
}

/** Whether this request is a staff member starting a Classroom connection. */
export function startsClassroomConnection(
  req: NextRequest,
  [action, provider]: string[]
): boolean {
  return (
    req.method === "POST" &&
    action === "signin" &&
    provider === "google" &&
    requestsClassroom(req.nextUrl.searchParams.get("scope"))
  );
}

/** Record the intent, once NextAuth has accepted the start request. */
export async function rememberLinkIntent(res: Response, session: Session | null) {
  const role = session?.user.systemRole;
  if (!session || (role !== SystemRole.TEACHER && role !== SystemRole.ADMIN)) return;
  const state = res.headers.getSetCookie().map((c) => c.match(STATE)).find(Boolean);
  if (!state) return;
  const token = { id: session.user.id, state: digest(decodeURIComponent(state[2])) };
  const value = await encode({
    token: token as never,
    secret: secret(),
    salt: COOKIE,
    maxAge: MAX_AGE,
  });
  setCookie(res, value, MAX_AGE, state[1].startsWith("__Secure-"));
}

/** The user this callback may link to, or null. */
export async function readLinkIntent(req: NextRequest): Promise<string | null> {
  const state =
    req.cookies.get("__Secure-next-auth.state") ?? req.cookies.get("next-auth.state");
  const token = req.cookies.get(COOKIE)?.value;
  if (!token || !state) return null;
  const intent = await decode({ token, secret: secret(), salt: COOKIE }).catch(() => null);
  return intent?.state === digest(state.value) ? intent.id : null;
}

export function clearLinkIntent(req: NextRequest, res: Response) {
  if (req.cookies.has(COOKIE)) setCookie(res, "", 0, req.nextUrl.protocol === "https:");
}
