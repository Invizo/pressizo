import { CheckIcon, CloseIcon, GitHubMark, Logomark, RepositoryIcon, cn } from "@studio/ui";
import type { ReactNode } from "react";
import { integrationsText as t } from "../../lib/integrations-text";

/** done: it exists. next: the step on screen now makes it. later: a step after that. */
export type MapState = "done" | "next" | "later";
export type LinkState = "open" | "joined" | "broken";

type Props = {
  github: { state: MapState; detail: string };
  repository: { state: MapState; detail: string };
  githubLink: LinkState;
  repositoryLink: LinkState;
  /** The Studio is reading from GitHub right now. */
  reading?: boolean;
};

function Link({ state, reading }: { state: LinkState; reading: boolean }) {
  return (
    <span
      aria-hidden="true"
      className="absolute left-[calc(-50%+36px)] right-[calc(50%+36px)] top-[27px] h-0.5"
      data-link={state}
    >
      <span
        className={cn(
          "absolute inset-x-0 top-0 border-t-2 border-dashed",
          state === "broken" ? "border-crit" : "border-input-border",
          state === "joined" && "opacity-0",
        )}
      />
      <span
        className={cn(
          "absolute inset-0 origin-left rounded-full bg-primary transition-transform duration-(--motion-link) ease-out",
          state === "joined" ? "scale-x-100" : "scale-x-0",
        )}
      />
      {state === "joined" && reading ? (
        <span className="absolute inset-0 animate-[link-read_900ms_ease-in-out_5]">
          <span className="absolute -top-[3px] left-0 size-2 rounded-full bg-primary" />
        </span>
      ) : null}
      {state === "broken" ? (
        <span className="absolute left-1/2 top-1/2 grid size-5 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-crit-fill text-white">
          <CloseIcon size={14} />
        </span>
      ) : null}
    </span>
  );
}

function Stop({
  state,
  icon,
  title,
  detail,
  children,
}: {
  state: MapState;
  icon: ReactNode;
  title: string;
  detail: string;
  children?: ReactNode;
}) {
  return (
    <li
      className="relative grid content-start justify-items-center gap-2 px-1 text-center"
      data-state={state}
    >
      {children}
      <span
        className={cn(
          "relative grid size-14 place-items-center rounded-lg text-text",
          state === "done" && "bg-surface shadow-panel",
          state === "next" && "bg-surface shadow-panel outline-2 outline-offset-2 outline-primary",
          state === "later" && "border-2 border-dashed border-input-border text-text-2",
        )}
      >
        {icon}
        {state === "done" ? (
          <span
            aria-hidden="true"
            className="absolute -bottom-1 -right-1 grid size-5 place-items-center rounded-full bg-primary text-on-primary"
          >
            <CheckIcon size={14} />
          </span>
        ) : null}
      </span>
      <span className="grid gap-0.5">
        <span className="font-strong">
          {title}
          <span className="sr-only">, {t.mapState[state]}</span>
        </span>
        <span className="text-xs text-text-2 [overflow-wrap:anywhere]">{detail}</span>
      </span>
    </li>
  );
}

/**
  The road a post takes: the Studio, GitHub, the blog repository. Each part is drawn solid only once it exists,
  so the picture is the setup progress and, later, the connection's health.
*/
export function ConnectionMap({ github, repository, githubLink, repositoryLink, reading = false }: Props) {
  const broken = githubLink === "broken" || repositoryLink === "broken";
  return (
    <ol
      aria-label={t.mapLabel}
      data-testid="connection-map"
      className={cn(
        "m-0 grid list-none grid-cols-3 rounded-md px-2 py-6 transition-colors duration-(--motion-link) desktop:px-8",
        broken ? "bg-crit-bg" : "bg-[var(--tint-sage)]",
      )}
    >
      <Stop state="done" icon={<Logomark size={30} />} title={t.mapStudio} detail={t.mapStudioDetail} />
      <Stop
        state={github.state}
        icon={<GitHubMark size={28} />}
        title={t.githubHeading}
        detail={github.detail}
      >
        <Link state={githubLink} reading={reading} />
      </Stop>
      <Stop
        state={repository.state}
        icon={<RepositoryIcon size={28} />}
        title={t.mapRepository}
        detail={repository.detail}
      >
        <Link state={repositoryLink} reading={reading} />
      </Stop>
    </ol>
  );
}
