import NextAuth from "next-auth";
import { authOptions, decodeActiveSession } from "@/lib/auth";

const handler = NextAuth({
  ...authOptions,
  jwt: { decode: decodeActiveSession },
});

export { handler as GET, handler as POST };
