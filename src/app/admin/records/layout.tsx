import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";

export default async function RecordsLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  if (!session?.user) redirect("/login");
  if (session.user.systemRole !== "ADMIN") redirect("/dashboard");
  return children;
}
