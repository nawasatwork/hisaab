import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // Money and sync code must never hide a dropped promise.
      "no-console": ["warn", { allow: ["warn", "error"] }],
      eqeqeq: ["error", "always"],
    },
  },
  {
    // src/domain is pure TypeScript: split maths, debt simplification, sync rules.
    // It must not depend on React, Next, the database or the browser, so it can
    // be property-tested quickly and shared by client and server unchanged.
    files: ["src/domain/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["react", "react-*", "next", "next/*"],
              message: "src/domain must stay framework-free.",
            },
            {
              group: ["@/db", "@/db/*", "drizzle-orm", "drizzle-orm/*", "pg"],
              message: "src/domain must not touch the database.",
            },
            {
              group: ["@/app/*", "@/components/*"],
              message: "src/domain must not import UI code.",
            },
          ],
        },
      ],
    },
  },
  // Turns off formatting rules that would fight Prettier. Must stay last.
  prettier,
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "coverage/**",
    // Built from src/pwa/sw.ts by scripts/build-sw.ts.
    "public/sw.js",
    "playwright-report/**",
    "test-results/**",
    ".lighthouseci/**",
    "realtime/**",
  ]),
]);

export default eslintConfig;
