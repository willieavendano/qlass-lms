"use client";

import { useEffect, useState } from "react";
import { ClassNav } from "@/components/class/class-nav";
import { ClassBanner } from "@/components/class/class-banner";

export function ClassShell({
  classId,
  notice,
  children,
}: {
  classId: string;
  notice: React.ReactNode;
  children: React.ReactNode;
}) {
  const [classroom, setClassroom] = useState<{
    name: string;
    section: string | null;
    bannerColor: string;
  } | null>(null);

  const [role, setRole] = useState<string>();
  useEffect(() => {
    fetch(`/api/classes/${classId}`)
      .then((r) => r.json())
      .then((d) => { setClassroom(d.class); setRole(d.membership?.role); });
  }, [classId]);

  return (
    <div className="mx-auto max-w-4xl px-4 py-6">
      {classroom && (
        <ClassBanner
          name={classroom.name}
          section={classroom.section}
          bannerColor={classroom.bannerColor}
        />
      )}
      {notice}
      <div className="mt-6">
        <ClassNav classId={classId} teacher={role === "OWNER" || role === "TEACHER"} />
        <div className="mt-6">{children}</div>
      </div>
    </div>
  );
}
