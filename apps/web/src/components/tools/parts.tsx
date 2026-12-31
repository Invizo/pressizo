import { websiteText as t } from "../../lib/website-text";
import { PartTabs } from "../part-tabs";

const PARTS = [
  { href: "/developers/api", label: t.heading },
  { href: "/developers/api/scripts", label: t.scriptsPart },
] as const;

/** The two parts of API: websites that only read, and scripts that act for a member. */
export const ApiParts = ({ current }: { current: (typeof PARTS)[number]["href"] }) => (
  <div className="mb-4">
    <PartTabs label={t.partsLabel} parts={PARTS} current={current} />
  </div>
);
