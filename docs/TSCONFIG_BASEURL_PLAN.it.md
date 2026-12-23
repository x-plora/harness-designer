# Rimozione di baseUrl da tsconfig.json

[English](TSCONFIG_BASEURL_PLAN.md) · [Русский](TSCONFIG_BASEURL_PLAN.ru.md)

TypeScript ha dichiarato `baseUrl` obsoleto: l'editor e le future versioni del compilatore mostrano un avviso che cesserà di funzionare in TypeScript 7.0. L'utente ha approvato la rimozione dell'opzione invece di silenziare l'avviso.

- [x] Rimuovere `"baseUrl": "."` da `tsconfig.json`.
- [x] Rendere il modello `paths` relativo alla configurazione: `"@/*": ["./src/*"]`. Con `moduleResolution: "bundler"` la destinazione di `paths` non richiede `baseUrl`.
- [x] Verificare con `npx tsc --noEmit`, `npm run lint`, `npx prettier --check tsconfig.json` e un'esecuzione completa di `npm test`.

Gli alias `@` in `vite.config.ts`, `vite.production.config.ts` e `vitest.config.ts` sono espliciti, quindi build e test non dipendono da `baseUrl`. Tutti i controlli passano: typecheck e lint puliti, Prettier soddisfatto, tutti i 1672 test in 108 file superati.
