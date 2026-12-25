import { NotificationType, type Prisma } from "@prisma/client";
import type { Account, Session } from "next-auth";
import type { AdapterAccount } from "next-auth/adapters";
import type { JWT } from "next-auth/jwt";
import { prisma } from "@/lib/db";

/** Google asserts ownership of an address with a literal `true` claim. */
export function assertsVerifiedEmail(profile: unknown): boolean {
  return (profile as { email_verified?: unknown } | undefined)?.email_verified === true;
}

/**
 * The address Google verified for this sign-in, or null. NextAuth passes
 * only the tokens, so read the ID token it has just validated.
 */
function verifiedGoogleEmail(account: Pick<Account, "provider" | "id_token">): string | null {
  if (account.provider !== "google" || !account.id_token) return null;
  const payload = account.id_token.split(".")[1] ?? "";
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  return assertsVerifiedEmail(claims) && typeof claims.email === "string"
    ? claims.email.toLowerCase()
    : null;
}

/** Whether a grant or request includes Google Classroom access. */
export function requestsClassroom(scope?: string | null): boolean {
  return Boolean(scope?.includes("/auth/classroom."));
}

/**
 * Whether a stored grant has run out with nothing to renew it. googleapis stops
 * using an access token five minutes before it expires.
 */
export function isSpentGrant(account: {
  refresh_token: string | null;
  expires_at: number | null;
}): boolean {
  if (account.refresh_token || !account.expires_at) return false;
  return account.expires_at * 1000 <= Date.now() + 5 * 60 * 1000;
}

/** Lock the account so linking, handover and sign-in happen one at a time. */
async function lockUser(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT 1 FROM "User" WHERE id = ${id} FOR UPDATE`;
  const user = await tx.user.findUnique({
    where: { id },
    select: { id: true, email: true, emailVerified: true, suspended: true },
  });
  return user && !user.suspended ? user : null;
}

/** Whether a session began under the account's present state. */
function isCurrent(
  session: { emailVerifiedAt?: number },
  user: { emailVerified: Date | null }
): boolean {
  return (session.emailVerifiedAt ?? 0) === (user.emailVerified?.getTime() ?? 0);
}

/**
 * Write something a handover would remove. The session is checked again under
 * the account lock; returns null, without writing, if it is no longer current.
 */
export async function withCurrentSession<T>(
  session: Session,
  write: (tx: Prisma.TransactionClient) => Promise<T>
): Promise<T | null> {
  return prisma.$transaction(async (tx) => {
    const user = await lockUser(tx, session.user.id);
    return user && isCurrent(session, user) ? write(tx) : null;
  });
}

/**
 * Adapter `linkAccount`: attach a provider identity to a user. The first time
 * Google proves who owns the account's address, everything set up before that
 * proof stops working, in the same transaction as the link. An error here
 * aborts the sign-in before a session is issued.
 *
 * `session` is the signed-in session the callback is linking to, if any. It
 * must still be current once the account is locked.
 */
export async function linkSignInAccount(
  account: AdapterAccount,
  session: JWT | null = null
): Promise<void> {
  const email = verifiedGoogleEmail(account);
  const { provider, providerAccountId, userId } = account;
  await prisma.$transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    if (!user) throw new Error("Account is not active");
    if (session?.id === userId && !isCurrent(session, user)) {
      throw new Error("Session is no longer current");
    }
    // A simultaneous sign-in may already have made this link.
    const linked = await tx.account.findUnique({
      where: { provider_providerAccountId: { provider, providerAccountId } },
      select: { userId: true },
    });
    if (linked?.userId === userId) return;
    // A signed-in user may connect a Google account with another address (for
    // Classroom import). That proves nothing about this account's address.
    if (!user.emailVerified && email === user.email.toLowerCase()) {
      await handOverToOwner(tx, userId);
    } else if (session?.id === userId) {
      await tx.notification.create({
        data: {
          userId,
          type: NotificationType.SYSTEM,
          title: "A Google account was linked to your account",
          body:
            `${email ?? "A Google account"} was connected while you were signed in. ` +
            `It can be used for Google Classroom import and to sign in to this ` +
            `account. If you did not connect it, tell your school's Qlass ` +
            `administrator.`,
        },
      });
    }
    await tx.account.create({ data: account as Prisma.AccountUncheckedCreateInput });
  });
}

/**
 * Finish an OAuth sign-in, before its session is issued. Returns the account's
 * current emailVerified, or null if this identity is no longer linked to it.
 * An account that was linked before handover existed is handed over here.
 */
export async function completeOAuthSignIn(
  account: Account,
  userId: string
): Promise<{ emailVerified: Date | null } | null> {
  const email = verifiedGoogleEmail(account);
  const { provider, providerAccountId } = account;
  return prisma.$transaction(async (tx) => {
    const user = await lockUser(tx, userId);
    const linked = await tx.account.findUnique({
      where: { provider_providerAccountId: { provider, providerAccountId } },
      select: { id: true, userId: true, scope: true, refresh_token: true, expires_at: true },
    });
    if (!user || linked?.userId !== userId) return null;
    // NextAuth leaves the tokens of an already linked account as they were.
    if (
      provider === "google" &&
      (isSpentGrant(linked) || coversScopes(account.scope, linked.scope))
    ) {
      await tx.account.update({
        where: { id: linked.id },
        data: {
          access_token: account.access_token,
          expires_at: account.expires_at,
          scope: account.scope,
          id_token: account.id_token,
          // Google does not always send one; undefined keeps the stored token.
          refresh_token: account.refresh_token || undefined,
        },
      });
    }
    if (!user.emailVerified && email === user.email.toLowerCase()) {
      return { emailVerified: await handOverToOwner(tx, userId, linked.id) };
    }
    return { emailVerified: user.emailVerified };
  });
}

/**
 * Whether a new grant includes everything the stored one does. The tokens
 * belong to their scopes, so a narrower grant (a plain sign-in after connecting
 * Classroom) must replace neither.
 */
export function coversScopes(granted?: string | null, stored?: string | null): boolean {
  const scopes = new Set(granted?.split(" "));
  return (stored?.split(" ") ?? []).every((scope) => scopes.has(scope));
}

/**
 * Remove the ways in that predate proof of ownership and, if there were any,
 * the stored AI provider settings (whose base URL can receive the owner's
 * prompts). Setting
 * emailVerified also revokes earlier sessions: see syncTokenWithDatabase.
 * Ordinary content (name, memberships, posts) is left alone. The caller holds
 * the row lock; `keepAccountId` is the owner's own link, if it already exists.
 */
async function handOverToOwner(
  tx: Prisma.TransactionClient,
  userId: string,
  keepAccountId?: string
): Promise<Date> {
  const others = { userId, id: { not: keepAccountId } };
  const accounts = await tx.account.findMany({
    where: others,
    select: { id: true, scope: true },
  });
  const { passwordHash, aiSetting } = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: { passwordHash: true, aiSetting: { select: { id: true } } },
  });
  const emailVerified = new Date();
  await tx.user.update({
    where: { id: userId },
    data: { passwordHash: null, emailVerified },
  });
  await tx.account.deleteMany({ where: others });
  // A roster placeholder, a new user or one who only ever used this Google
  // identity had no other way in, so there is nothing to undo or report.
  if (!passwordHash && accounts.length === 0) return emailVerified;
  await tx.userAiSetting.deleteMany({ where: { userId } });

  const removed = [
    passwordHash && "a password",
    accounts.length > 0 && "other linked sign-ins",
    aiSetting && "saved AI provider settings",
  ].filter(Boolean);
  const hadClassroom = accounts.some((a) => requestsClassroom(a.scope));

  await tx.accountChange.create({
    data: {
      actorId: userId,
      targetId: userId,
      before: {
        emailVerified: false,
        hasPassword: Boolean(passwordHash),
        linkedAccountIds: accounts.map((a) => a.id),
        aiSettingId: aiSetting?.id ?? null,
      },
      after: {
        emailVerified: true,
        hasPassword: false,
        linkedAccountIds: [],
        aiSettingId: null,
      },
    },
  });
  await tx.notification.create({
    data: {
      userId,
      type: NotificationType.SYSTEM,
      title: "Earlier sign-in details were removed from your account",
      body:
        `You signed in with Google, which confirmed this email address is yours. ` +
        `We removed what was set up before that: ${removed.join(", ")}. ` +
        `Any other devices were signed out. From now on, sign in with Google. ` +
        (hadClassroom ? `To import from Google Classroom, connect Classroom again. ` : "") +
        `If you did not set these up yourself, someone else may have used this ` +
        `account: tell your school's Qlass administrator.`,
    },
  });
  return emailVerified;
}
