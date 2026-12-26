import type { Metadata } from "next";
import { PlanPage, type PlanSearch } from "../../../components/plan/plan-page";
import { planText } from "../../../lib/plan-text";

export const metadata: Metadata = { title: planText.title };
export const dynamic = "force-dynamic";

export default function ContentPlan({ searchParams }: { searchParams: PlanSearch }) {
  return <PlanPage searchParams={searchParams} />;
}
