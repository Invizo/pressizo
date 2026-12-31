import { config } from "@studio/core/config";
import { listAccessTokens } from "@studio/core/tools/tokens";
import type { Metadata } from "next";
import { PageHeader } from "../../../../../components/page-header";
import { OthersTools, Scripts } from "../../../../../components/tools/connected-apps";
import { OnlyApp } from "../../../../../components/tools/only-app";
import { ApiParts } from "../../../../../components/tools/parts";
import { ToolsState } from "../../../../../components/tools/settings";
import { guardPage } from "../../../../../lib/guard";
import { tokenDeps } from "../../../../../lib/tools";
import { toolsPage } from "../../../../../lib/tools-page";
import { toolsText as t } from "../../../../../lib/tools-text";

export const metadata: Metadata = { title: t.scriptsTitle };
export const dynamic = "force-dynamic";

/**
 * The REST API and its access tokens. Open to every member for their own; "workspace.tools" adds everyone's. Who may
 * make one is decided on the page MCP, for tokens and connections together.
 */
export default async function ScriptsPage({ searchParams }: { searchParams: Promise<{ app?: string }> }) {
  const { session } = await guardPage(undefined, "/developers/api/scripts");
  const { isOwner, manages, settings, mayConnect, whose, only, reachesOnly, tokenRow, shared } =
    await toolsPage(session, (await searchParams).app);
  const tokens = await listAccessTokens(tokenDeps(), whose);
  const rows = tokens.filter(reachesOnly).map(tokenRow);
  const hidden = tokens.length - rows.length;
  const own = rows.filter((r) => r.member === null);
  const others = rows.filter((r) => r.member !== null);
  return (
    <>
      <PageHeader title={t.apiTitle} />
      <ApiParts current="/developers/api/scripts" />
      <div className="grid gap-4">
        <p className="max-w-[80ch] text-text-2">{t.scriptsIntro}</p>
        {only ? (
          <OnlyApp
            text={t.onlyAppTokens(only.name)}
            hidden={hidden > 0 ? t.hiddenTokens(hidden) : null}
            href="/developers/api/scripts"
          />
        ) : null}
        <ToolsState
          settings={settings}
          mayConnect={mayConnect}
          manages={manages}
          forTokens
          mayChange={isOwner}
        />
        {mayConnect || own.length > 0 ? (
          <Scripts
            rows={own}
            mayConnect={mayConnect}
            apiAddress={new URL("/api/v1", config().APP_URL).href}
            {...shared}
          />
        ) : null}
        {others.length > 0 ? (
          <OthersTools heading={t.othersTokensHeading} rows={others} csrfToken={shared.csrfToken} />
        ) : null}
      </div>
    </>
  );
}
