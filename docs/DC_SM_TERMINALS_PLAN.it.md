# Aggiornamento del catalogo dei contatti DC SM

[English](DC_SM_TERMINALS_PLAN.md) · [Русский](DC_SM_TERMINALS_PLAN.ru.md)

L'aggiornamento approvato aggiunge due contatti JST SM a X-Components e usa le regole di compatibilità esistenti dei connettori. Entrambi i contatti accettano cavi di sezione 0,08–0,33 mm² secondo il [catalogo JST](https://www.jst-mfg.com/product/pdf/eng/eSM.pdf#page=2). L'utente ha confermato l'associazione ai due corpi DC SM.

- [x] Aggiungere le descrizioni JSON di `SYM-001T-P0.6(N)` (maschio) e `SHF-001T-0.8BS` (femmina) in `libs/x-components/terminals/`, con i nomi nelle tre lingue e i riferimenti alle quattro viste SVG fornite.
- [x] Aggiornare `dc-sm-4p-latch.json` per selezionare il contatto maschio e `dc-sm-4p-panel.json` per selezionare il contatto femmina in tutte e quattro le posizioni tramite `compatibleTerminalIds`.
- [x] Incrementare la versione in `libs/x-components/library.json` da 5 a 6.
- [x] Aggiornare `tests/component-library.test.ts` e `tests/connector-end-protection.test.ts` per usare un corpo senza limitazioni nei test di selezione libera e verificare le nuove restrizioni DC SM in tutte le posizioni.
- [x] Generare e verificare `dist-library/x-components.hdlib`, controllare la selezione dei contatti ed eseguire i test di regressione.

Dopo la verifica, eseguire il commit locale delle modifiche approvate e inviarlo al repository remoto.
