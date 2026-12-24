import { NextResponse } from "next/server";
import { listImportLogs } from "@/lib/classroom-import";
import { importErrorResponse, requireImporter } from "../guard";

export const dynamic = "force-dynamic";

/** The caller's own recent imports. */
export async function GET() {
  const userId = await requireImporter();
  if (userId instanceof Response) return userId;
  try {
    return NextResponse.json({ runs: await listImportLogs(userId) });
  } catch (error) {
    return importErrorResponse(error);
  }
}
