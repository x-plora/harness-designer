# Removing baseUrl from tsconfig.json

[Русский](TSCONFIG_BASEURL_PLAN.ru.md) · [Italiano](TSCONFIG_BASEURL_PLAN.it.md)

TypeScript deprecated `baseUrl`: the editor and future compiler versions warn that it stops working in TypeScript 7.0. The user approved dropping the option instead of suppressing the warning.

- [x] Remove `"baseUrl": "."` from `tsconfig.json`.
- [x] Make the `paths` pattern relative to the config: `"@/*": ["./src/*"]`. With `moduleResolution: "bundler"` a `paths` target needs no `baseUrl`.
- [x] Verify with `npx tsc --noEmit`, `npm run lint`, `npx prettier --check tsconfig.json` and a full `npm test` run.

The `@` aliases in `vite.config.ts`, `vite.production.config.ts` and `vitest.config.ts` are explicit, so builds and tests do not depend on `baseUrl`. All checks pass: typecheck and lint are clean, Prettier is satisfied, and all 1672 tests in 108 files pass.
