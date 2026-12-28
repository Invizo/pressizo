import { websiteText as t } from "../../lib/website-text";
import { PartTabs } from "../part-tabs";

const PARTS = [
  { href: "/api-and-mcp", label: t.toolsPart },
  { href: "/api-and-mcp/website", label: t.heading },
] as const;

/** The two parts of API & MCP: tools that act for a member, and websites that only read. */
export const ApiParts = ({ current }: { current: (typeof PARTS)[number]["href"] }) => (
  <div className="mb-4">
    <PartTabs label={t.partsLabel} parts={PARTS} current={current} />
  </div>
);
