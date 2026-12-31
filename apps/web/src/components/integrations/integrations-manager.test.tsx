import { ToastProvider } from "@studio/ui";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { INSTALL_OUTCOMES, installOutcome, integrationsText as t } from "../../lib/integrations-text";
import { IntegrationsManager, type AccountView, type AppSetupView } from "./integrations-manager";

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: () => {}, refresh: () => {} }) }));

const none: AppSetupView = { source: "none", slug: null, updatedAt: null, webhookActive: null };

type Over = Partial<Parameters<typeof IntegrationsManager>[0]>;
const render = (over: Over = {}) =>
  renderToStaticMarkup(
    <ToastProvider>
      <IntegrationsManager
        csrfToken="t"
        configured={false}
        canGithub
        canApps
        canTerms
        connection={null}
        accounts={[]}
        timeZone="Europe/Berlin"
        canInstall
        outcome={null}
        appsError={null}
        appsCheckedAt={null}
        apps={[]}
        only={null}
        skipped={[]}
        canSetup
        setup={none}
        webhookWillBeActive
        createProblem={null}
        site={null}
        storage={{ chosen: "github", repository: null, postsOnGithub: 0 }}
        website={null}
        canAddApps
        {...over}
      />
    </ToastProvider>,
  );
// renderToStaticMarkup escapes apostrophes, so compare against escaped text.
const esc = (text: string) => text.replaceAll("'", "&#x27;");
/** Connects before the App exists. Once it exists, a link with the same words goes straight to GitHub. */
const button = `${t.connectGithub}</button>`;

describe("GitHub before the App exists", () => {
  it("shows an Owner one button, with no choice, no name field, and a line about GitHub's next page", () => {
    const html = render();
    expect(html).toContain(button);
    expect(html).not.toContain("/api/github/install");
    const github = html.slice(html.indexOf('id="gh-heading"'), html.indexOf('id="apps-heading"'));
    expect(github).not.toMatch(/<(input|select|textarea)/);
    expect(github.match(/<button/g)).toHaveLength(1);
    expect(github).toContain(esc(t.connectOnce));
  });

  it("shows an Admin that an Owner must set it up, with no button", () => {
    const html = render({ canSetup: false });
    expect(html).toContain(esc(t.createOwnerOnly));
    expect(html).not.toContain(button);
  });

  it("says the saved setup cannot be read and still offers to create again", () => {
    const html = render({ setup: { ...none, source: "unreadable" } });
    expect(html).toContain(t.unreadableTitle);
    expect(html).toContain(button);
  });

  it("says in plain words why a return from GitHub stored nothing", () => {
    expect(render({ createProblem: "Nothing was saved. Start again." })).toContain(
      "Nothing was saved. Start again.",
    );
  });

  it("keeps the server settings route as an optional note", () => {
    expect(render()).toContain("GITHUB_APP_ID");
  });
});

describe("GitHub once the App exists", () => {
  const stored: AppSetupView = {
    source: "stored",
    slug: "pressizo",
    updatedAt: "21 Dec 2026, 10:00",
    webhookActive: true,
  };

  it("shows the App's status and connects the first account on GitHub", () => {
    const html = render({ configured: true, setup: stored });
    expect(html).not.toContain(button);
    expect(html).toContain("pressizo, created in the Studio on 21 Dec 2026, 10:00");
    expect(html).toMatch(new RegExp(`<a href="/api/github/install"[^>]*>.*?${t.connectGithub}</a>`));
    expect(html.match(/api\/github\/install/g)).toHaveLength(1);
    expect(html).toMatch(new RegExp(`<a href="/api/github/find"[^>]*>${t.findAccounts}</a>`));
  });

  it("tells the Owner what to do when an older, private App does not offer their organization", () => {
    expect(render({ configured: true, setup: stored })).toContain(t.privateAppHelp);
    expect(render({ configured: true, setup: stored, canSetup: false })).not.toContain(t.privateAppHelp);
    const byServer = { ...stored, source: "environment" as const };
    expect(render({ configured: true, setup: byServer })).not.toContain(t.privateAppHelp);
  });

  it("offers the Owner a way to remove the stored setup, and nobody else", () => {
    expect(render({ configured: true, setup: stored })).toContain(t.removeStored);
    expect(render({ configured: true, setup: stored, canSetup: false })).not.toContain(t.removeStored);
  });

  it("notes the inactive webhook and the Refresh fallback for a local App", () => {
    expect(render({ configured: true, setup: { ...stored, webhookActive: false } })).toContain(
      esc(t.webhookOffNote),
    );
    expect(render({ configured: true, setup: stored })).not.toContain(esc(t.webhookOffNote));
  });

  it("says Set by the server for environment values, with no create or remove control", () => {
    const html = render({
      configured: true,
      setup: { source: "environment", slug: null, updatedAt: null, webhookActive: null },
    });
    expect(html).toContain(t.appSetByServer);
    expect(html).not.toContain(button);
    expect(html).not.toContain(t.removeStored);
  });
});

describe("GitHub accounts", () => {
  const account = (over: Partial<AccountView> = {}): AccountView => ({
    id: "1001",
    login: "example-org",
    personal: false,
    approved: false,
    suspended: false,
    inUse: false,
    ...over,
  });
  const show = (over: Over = {}) => render({ configured: true, ...over });
  const approve = 'aria-label="Approve example-org"';

  it("shows an Owner the name and kind of a waiting account, with Approve and Decline", () => {
    const html = show({ accounts: [account()] });
    expect(html).toContain("example-org");
    expect(html).toContain(t.accountOrganization);
    expect(html).toContain(t.accountPending);
    expect(html).toContain(approve);
    expect(html).toContain('aria-label="Decline example-org"');
    expect(html).not.toContain(t.chooseTitle);
  });

  it("tells an Admin that an Owner must approve it, with no controls", () => {
    const html = show({ accounts: [account()], canSetup: false });
    expect(html).toContain(t.accountOwnerOnly);
    expect(html).not.toContain(approve);
    expect(html).not.toContain("Decline example-org");
  });

  it("offers to add another account next to the ones there are", () => {
    const html = show({ accounts: [account({ approved: true })] });
    expect(html).toMatch(new RegExp(`<a href="/api/github/install"[^>]*>${t.addAccount}</a>`));
    expect(html).not.toContain(`${t.connectGithub}</a>`);
  });

  it("offers Remove for an approved account, but not while its repository is connected", () => {
    const remove = 'aria-label="Remove example-org"';
    expect(show({ accounts: [account({ approved: true })] })).toContain(remove);
    const used = show({ accounts: [account({ approved: true, inUse: true })] });
    expect(used).not.toContain(remove);
    expect(used).toContain(t.accountInUse);
  });

  it("marks a suspended account and does not offer to approve it", () => {
    const html = show({ accounts: [account({ suspended: true })] });
    expect(html).toContain(t.accountSuspended);
    expect(html).not.toContain(approve);
  });

  it("offers the picker once an account is approved and not suspended", () => {
    expect(show({ accounts: [account()] })).not.toContain(t.connect);
    expect(show({ accounts: [account({ approved: true, suspended: true })] })).not.toContain(t.connect);
    const html = show({ accounts: [account({ approved: true })] });
    expect(html).toContain(t.connect);
    expect(html).toContain(t.repositoriesLoading("example-org"));
  });

  it("offers the choice again, with the stored reason, when the repository was lost", () => {
    const html = show({
      connection: {
        repository: "example-org/example-store",
        branch: "main",
        status: "disconnected",
        lastCheck: null,
        lastError: "The App is suspended.",
        branches: [],
      },
      accounts: [account({ approved: true })],
    });
    expect(html).toContain("The App is suspended.");
    expect(html).toContain(t.checkAgain);
    expect(html).toContain(t.connect);
  });

  it("offers no install when the return could not be checked", () => {
    const html = show({ canInstall: false });
    expect(html).toContain(esc(t.clientMissing));
    expect(html).not.toContain("/api/github/install");
    expect(html).not.toContain("/api/github/find");
  });

  it("shows members without the GitHub permission no accounts", () => {
    const html = show({ canGithub: false, canSetup: false, accounts: [account()] });
    expect(html).not.toContain("example-org");
  });

  it("puts every outcome of a return from GitHub into words, and ignores unknown codes", () => {
    for (const outcome of Object.values(INSTALL_OUTCOMES))
      expect(show({ outcome })).toContain(esc(outcome.text));
    expect(installOutcome("constructor")).toBeNull();
    expect(installOutcome(undefined)).toBeNull();
  });

  it("never says that the App is limited to the account that creates it", () => {
    expect(t.connectOnce).toMatch(/your account or an organization/);
    expect(JSON.stringify(t)).not.toMatch(/only on the account|cannot be installed/i);
  });
});
