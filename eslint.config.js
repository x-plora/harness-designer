import js from "@eslint/js";
import tseslint from "typescript-eslint";
import prettier from "eslint-config-prettier";

/**
 * Type checking is already strict in `tsconfig.json`, so what matters here are
 * the rules the compiler does not cover: code evaluated at runtime, forgotten
 * promises, leftover diagnostics.
 *
 * `eslint-config-prettier` comes last: it switches off the purely formatting
 * rules, which are Prettier's business.
 */
export default tseslint.config(
  {
    ignores: [
      "dist/",
      "dist-native/",
      "dist-standalone/",
      "dist-desktop/",
      "dist-library/",
      "node_modules/",
      "coverage/",
      "public/plugins/",
      "docs/",
      "vendor/",
      ".kilo/",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      // The plugin system evaluates code: the exemption is local and documented
      // where it happens, not a blanket permission.
      "no-implied-eval": "error",
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unnecessary-condition": "off",
      // Browser APIs often return promises nobody here cares about; declaring
      // that with `void` stays compulsory.
      "@typescript-eslint/no-floating-promises": ["error", { ignoreVoid: true }],
      "no-console": ["warn", { allow: ["warn", "error"] }],
      // `String(v)` over an unknown value is how normalization accepts any
      // file: "[object Object]" in place of an object is exactly the intended
      // fallback, not an oversight.
      "@typescript-eslint/no-base-to-string": "off",
      // Plugins hand over functions, not methods bound to an object: the public
      // contract has no `this`.
      "@typescript-eslint/unbound-method": "off",
    },
  },
  {
    // `core` is the pure model layer: dependencies point downwards into it, never
    // back towards DOM, rendering, files, interface, application or service layers.
    files: ["src/core/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: [
                "@/render",
                "@/render/**",
                "@/io",
                "@/io/**",
                "@/ui",
                "@/ui/**",
                "@/app",
                "@/app/**",
                "@/plugins",
                "@/plugins/**",
                "@/production",
                "@/production/**",
                "../render",
                "../render/**",
                "../io",
                "../io/**",
                "../ui",
                "../ui/**",
                "../app",
                "../app/**",
                "../plugins",
                "../plugins/**",
                "../production",
                "../production/**",
                "./render",
                "./render/**",
                "./io",
                "./io/**",
                "./ui",
                "./ui/**",
                "./app",
                "./app/**",
                "./plugins",
                "./plugins/**",
                "./production",
                "./production/**",
              ],
              message:
                "src/core must stay independent of render, io, ui, app, plugins and production; dependencies point downwards.",
            },
          ],
        },
      ],
    },
  },
  {
    // Configuration files run in Node, outside the type program.
    files: ["*.config.ts", "*.config.js"],
    ...tseslint.configs.disableTypeChecked,
  },
  {
    // Electron main/preload scripts run outside the browser TypeScript program.
    files: ["electron/**/*.{mjs,cjs}", "scripts/**/*.mjs", "shared/component-*.mjs"],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: {
      parserOptions: { projectService: false, project: false },
      globals: {
        process: "readonly",
        require: "readonly",
        module: "readonly",
        __dirname: "readonly",
        __filename: "readonly",
        console: "readonly",
        Buffer: "readonly",
        URL: "readonly",
        Request: "readonly",
        Response: "readonly",
        Headers: "readonly",
        fetch: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        setInterval: "readonly",
        clearInterval: "readonly",
        setImmediate: "readonly",
        structuredClone: "readonly",
        TextEncoder: "readonly",
        TextDecoder: "readonly",
        AbortController: "readonly",
      },
    },
    rules: {
      ...tseslint.configs.disableTypeChecked.rules,
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  {
    // The local tab strip runs in the isolated shell renderer.
    files: ["electron/tabs.mjs"],
    languageOptions: { globals: { window: "readonly", document: "readonly" } },
  },
  {
    // The print template is shared by the bundled editor and Electron.
    files: ["shared/**/*.mjs"],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: { parserOptions: { projectService: false, project: false } },
  },
  prettier,
);
