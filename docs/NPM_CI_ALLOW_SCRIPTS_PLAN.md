# Packaging with a global `allow-scripts` npmrc entry

[Русский](NPM_CI_ALLOW_SCRIPTS_PLAN.ru.md) · [Italiano](NPM_CI_ALLOW_SCRIPTS_PLAN.it.md)

`npm run package:win` failed right away with `EALLOWSCRIPTS`: `npm run` exports the `allow-scripts` value from the global `~/.npmrc` to child scripts as `npm_config_allow_scripts`, and npm 11.19 rejects the env layer of `allow-scripts` in the nested project-scoped `npm ci`, recommending the project `package.json` or `.npmrc` instead. The `frida` value in the developer profile does not belong to this project, so the global setting stays untouched. The user approved fixing the packaging scripts.

- [x] Add `scripts/npm-ci.mjs`: copy the env without `npm_config_allow_scripts` and `NPM_CONFIG_ALLOW_SCRIPTS`, run `npm ci` with the passed arguments through `npm_node_execpath` + `npm_execpath` (fallback: `npm`, with a shell on win32) and propagate the exit code or signal.
- [x] In `package:win` and `package:mac` replace the `npm ci --include=dev --no-audit --no-fund` call with `node scripts/npm-ci.mjs --include=dev --no-audit --no-fund`. The remaining steps and arguments stay the same.
- [x] Verify the original scenario with `npm run package:win` up to a finished artifact, a direct helper run without the npm wrapper, non-zero code propagation, `npx prettier --check scripts/npm-ci.mjs package.json` and `npm run lint`. Update the code graph.

A project `.npmrc` or `package.json` change alone does not close the original scenario: the env layer wins and still throws. No `allowScripts` policy is declared in the project, so unordered package scripts keep running by default, including the `fsevents` postinstall on macOS.

Verified: `npm run package:win` with `allow-scripts=frida` in the global npmrc exited with code 0 twice, the build reached `dist-desktop\Harness Designer-win32-x64`, `node scripts/smoke-desktop.mjs` returned `HARNESS_SMOKE_OK win32 x64 packaged=true`, the lockfile is unchanged, and `npm run lint` plus Prettier are clean. Limitations: on Windows the `npm_execpath`-less fallback prints the DEP0190 warning (args with shell), while `npm.cmd` without a shell throws `EINVAL` on Node 24; signal translation yields code 1 on win32; `graphify-out` has no `*.mjs` nodes, so `graphify update .` does not index this helper.
