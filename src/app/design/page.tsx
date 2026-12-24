import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Specimen } from "./specimen";

export const metadata: Metadata = {
  title: "Design specimen",
  robots: { index: false },
};

export default function DesignPage() {
  if (process.env.NEXT_PUBLIC_DESIGN_EXPLORATION !== "1") notFound();
  return <Specimen />;
}
