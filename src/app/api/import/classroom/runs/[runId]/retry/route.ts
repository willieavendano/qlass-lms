import { NextResponse } from "next/server";
import { getImportLog, getSource, retryImport } from "@/lib/classroom-import";
import { importErrorResponse, limitImports, requireImporter } from "../../../guard";

export const maxDuration = 300;

/** Retry only what failed in one of the caller's own imports. */
export async function POST(_req: Request, { params }: { params: { runId: string } }) {
  const userId = await requireImporter();
  if (userId instanceof Response) return userId;
  const limited = limitImports("import", userId, 10);
  if (limited) return limited;
  try {
    // Ownership first, so the answer never depends on the caller's Google link.
    await getImportLog(userId, params.runId);
    const source = await getSource(userId);
    return NextResponse.json({ run: await retryImport(userId, params.runId, source) });
  } catch (error) {
    return importErrorResponse(error);
  }
}
