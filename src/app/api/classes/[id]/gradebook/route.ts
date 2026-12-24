import { loadGradebook } from "@/lib/gradebook-service";
import { gradebookRoute } from "./handler";

export async function GET(_req: Request, { params }: { params: { id: string } }) {
  return gradebookRoute(params.id, () => loadGradebook(params.id));
}
