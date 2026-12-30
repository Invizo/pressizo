import { AI_PROVIDERS, type AiProviderId } from "@studio/core/ai/catalogue";
import { Badge } from "@studio/ui";
import { aiText as t } from "../../lib/ai-text";

export type TeamAi = { provider: AiProviderId; model: string | null; by: string };

/** Settings, for somebody whose role uses AI but does not connect it: what they write with, and nothing to set up. */
export function TeamAiCard({ inUse }: { inUse: TeamAi | null }) {
  return (
    <section
      id="ai"
      aria-labelledby="ai-heading"
      className="grid scroll-mt-4 gap-3 rounded-lg bg-surface p-4 shadow-card"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="ai-heading" className="flex-auto text-md font-strong">
          {t.settingsHeading}
        </h2>
        <Badge tone={inUse ? "ok" : "neutral"}>{inUse ? t.statusConnected : t.statusNotConnected}</Badge>
      </div>
      {inUse ? (
        <>
          <p className="max-w-[70ch] [overflow-wrap:anywhere]">
            {t.teamUses(AI_PROVIDERS[inUse.provider].name, inUse.model, inUse.by)}
          </p>
          <p className="max-w-[70ch] text-text-2">{t.teamIntro}</p>
        </>
      ) : (
        <p className="max-w-[70ch] text-text-2">{t.askBody}</p>
      )}
    </section>
  );
}
