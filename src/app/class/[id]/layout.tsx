import { ClassShell } from "@/components/class/class-shell";
import { ClassNotice } from "@/components/privacy/class-notice";
import { getInstanceNotice } from "@/lib/instance-notice";

// The notice is an instance setting that can change at any time.
export const dynamic = "force-dynamic";

export default async function ClassLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: { id: string };
}) {
  const { alphaMode } = await getInstanceNotice();
  return (
    <ClassShell classId={params.id} notice={<ClassNotice alphaMode={alphaMode} />}>
      {children}
    </ClassShell>
  );
}
