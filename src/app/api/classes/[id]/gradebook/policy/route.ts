import { listPolicies, savePolicy } from "@/lib/gradebook-service";
import { policyInputSchema } from "@/lib/grading-policy";
import { gradebookRoute, readBody } from "../handler";

type Context = { params: { id: string } };

/** Every version, newest first. */
export async function GET(_req: Request, { params }: Context) {
  return gradebookRoute(params.id, async () => ({ versions: await listPolicies(params.id) }));
}

/** Save a new version. Earlier versions are never changed. */
export async function POST(req: Request, { params }: Context) {
  return gradebookRoute(params.id, async (userId) =>
    savePolicy(params.id, userId, policyInputSchema.parse(await readBody(req))), 201);
}
