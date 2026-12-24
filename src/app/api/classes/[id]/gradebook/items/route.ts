import { createItem, createItemSchema, updateItem, updateItemSchema } from "@/lib/gradebook-service";
import { gradebookRoute, readBody } from "../handler";

type Context = { params: { id: string } };

/** Add an item with no submission behind it, such as a paper test. */
export async function POST(req: Request, { params }: Context) {
  return gradebookRoute(params.id, async () =>
    createItem(params.id, createItemSchema.parse(await readBody(req))), 201);
}

export async function PATCH(req: Request, { params }: Context) {
  return gradebookRoute(params.id, async () =>
    updateItem(params.id, updateItemSchema.parse(await readBody(req))));
}
