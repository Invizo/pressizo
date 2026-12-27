import { defineConfig, devices } from "@playwright/test";

const baseURL = process.env.E2E_BASE_URL ?? "http://localhost:3000";
const AUTH_FILE = "e2e/.auth/owner.json";
// A second web app with no GitHub App, social client values or time zone in its environment, for the specs that set
// those up from the pages (github-create, network-setup, post-storage, time-zone, website-api, post-websites). Absent: those specs skip, as before.
const setupURL = process.env.E2E_SETUP_BASE_URL;
const SETUP_SPECS =
  /github-create\.spec\.ts|network-setup\.spec\.ts|post-storage\.spec\.ts|time-zone\.spec\.ts|website-api\.spec\.ts|post-websites\.spec\.ts/;
const ignoreSetup = setupURL ? SETUP_SPECS : undefined;

export default defineConfig({
  testDir: "e2e",
  outputDir: "test-results/playwright",
  timeout: 60_000,
  // GitHub's machines are slow enough that a page is sometimes used before it listens. A test that needs its second
  // try is reported as flaky. On a computer of ours every failure counts.
  retries: process.env.GITHUB_ACTIONS ? 1 : 0,
  workers: 1,
  reporter: [["list"], ["json", { outputFile: "test-results/e2e.json" }]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    // Software graphics take memory per page; the pages here need none, and the Docker VM has 4 GB in all.
    launchOptions: { args: ["--disable-gpu", "--disable-software-rasterizer"] },
  },
  projects: [
    { name: "setup", testMatch: /auth\.setup\.ts/ },
    {
      name: "desktop-light",
      dependencies: ["setup"],
      testIgnore: [/auth\.setup\.ts|story\.spec\.ts/, ...(ignoreSetup ? [ignoreSetup] : [])],
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
        colorScheme: "light",
        storageState: AUTH_FILE,
      },
    },
    {
      name: "mobile-dark",
      dependencies: ["setup"],
      testIgnore: [/auth\.setup\.ts|story\.spec\.ts/, ...(ignoreSetup ? [ignoreSetup] : [])],
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 390, height: 844 },
        colorScheme: "dark",
        hasTouch: true,
        storageState: AUTH_FILE,
      },
    },
    ...(setupURL
      ? (
          [
            ["setup-stack-desktop-light", 1280, 800, "light", false],
            ["setup-stack-mobile-dark", 390, 844, "dark", true],
          ] as const
        ).map(([name, width, height, colorScheme, hasTouch]) => ({
          name,
          dependencies: ["setup"],
          testMatch: SETUP_SPECS,
          use: {
            ...devices["Desktop Chrome"],
            baseURL: setupURL,
            viewport: { width, height },
            colorScheme,
            hasTouch,
            storageState: AUTH_FILE,
          },
        }))
      : []),
    // The end-to-end story (task 20.2) runs once in each combination of width and theme.
    ...(
      [
        ["story-1280-light", 1280, 800, "light", false],
        ["story-1280-dark", 1280, 800, "dark", false],
        ["story-390-light", 390, 844, "light", true],
        ["story-390-dark", 390, 844, "dark", true],
      ] as const
    ).map(([name, width, height, colorScheme, hasTouch]) => ({
      name,
      dependencies: ["setup"],
      testMatch: /story\.spec\.ts/,
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width, height },
        colorScheme,
        hasTouch,
        storageState: AUTH_FILE,
      },
    })),
  ],
});
