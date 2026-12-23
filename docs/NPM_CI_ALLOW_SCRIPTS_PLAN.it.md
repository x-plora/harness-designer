# Creazione del pacchetto con `allow-scripts` globale nel npmrc

[English](NPM_CI_ALLOW_SCRIPTS_PLAN.md) · [Русский](NPM_CI_ALLOW_SCRIPTS_PLAN.ru.md)

`npm run package:win` falliva subito con `EALLOWSCRIPTS`: `npm run` esporta il valore `allow-scripts` del file globale `~/.npmrc` verso gli script figli come `npm_config_allow_scripts`, e npm 11.19 rifiuta lo strato env di `allow-scripts` nel `npm ci` annidato con ambito di progetto, suggerendo il `package.json` o il `.npmrc` del progetto. Il valore `frida` nel profilo dello sviluppatore non riguarda questo progetto, quindi l'impostazione globale resta invariata. L'utente ha approvato la correzione negli script di creazione del pacchetto.

- [x] Aggiungere `scripts/npm-ci.mjs`: copiare l'ambiente senza `npm_config_allow_scripts` e `NPM_CONFIG_ALLOW_SCRIPTS`, eseguire `npm ci` con gli argomenti ricevuti tramite `npm_node_execpath` + `npm_execpath` (percorso alternativo: `npm`, con shell su win32) e propagare il codice di uscita o il segnale.
- [x] In `package:win` e `package:mac` sostituire la chiamata `npm ci --include=dev --no-audit --no-fund` con `node scripts/npm-ci.mjs --include=dev --no-audit --no-fund`. Gli altri passaggi e argomenti restano invariati.
- [x] Verificare lo scenario originale con `npm run package:win` fino all'artefatto finale, l'esecuzione diretta dell'helper senza wrapper npm, la propagazione del codice diverso da zero, `npx prettier --check scripts/npm-ci.mjs package.json` e `npm run lint`. Aggiornare il grafo del codice.

Una modifica al `.npmrc` o al `package.json` del progetto non chiude da sola lo scenario originale: lo strato env ha la precedenza e genera comunque l'eccezione. Nel progetto non è dichiarata alcuna politica `allowScripts`, quindi gli script non elencati continuano a essere eseguiti per impostazione predefinita, compreso il postinstall di `fsevents` su macOS.

Verificato: `npm run package:win` con `allow-scripts=frida` nel npmrc globale è uscito con codice 0 due volte, la build ha raggiunto `dist-desktop\Harness Designer-win32-x64`, `node scripts/smoke-desktop.mjs` ha restituito `HARNESS_SMOKE_OK win32 x64 packaged=true`, il lockfile è invariato e `npm run lint` con Prettier sono puliti. Limiti: su Windows il percorso alternativo senza `npm_execpath` stampa l'avviso DEP0190 (args con shell), mentre `npm.cmd` senza shell dà `EINVAL` su Node 24; la traduzione del segnale produce codice 1 su win32; `graphify-out` non ha nodi `*.mjs`, quindi `graphify update .` non indicizza questo helper.
