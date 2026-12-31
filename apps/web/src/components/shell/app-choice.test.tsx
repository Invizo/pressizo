// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { APP_COOKIE } from "../../lib/app-choice";
import { AppChoiceProvider, AppLink, useAppChoice } from "./app-choice";

const router = { push: vi.fn(), refresh: vi.fn() };
let address = new URL("http://localhost/posts");
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => address.pathname,
  useSearchParams: () => address.searchParams,
}));

function Probe() {
  const { app, choose } = useAppChoice();
  return (
    <>
      <output>{app || "every app"}</output>
      <button onClick={() => choose("tin-kite")}>Tin Kite</button>
      <button onClick={() => choose("")}>All</button>
      <button onClick={() => choose("tin-kite", "/integrations")}>Tin Kite, elsewhere</button>
      <AppLink app="" href="/posts?status=hidden">
        Clear
      </AppLink>
    </>
  );
}
const show = (url: string, saved = "") => {
  address = new URL(url, "http://localhost");
  render(
    <AppChoiceProvider
      apps={[
        { slug: "paper-boat", name: "Paper Boat" },
        { slug: "tin-kite", name: "Tin Kite" },
      ]}
      saved={saved}
    >
      <Probe />
    </AppChoiceProvider>,
  );
};
const shown = () => screen.getByRole("status").textContent;
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));

beforeEach(() => {
  document.cookie = `${APP_COOKIE}=; path=/; max-age=0`;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("the choice of app", () => {
  it("is remembered for the next page and read again by this one", () => {
    show("/posts");
    expect(shown()).toBe("every app");
    press("Tin Kite");
    expect(shown()).toBe("tin-kite");
    expect(document.cookie).toContain(`${APP_COOKIE}=tin-kite`);
    expect(router.push).not.toHaveBeenCalled();
    expect(router.refresh).toHaveBeenCalledOnce();
    press("All");
    expect(shown()).toBe("every app");
    expect(document.cookie).not.toContain(APP_COOKIE);
  });

  it("takes the old app and the page number out of the address, and nothing else", () => {
    show("/posts?q=stock&app=paper-boat&offset=30");
    expect(shown()).toBe("paper-boat");
    press("Tin Kite");
    expect(router.push).toHaveBeenCalledWith("/posts?q=stock", { scroll: false });
  });

  it("follows the address only on the pages that show one app", () => {
    show("/files?app=paper-boat", "tin-kite");
    expect(shown()).toBe("tin-kite");
    press("Tin Kite");
    expect(router.push).not.toHaveBeenCalled();
  });

  it.each(["/developers/mcp", "/developers/api", "/developers/api/scripts", "/integrations"])(
    "counts on %s",
    (path) => {
      show(`${path}?app=paper-boat`, "tin-kite");
      expect(shown()).toBe("paper-boat");
      press("Tin Kite");
      expect(router.push).toHaveBeenCalledWith(path, { scroll: false });
    },
  );

  it("opens another page at its top", () => {
    show("/posts");
    press("Tin Kite, elsewhere");
    expect(document.cookie).toContain(`${APP_COOKIE}=tin-kite`);
    expect(router.push).toHaveBeenCalledWith("/integrations", { scroll: true });
  });

  it("is cleared by a link that shows every app", () => {
    show("/posts?status=hidden", "tin-kite");
    fireEvent.click(screen.getByRole("link", { name: "Clear" }));
    expect(shown()).toBe("every app");
    expect(router.push).toHaveBeenCalledWith("/posts?status=hidden", { scroll: false });
  });

  it("does not show an app that is gone", () => {
    show("/posts", "gone");
    expect(shown()).toBe("every app");
  });
});
