import { settingsText } from "../../lib/settings-text";
import { version } from "../../../package.json";

/** Which version runs, and where its source code is. The license asks to offer it to everybody who uses the Studio. */
export function AboutCard({ sourceUrl }: { sourceUrl: string }) {
  return (
    <section aria-labelledby="about" className="grid gap-2 rounded-lg bg-surface p-4 shadow-card">
      <h2 id="about" className="text-md font-strong">
        {settingsText.aboutHeading}
      </h2>
      <p className="max-w-prose text-text-2">{settingsText.about(version)}</p>
      <a
        href={sourceUrl}
        rel="noreferrer"
        className="inline-flex w-fit items-center text-link underline touch:min-h-tap"
      >
        {settingsText.sourceCode}
      </a>
    </section>
  );
}
