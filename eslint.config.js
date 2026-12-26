import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/.next/**",
      "**/dist/**",
      "**/drizzle/**",
      "**/next-env.d.ts",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: {
        process: "readonly",
        console: "readonly",
        URL: "readonly",
        fetch: "readonly",
        Buffer: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        setInterval: "readonly",
        clearInterval: "readonly",
      },
    },
    rules: {
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    },
  },
  {
    // Websites get their answers from packages/core/src/website, whose one reader only knows visible posts.
    files: ["apps/web/src/app/api/content/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^(?!@studio/core/website/(http|guard|openapi)$|(\\.\\./)+lib/website$)",
              message: "Routes for websites only pass on what packages/core/src/website answers.",
            },
          ],
        },
      ],
    },
  },
  {
    // Mock servers read untyped JSON bodies from callers by design.
    files: ["tools/mock-servers/**/*.ts"],
    rules: { "@typescript-eslint/no-explicit-any": "off" },
  },
);
