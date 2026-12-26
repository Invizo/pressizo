"use client";

import { cn } from "@studio/ui";
import { stepsFor } from "@studio/networks/setup-steps";
import type { ReactNode } from "react";
import { accountsText as t } from "../../lib/accounts-text";
import type { GuideView, NetworkView, SetupView } from "./accounts-manager";
import { NetworkSetup } from "./network-setup";
import { firstKind, isStepDone, useProgress } from "./setup-progress";

/** The three parts of a row without an account: what to know, how far it is, and the button. */
const needClass =
  "grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-5 gap-y-2 pb-2 pt-1.5 " +
  "@2xl:grid-cols-[minmax(0,1fr)_9rem_9.5rem] @4xl:py-3.5 @4xl:pr-4";
export const NeedRow = ({
  text,
  state,
  action,
  testId,
}: {
  text: string;
  state?: ReactNode;
  action?: ReactNode;
  testId?: string;
}) => (
  <div className={needClass}>
    <p
      className={cn("col-span-full max-w-[56ch] text-text-2", state ? "@2xl:col-span-1" : "@2xl:col-span-2")}
      data-testid={testId}
    >
      {text}
    </p>
    {state ? <div>{state}</div> : null}
    <div className="-col-end-1 justify-self-end">{action}</div>
  </div>
);

/** The steps of the setup popup in small, with the same dashed line that fills as they are ticked. The words say the same. */
function Road({ done }: { done: boolean[] }) {
  return (
    <span aria-hidden="true" className="flex min-h-5 items-center">
      {done.map((ticked, i) => (
        <span key={i} className="flex items-center">
          {i > 0 ? (
            <span
              className={cn(
                "w-2 border-t-[1.5px]",
                done[i - 1] ? "border-solid border-primary" : "border-dashed border-input-border",
              )}
            />
          ) : null}
          <span
            className={cn(
              "size-3 rounded-full",
              ticked ? "bg-primary" : "border-[1.5px] border-dashed border-input-border",
            )}
          />
        </span>
      ))}
    </span>
  );
}

function OwnerSetup({
  networks,
  guide,
  setup,
  csrfToken,
}: {
  networks: NetworkView[];
  guide: GuideView;
  setup: SetupView;
  csrfToken: string;
}) {
  const network = networks[0]!;
  const names = networks.map((n) => n.name);
  // "Set up both" means the kind of app that does both; it stands last among Meta's kinds.
  const both = names.length > 1 ? guide.choice?.options.at(-1)?.value : undefined;
  const progress = useProgress(guide);
  const kind = firstKind(guide, setup, progress, both);
  const steps = stepsFor(guide, kind);
  const done = steps.map((step) => isStepDone(step, guide, setup, progress, kind));
  const count = done.filter(Boolean).length;
  const started = count > 0;
  const label = started
    ? { text: t.continueSetup, name: t.continueSetupOf(names.join(" and ")) }
    : both
      ? { text: t.setupBoth, name: t.setupBothOf(names.join(" and ")) }
      : { text: t.setupButton(network.name) };
  return (
    <NeedRow
      text={setup.unreadable ? t.unreadableBody : guide.fact}
      state={
        <>
          <Road done={done} />
          <span className="block text-xs text-text-2">
            {started ? t.stepsDone(count, steps.length) : t.setupNeededSteps(steps.length)}
          </span>
        </>
      }
      action={<NetworkSetup network={network} csrfToken={csrfToken} label={label} startWith={both} />}
    />
  );
}

/** A network without its developer app. `networks` are the ones that one app covers. */
export function SetupNeeded({ networks, csrfToken }: { networks: NetworkView[]; csrfToken: string }) {
  const { guide, setup, canSetup, id } = networks[0]!;
  if (canSetup && guide && setup)
    return <OwnerSetup networks={networks} guide={guide} setup={setup} csrfToken={csrfToken} />;
  return (
    <NeedRow
      text={t.setupNeededMember(networks.map((n) => n.name).join(" and "))}
      testId={`ask-owner-${id}`}
      state={<span className="block text-xs text-text-2">{t.setupNeeded}</span>}
    />
  );
}
