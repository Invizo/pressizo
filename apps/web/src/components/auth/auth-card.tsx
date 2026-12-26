import type { ReactNode, Ref } from "react";
import { Brand } from "../shell/brand";

/** The frame of every page for people who are not signed in. */
export function AuthCard({ children }: { children: ReactNode }) {
  return (
    <>
      <header className="flex h-14 items-center border-b border-border px-4">
        <Brand />
      </header>
      <main id="main" className="mx-auto w-full max-w-[26rem] px-3 py-10 phone:py-6">
        <div className="grid gap-4 rounded-lg bg-surface p-5 shadow-card phone:p-4">{children}</div>
      </main>
    </>
  );
}

export function AuthTitle({ children, ref }: { children: ReactNode; ref?: Ref<HTMLHeadingElement> }) {
  return (
    <h1 ref={ref} tabIndex={ref ? -1 : undefined} className="text-lg font-strong tracking-tight">
      {children}
    </h1>
  );
}
