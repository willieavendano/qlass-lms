import { historyQuerySchema, listHistory, recordScore, scoreSchema } from "@/lib/gradebook-service";
import { gradebookRoute, readBody } from "../handler";

type Context = { params: { id: string } };

/** One student's history for one item. */
export async function GET(req: Request, { params }: Context) {
  return gradebookRoute(params.id, async () => {
    const query = historyQuerySchema.parse(Object.fromEntries(new URL(req.url).searchParams));
    return { entries: await listHistory(params.id, query) };
  });
}

export async function POST(req: Request, { params }: Context) {
  return gradebookRoute(params.id, async (userId) =>
    recordScore(params.id, userId, scoreSchema.parse(await readBody(req))));
}
