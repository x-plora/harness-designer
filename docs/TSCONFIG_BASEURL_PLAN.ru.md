# Удаление baseUrl из tsconfig.json

[English](TSCONFIG_BASEURL_PLAN.md) · [Italiano](TSCONFIG_BASEURL_PLAN.it.md)

TypeScript объявил `baseUrl` устаревшим: редактор и будущие версии компилятора выдают предупреждение с отказом работы в TypeScript 7.0. Пользователь утвердил отказ от опции вместо подавления предупреждения.

- [x] Убрать `"baseUrl": "."` из `tsconfig.json`.
- [x] Перевести шаблон `paths` на путь относительно конфигурации: `"@/*": ["./src/*"]`. При `moduleResolution: "bundler"` цель `paths` не требует `baseUrl`.
- [x] Проверить `npx tsc --noEmit`, `npm run lint`, `npx prettier --check tsconfig.json` и полный прогон `npm test`.

Алиасы `@` в `vite.config.ts`, `vite.production.config.ts` и `vitest.config.ts` заданы явно, поэтому сборка и тесты не зависят от `baseUrl`. Проверки пройдены: typecheck и lint без ошибок, Prettier доволен, все 1672 теста в 108 файлах проходят.
