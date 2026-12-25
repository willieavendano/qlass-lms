import { NotificationType, type Prisma } from "@prisma/client";
import type { AdapterAccount } from "next-auth/adapters";
import { prisma } from "@/lib/db";

/** Google asserts ownership of an address with a literal `true` claim. */
export function assertsVerifiedEmail(profile: unknown): boolean {
  return (profile as { email_verified?: unknown } | undefined)?.email_verified === true;
}

/**
 * The address Google verified for this sign-in, or null. NextAuth passes the
 * adapter only the tokens, so read the ID token it has just validated.
 */
function verifiedGoogleEmail(account: AdapterAccount): string | null {
  if (account.provider !== "google" || !account.id_token) return null;
  const payload = account.id_token.split(".")[1] ?? "";
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  return assertsVerifiedEmail(claims) && typeof claims.email === "string"
    ? claims.email.toLowerCase()
    : null;
}

/**
 * Adapter `linkAccount`: attach a provider identity to a user. The first time
 * Google proves who owns the account's address, everything set up before that
 * proof stops working, in the same transaction as the link. An error here
 * aborts the sign-in before a session is issued.
 */
export async function linkSignInAccount(account: AdapterAccount): Promise<void> {
  const email = verifiedGoogleEmail(account);
  await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUniqueOrThrow({
      where: { id: account.userId },
      select: { id: true, email: true, emailVerified: true },
    });
    // A signed-in user may connect a Google account with another address (for
    // Classroom import). That proves nothing about this account's address.
    if (!user.emailVerified && email === user.email.toLowerCase()) {
      await handOverToOwner(tx, user.id);
    }
    await tx.account.create({ data: account as Prisma.AccountUncheckedCreateInput });
  });
}

/**
 * Remove the ways in, and the stored AI provider settings (whose base URL can
 * receive the owner's prompts), that predate proof of ownership. Setting
 * emailVerified also revokes earlier sessions: see syncTokenWithDatabase.
 * Ordinary content (name, memberships, posts) is left alone.
 */
async function handOverToOwner(tx: Prisma.TransactionClient, userId: string) {
  const { passwordHash, accounts, aiSetting } = await tx.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      passwordHash: true,
      accounts: { select: { id: true } },
      aiSetting: { select: { id: true } },
    },
  });
  await tx.user.update({
    where: { id: userId },
    data: { passwordHash: null, emailVerified: new Date() },
  });
  await tx.account.deleteMany({ where: { userId } });
  await tx.userAiSetting.deleteMany({ where: { userId } });

  const removed = [
    passwordHash && "a password",
    accounts.length > 0 && "other linked sign-ins",
    aiSetting && "saved AI provider settings",
  ].filter(Boolean);
  // A roster placeholder or a brand-new user had nothing to remove.
  if (removed.length === 0) return;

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
        `If you did not set these up yourself, someone else may have used this ` +
        `account: tell your school's Qlass administrator.`,
    },
  });
}
