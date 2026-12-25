import NextAuth from "next-auth";
import type { NextRequest } from "next/server";
import { authOptionsForRequest } from "@/lib/auth";

function handler(req: NextRequest, context: { params: { nextauth: string[] } }) {
  return NextAuth(req, context, authOptionsForRequest());
}

export { handler as GET, handler as POST };
