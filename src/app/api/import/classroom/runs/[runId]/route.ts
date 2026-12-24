import { NextResponse } from "next/server";
import { getImportLog } from "@/lib/classroom-import";
import { importErrorResponse, requireImporter } from "../../guard";

/** One of the caller's own imports. Anyone else's answers 404. */
export async function GET(_req: Request, { params }: { params: { runId: string } }) {
  const userId = await requireImporter();
  if (userId instanceof Response) return userId;
  try {
    return NextResponse.json({ run: await getImportLog(userId, params.runId) });
  } catch (error) {
    return importErrorResponse(error);
  }
}
