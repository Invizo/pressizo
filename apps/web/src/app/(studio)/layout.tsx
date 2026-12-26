import type { ReactNode } from "react";
import { AppShell } from "../../components/shell/app-shell";
import { getShellContext } from "../../lib/shell-context";

export default async function StudioLayout({ children }: { children: ReactNode }) {
  const context = await getShellContext();
  return <AppShell context={context}>{children}</AppShell>;
}
