# Installazione delle dipendenze per il pacchetto macOS

[English](MAC_BUILD_DEPENDENCIES_PLAN.md) · [Русский](MAC_BUILD_DEPENDENCIES_PLAN.ru.md)

Il comando attuale per il pacchetto macOS non riesce se mancano le dipendenze locali dopo un aggiornamento del repository. L'utente ha approvato l'installazione automatica delle dipendenze prima della creazione del pacchetto per macOS arm64.

- [x] In `package.json`, anteporre `npm install --include=dev --no-audit --no-fund` a `package:mac`, quindi eseguire in sequenza la build web e la creazione del pacchetto desktop esistenti. Interrompere il comando se l'installazione non riesce. Verificare eventuali modifiche a `package-lock.json` prodotte da npm.
- [x] Documentare l'installazione automatica delle dipendenze nella sezione desktop di tutte e tre le versioni del README.
- [x] Eseguire `npm run package:mac` su Apple Silicon, verificare l'app generata e il suo avvio con un profilo isolato, eseguire i test desktop e dell'editor e aggiornare il grafo del codice.

La build ha installato 75 pacchetti e prodotto l'app arm64 con Electron 45.8.1. Il lockfile è rimasto invariato. L'editor si è caricato correttamente sia avviando l'eseguibile sia tramite macOS LaunchServices, con profili temporanei. Tutti i 1081 test dell'editor sono passati. Uno dei 37 test desktop fallisce anche nel commit precedente quando il percorso della directory temporanea di macOS inizia con `/var/`; tutti e 37 passano usando il percorso canonico `/private/var/`. Il grafo del codice è stato aggiornato.
