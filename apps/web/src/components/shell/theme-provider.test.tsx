// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { THEME_STORAGE_KEY } from "../../lib/theme";
import { ThemeProvider, useTheme } from "./theme-provider";

const html = document.documentElement;

function Shown() {
  return <p>{useTheme().preference}</p>;
}

describe("ThemeProvider while the page loads", () => {
  const applied: string[] = [];

  beforeEach(() => {
    applied.length = 0;
    localStorage.clear();
    // A computer set to dark.
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const original = html.setAttribute.bind(html);
    vi.spyOn(html, "setAttribute").mockImplementation((name, value) => {
      if (name === "data-theme") applied.push(value);
      original(name, value);
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("never shows dark on a dark computer when this browser chose light", async () => {
    localStorage.setItem(THEME_STORAGE_KEY, "light");
    render(
      <ThemeProvider>
        <Shown />
      </ThemeProvider>,
    );
    await waitFor(() => expect(screen.getByText("light")).toBeTruthy());
    expect(applied).not.toContain("dark");
    expect(html.getAttribute("data-theme")).toBe("light");
  });

  it("follows the computer when nothing was chosen", async () => {
    render(
      <ThemeProvider>
        <Shown />
      </ThemeProvider>,
    );
    await waitFor(() => expect(html.getAttribute("data-theme")).toBe("dark"));
    expect(screen.getByText("system")).toBeTruthy();
  });
});
