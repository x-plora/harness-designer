[Italiano](MACOS_TEST_TMPDIR_PLAN.it.md) | [Русский](MACOS_TEST_TMPDIR_PLAN.ru.md)

# Plan: fix the desktop file test on macOS

- **Current behavior:** `missing restored sources retain their capability and protection without being recreated` fails with `stale` because the temporary directory is reached through a symlink.
- **Expected behavior:** the test passes; application behavior does not change.
- **File:** `electron/files.test.mjs`.

## Steps

1. [x] In `fixture`, resolve the temporary directory with `fs.realpath` right after `mkdtemp`.

## Verification

Run `npm run test:desktop` with the default `TMPDIR`.

Result: 131 of 131 tests passed.
