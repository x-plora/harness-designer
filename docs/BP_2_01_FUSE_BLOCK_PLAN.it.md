# Piano di implementazione del blocco portafusibili BP-2-01

[English](BP_2_01_FUSE_BLOCK_PLAN.md) · [Русский](BP_2_01_FUSE_BLOCK_PLAN.ru.md)

Il piano è stato approvato il 22 dicembre 2026 ed è stato realizzato il 23 dicembre 2026. Chiarimento del 23 dicembre 2026: la vista anteriore è orientata F1–F6 da sinistra a destra e lo schema mostra solo la commutazione delle sedi.

## 1. Modello dell'apparecchiatura

Il tipo `equipment` esistente rappresenta i dispositivi con cavo di fabbrica. Estenderlo alle apparecchiature con collegamento diretto dei fili, riutilizzando i modelli esistenti di contatti, fili e terminazioni.

- [x] Descrivere il BP-2-01 (3722.285) utilizzando la [descrizione fornita](BP-2-01_SVG/BP-2-01_README.md) e le viste SVG.
- [x] Definire 19 terminali fisici con assegnazione individuale delle terminazioni e 8 nodi elettrici interni. A1.1 e A1.2 sono collegati. A2–A6 condividono una barra conduttrice. Ogni coppia B1.1/B1.2, …, B6.1/B6.2 costituisce un nodo separato.
- [x] Definire 6 sedi per fusibili F1–F6. F1 collega i nodi A1 e B1 tramite un fusibile. F2–F6 collegano la barra comune A2–A6 ai rispettivi nodi B2–B6. Una sede vuota corrisponde a un circuito aperto.
- [x] Registrare le coordinate dei terminali fisici e delle sedi nelle viste SVG. Estendere l'analisi degli indirizzi dei contatti per supportare le designazioni con un punto, ad esempio `A1.1`.

## 2. Libreria dei componenti

- [x] Aggiungere la descrizione JSON del BP-2-01 in `libs/x-components/equipment/` e i riferimenti a `BP-2-01_connector_side.svg` e `BP-2-01_fuse_side.svg`.
- [x] Spostare i 13 SVG dei fusibili ATO forniti da `libs/x-components/equipment/` a `libs/x-components/fuses/` e creare le voci di catalogo per le rispettive correnti nominali da 1 a 40 A.
- [x] Incrementare la versione di X-Components da 7 a 8.

## 3. Rappresentazione nell'editor

![Viste fornite del BP-2-01](BP-2-01_SVG/BP-2-01_preview.png)

- [x] Inserire il blocco tramite il comando **Inserisci apparecchiatura elettrica** con designazioni automatiche FB1, FB2 e successive.
- [x] Collegare i fili dello schema ai terminali fisici della vista posteriore. Assegnare contatti e guaine termorestringenti tramite la finestra di terminazione esistente.
- [x] Disegnare i fusibili colorati sulla vista anteriore del corpo aperto, in corrispondenza delle coordinate delle sedi. Disporre le sedi F1–F6 da sinistra a destra, come i terminali sulla vista posteriore.
- [x] Visualizzare i collegamenti attraverso i fusibili installati nelle sedi F1–F6 senza elencare le barre conduttrici interne.

## 4. Gestione dei fusibili

- [x] Aprire la selezione dalla libreria dei fusibili ATO facendo clic su una sede. Supportare le sedi vuote.
- [x] Visualizzare la posizione, il colore e la corrente nominale del fusibile scelto. Aggiornare le viste SVG, lo schema e la distinta base dopo la sostituzione.
- [x] Memorizzare le assegnazioni delle sedi in modo indipendente per ogni esemplare del blocco. Le correnti nominali nell'esempio fornito sono illustrative. L'utente sceglie i fusibili effettivi.

## 5. Distinta base e salvataggio

- [x] Includere nella distinta base un esemplare BP-2-01, i fusibili installati per corrente nominale, i contatti assegnati e le guaine termorestringenti dei fili collegati. Le barre conduttrici interne fanno parte del blocco.
- [x] Supportare salvataggio, riapertura, copia, eliminazione, annullamento e ripristino tramite il meccanismo esistente di salvataggio delle descrizioni dei componenti nel disegno.

## 6. Moduli interessati

| Area                   | File e cartelle                                                                                                       |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Catalogo               | `libs/x-components/`, `shared/component-library.mjs`                                                                  |
| Modello                | `src/core/types.ts`, `src/core/equipment.ts`, `src/core/component-library.ts`                                         |
| Contatti e salvataggio | `src/core/doc.ts`, `src/core/connector-end-protection.ts`, `src/core/clipboard.ts`, `src/core/document-components.ts` |
| Interfaccia            | `src/ui/equipment.ts`, `src/ui/schematic.ts`, `src/ui/contextmenu.ts`                                                 |
| Visualizzazione        | `src/render/equipment.ts`, `src/render/schematic.ts`, `src/render/renderer.ts`                                        |
| Distinta base          | `src/core/production-bom.ts`, `src/core/production-assembly.ts`                                                       |
| Localizzazione         | `src/i18n/en.ts`, `src/i18n/it.ts`, `src/i18n/ru.ts`                                                                  |
| Verifiche              | `tests/`, `electron/`                                                                                                 |

## 7. Verifica

- [x] Verificare i collegamenti a tutti i 19 terminali fisici, gli indirizzi dei contatti con punti, l'ordine delle sedi F1–F6 e i collegamenti interni.
- [x] Verificare l'assegnazione e lo svuotamento indipendenti di tutte e sei le sedi, la visualizzazione delle correnti nominali e dei colori e il ricalcolo della distinta base.
- [x] Verificare salvataggio, riapertura, copia, eliminazione, annullamento, ripristino e compatibilità dei disegni esistenti.
- [x] Eseguire i test di regressione completi, il controllo dei tipi, il lint, la compilazione dell'editor, la compilazione e la verifica della libreria, le verifiche dell'interfaccia in Electron e l'aggiornamento del grafo del progetto.
