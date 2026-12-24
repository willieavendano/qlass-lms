import { NextResponse } from "next/server";
import { ReviewError } from "@/lib/unit-review-service";

/** Turn a ReviewError into its status; anything else is an unexpected 500. */
export function reviewErrorResponse(error: unknown): Response {
  if (error instanceof ReviewError) {
    return NextResponse.json({ error: error.message }, { status: error.status });
  }
  console.error("[reviews] request failed:", error instanceof Error ? error.name : "unknown error");
  return NextResponse.json({ error: "Something went wrong. Try again." }, { status: 500 });
}
