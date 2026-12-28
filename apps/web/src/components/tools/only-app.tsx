import { websiteText as t } from "../../lib/website-text";
import { AppLink } from "../shell/app-choice";

/** Says that a page of API & MCP is about the chosen app, what it leaves out, and leads back to every app. */
export function OnlyApp({
  text,
  hidden,
  href,
}: {
  text: string;
  /** How much is not shown, or null for nothing. */
  hidden: string | null;
  href: string;
}) {
  return (
    <p className="max-w-[80ch] [overflow-wrap:anywhere]">
      {hidden ? `${text} ${hidden}` : text}{" "}
      <AppLink
        app=""
        href={href}
        className="inline-flex items-center font-medium text-link underline touch:min-h-tap"
      >
        {t.showAllApps}
      </AppLink>
    </p>
  );
}
