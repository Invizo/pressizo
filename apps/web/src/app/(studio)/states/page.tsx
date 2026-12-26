import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { StatesGallery } from "../../../components/states-gallery";

export const metadata: Metadata = { title: "Interface states" };
export const dynamic = "force-dynamic";

/** A working example of every shared state. Off in production unless COMPONENT_GALLERY=1 (tests turn it on). */
export default function Page() {
  if (process.env.NODE_ENV === "production" && process.env.COMPONENT_GALLERY !== "1") notFound();
  return <StatesGallery />;
}
