import { NextAuthOptions, getServerSession } from "next-auth";
import { PrismaAdapter } from "@auth/prisma-adapter";
import GoogleProvider from "next-auth/providers/google";
import GitHubProvider from "next-auth/providers/github";
import CredentialsProvider from "next-auth/providers/credentials";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/db";
import { rateLimit } from "@/lib/ratelimit";
import { SystemRole } from "@prisma/client";
import type { JWT } from "next-auth/jwt";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      email: string;
      name?: string | null;
      image?: string | null;
      systemRole: SystemRole;
    };
  }
  interface User {
    systemRole: SystemRole;
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    id: string;
    systemRole: SystemRole;
  }
}

export const authOptions: NextAuthOptions = {
  adapter: PrismaAdapter(prisma) as NextAuthOptions["adapter"],
  session: { strategy: "jwt" },
  pages: {
    signIn: "/login",
    error: "/login",
  },
  providers: [
    ...(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET
      ? [
          GoogleProvider({
            clientId: process.env.GOOGLE_CLIENT_ID,
            clientSecret: process.env.GOOGLE_CLIENT_SECRET,
            // Request offline access so Google issues a refresh_token, which the
            // Classroom import relies on for long-lived API access. Classroom/Drive
            // scopes are NOT requested here — they are granted on demand via an
            // incremental "Connect Google Classroom" sign-in (see src/lib/google.ts).
            authorization: {
              params: { access_type: "offline", prompt: "consent" },
            },
            // Link Google logins to an existing user by verified email. This lets
            // students imported as roster placeholders (passwordHash null) claim
            // their account on first Google sign-in instead of hitting
            // OAuthAccountNotLinked.
            allowDangerousEmailAccountLinking: true,
          }),
        ]
      : []),
    ...(process.env.GITHUB_ID && process.env.GITHUB_SECRET
      ? [
          GitHubProvider({
            clientId: process.env.GITHUB_ID,
            clientSecret: process.env.GITHUB_SECRET,
          }),
        ]
      : []),
    CredentialsProvider({
      name: "credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null;
        const email = credentials.email.toLowerCase();
        // Throttle password guessing per account. Returning null surfaces as a
        // normal "invalid credentials" error, so an attacker can't distinguish
        // a lockout from a wrong password.
        const limit = rateLimit(`login:${email}`, {
          limit: 10,
          windowMs: 5 * 60 * 1000,
        });
        if (!limit.ok) return null;
        const user = await prisma.user.findUnique({
          where: { email },
        });
        if (!user?.passwordHash || user.suspended) return null;
        const valid = await bcrypt.compare(
          credentials.password,
          user.passwordHash
        );
        if (!valid) return null;
        return {
          id: user.id,
          email: user.email,
          name: user.name,
          image: user.image,
          systemRole: user.systemRole,
        };
      },
    }),
  ],
  callbacks: {
    // Block OAuth sign-in for suspended accounts. Credentials sign-in already
    // refuses suspended users in authorize().
    async signIn({ user }) {
      const email = user?.email?.toLowerCase();
      if (!email) return true;
      const dbUser = await prisma.user.findUnique({
        where: { email },
        select: { suspended: true },
      });
      return !dbUser?.suspended;
    },
    // The role and suspension state are server-authoritative: every time the
    // JWT is read we re-load them from the database. Client-supplied session
    // updates (`useSession().update(...)`) are deliberately ignored, so a user
    // can never raise their own systemRole. A deleted or suspended user's
    // token is revoked (see syncTokenWithDatabase).
    async jwt({ token, user }) {
      if (user?.id) token.id = user.id;
      return syncTokenWithDatabase(token);
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id;
        session.user.systemRole = token.systemRole;
      }
      return session;
    },
  },
};

/**
 * Thrown from the jwt callback when a token no longer maps to an active user.
 * next-auth catches it, clears the session cookie and returns an empty
 * session, so getServerSession() yields null and requireSession() 401s.
 */
export class SessionRevokedError extends Error {
  constructor(reason: string) {
    super(`Session revoked: ${reason}`);
    this.name = "SessionRevokedError";
  }
}

/**
 * Re-derive identity-bearing claims (id, systemRole) from the database.
 * Never trusts a systemRole already on the token.
 */
export async function syncTokenWithDatabase(token: JWT): Promise<JWT> {
  const select = { id: true, systemRole: true, suspended: true } as const;
  const dbUser = token.id
    ? await prisma.user.findUnique({ where: { id: token.id }, select })
    : token.email
      ? await prisma.user.findUnique({
          where: { email: token.email.toLowerCase() },
          select,
        })
      : null;
  if (!dbUser) throw new SessionRevokedError("user not found");
  if (dbUser.suspended) throw new SessionRevokedError("user suspended");
  return { ...token, id: dbUser.id, systemRole: dbUser.systemRole };
}

export function getSession() {
  return getServerSession(authOptions);
}

export async function requireSession() {
  const session = await getSession();
  if (!session?.user?.id) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }
  return session;
}

/**
 * Require an authenticated, non-suspended ADMIN. The role comes from the
 * database on every request (via the jwt callback), not from a stale cookie.
 * Throws a 401/403 Response for the admin route error handler.
 */
export async function requireAdmin() {
  const session = await requireSession();
  if (session instanceof Response) throw session;
  if (session.user.systemRole !== SystemRole.ADMIN) {
    throw new Response(JSON.stringify({ error: "Forbidden" }), {
      status: 403,
      headers: { "Content-Type": "application/json" },
    });
  }
  return session;
}

/**
 * Next.js route handlers do not convert a thrown Response into a reply (it
 * becomes a 500). Wrap a handler body in try/catch and pass the error here to
 * return the 401/403 thrown by requireAdmin(); anything else
 * is rethrown.
 */
export function authErrorResponse(error: unknown): Response {
  if (error instanceof Response) return error;
  throw error;
}
