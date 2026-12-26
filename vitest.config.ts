import { defineConfig } from "vitest/config";

const common = {
  setupFiles: ["./tools/test-setup/network-guard.ts"],
  exclude: ["**/node_modules/**", "**/.next/**", "e2e/**"],
};

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          ...common,
          name: "unit",
          include: ["**/*.test.{ts,tsx}"],
          exclude: [...common.exclude, "**/*.int.test.ts", "**/*.contract.test.ts"],
        },
      },
      {
        test: {
          ...common,
          name: "integration",
          include: ["**/*.int.test.ts"],
          // Every file makes its own database, so files run side by side. The Docker gate sets INT_WORKERS=1: its
          // 4 GB also hold the whole stack and a browser.
          maxWorkers: Number(process.env.INT_WORKERS ?? 4),
          testTimeout: 30_000,
          hookTimeout: 60_000,
        },
      },
      {
        test: {
          ...common,
          name: "contract",
          include: ["**/*.contract.test.ts"],
          testTimeout: 30_000,
        },
      },
    ],
  },
});
