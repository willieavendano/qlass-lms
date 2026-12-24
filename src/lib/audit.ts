import { prisma } from "@/lib/db";

export type DataExportKind = "ACCOUNT" | "CLASS_GRADES";

/**
 * Record that personal data is about to leave Qlass. Await this before sending
 * the file and let it throw: an export that cannot be audited is not released.
 */
export async function recordDataExport(
  actorId: string,
  kind: DataExportKind,
  subjectId: string
) {
  await prisma.dataExport.create({ data: { actorId, kind, subjectId } });
}

export type ActivityEntry = {
  id: string;
  at: Date;
  actor: string;
  action: string;
  subject: string;
};

type AccountState = { systemRole?: string; suspended?: boolean; deleted?: boolean };

export function describeAccountChange(before: unknown, after: unknown): string {
  const from = (before ?? {}) as AccountState;
  const to = (after ?? {}) as AccountState;
  if (to.deleted) return "Deleted own account";
  const parts: string[] = [];
  if (from.suspended !== to.suspended) {
    parts.push(to.suspended ? "Deactivated account" : "Reactivated account");
  }
  if (from.systemRole !== to.systemRole) {
    parts.push(`Changed role from ${from.systemRole} to ${to.systemRole}`);
  }
  return parts.join("; ") || "Saved without changes";
}

/**
 * Latest account changes and personal-data exports, newest first. Admin only:
 * callers must check. Accounts are shown by email, which admins already see in
 * the user list; classes are shown by id, because admins cannot browse classes.
 */
export async function listRecentActivity(limit = 50): Promise<ActivityEntry[]> {
  const latest = { orderBy: { createdAt: "desc" as const }, take: limit };
  const [changes, exports] = await Promise.all([
    prisma.accountChange.findMany(latest),
    prisma.dataExport.findMany(latest),
  ]);
  const ids = new Set<string>();
  for (const c of changes) ids.add(c.actorId).add(c.targetId);
  for (const e of exports) {
    ids.add(e.actorId);
    if (e.kind === "ACCOUNT") ids.add(e.subjectId);
  }
  const users = await prisma.user.findMany({
    where: { id: { in: Array.from(ids) } },
    select: { id: true, email: true },
  });
  const emails = new Map(users.map((u) => [u.id, u.email]));
  const account = (id: string) => emails.get(id) ?? `Removed account (${id})`;

  return [
    ...changes.map((c) => ({
      id: c.id,
      at: c.createdAt,
      actor: account(c.actorId),
      action: describeAccountChange(c.before, c.after),
      subject: account(c.targetId),
    })),
    ...exports.map((e) => ({
      id: e.id,
      at: e.createdAt,
      actor: account(e.actorId),
      action: e.kind === "ACCOUNT" ? "Downloaded own data" : "Downloaded class grades",
      subject: e.kind === "ACCOUNT" ? account(e.subjectId) : `Class ${e.subjectId}`,
    })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, limit);
}
