# Prestazioni della navigazione SVG — fase 1

[English](SVG_NAVIGATION_PERFORMANCE_PLAN.md) · [Русский](SVG_NAVIGATION_PERFORMANCE_PLAN.ru.md)

Ambito approvato: il disegno del cablaggio e lo schema elettrico, compresa la vista affiancata. Prima di questa fase, ogni ridisegno durante la navigazione ricreava gli elementi SVG. Conservare gli elementi esistenti e aggiornare la trasformazione della vista, aggiornando i livelli che dipendono dall'area visibile. Mantenere il funzionamento delle modifiche al documento, della selezione, del riconoscimento degli elementi sotto il puntatore, delle viste indipendenti e dell'esportazione.

- [x] Misurare l'editor attuale su una copia isolata del documento di lavoro `wire-harness.json`. Registrare FPS, tempi dei fotogrammi, carico della CPU e condizioni di prova.
- [x] Aggiornare `src/render/renderer.ts`, `src/render/schematic.ts` e `src/main.ts` per distinguere i cambi della vista dai ridisegni completi. Aggiornare l'anteprima dei fili sul disegno quando cambia l'area visibile e mantenere il ridisegno completo per le modifiche al contenuto e alla presentazione.
- [x] Estendere le verifiche di navigazione in `tests/navigation-viewport.test.ts` e aggiornare la documentazione dell'architettura nelle tre lingue.
- [x] Risolvere i problemi di compatibilità emersi dalla revisione. Distinguere gli eventi di navigazione dai motivi di modifica definiti dall'utente in `src/core/store.ts` e aggiornare esplicitamente le viste dopo i contributi al disegno in `src/plugins/host.ts`. Coprire questi casi con verifiche di regressione.
- [x] Verificare la navigazione in entrambe le viste e in modalità affiancata, la selezione, le modifiche e l'esportazione. Eseguire i test, il controllo dei tipi, il lint, entrambe le build web e aggiornare il grafo del codice.
- [x] Ripetere le misure nelle stesse condizioni e registrare i risultati. Valutare il compositing GPU tramite CSS in una fase successiva separata, sulla base dei risultati.

## Risultati delle misure

Electron 45.8.1 (Chromium 156.0.8078.157), macOS 27.3 arm64, Apple M5, area della vista 1200 × 760 pixel CSS, DPR 2. Il compositing e la rasterizzazione GPU tramite Metal erano attivi in entrambe le versioni. La stessa copia isolata del documento conteneva 40 nodi, 39 rami, 23 tabelle e 30 fili. Entrambe le build utilizzavano la stessa istantanea dei sorgenti, con le sole modifiche della fase 1. Le altre applicazioni sono rimaste aperte.

Ogni scenario prevedeva 24 fotogrammi di riscaldamento e tre esecuzioni di 90 eventi sintetici della rotella, uno per fotogramma, invertendo la direzione a metà. Lo spostamento utilizzava delta in pixel `(8, 3)`, lo zoom utilizzava `Ctrl` e delta verticale 3. Le scale iniziali erano 0,35 sul disegno e 0,45 sullo schema. La tabella riporta la mediana delle esecuzioni, prima → dopo. Gli FPS misurano la cadenza di `requestAnimationFrame`, p95 è il 95º percentile dell'intervallo tra fotogrammi e `TaskDuration` di CDP è il tempo cumulativo delle attività sul thread principale del renderer per 90 eventi.

| Scenario                                                     |         FPS |     p95, ms | TaskDuration, ms |
| ------------------------------------------------------------ | ----------: | ----------: | ---------------: |
| Disegno, spostamento                                         | 40,6 → 60,0 | 33,4 → 16,8 |   2226,1 → 301,8 |
| Disegno, zoom                                                | 34,2 → 60,0 | 49,9 → 16,8 |   2602,2 → 713,4 |
| Schema, spostamento                                          | 60,0 → 60,0 | 17,5 → 16,9 |    738,3 → 159,4 |
| Schema, zoom                                                 | 60,0 → 60,0 | 17,4 → 17,0 |    765,8 → 373,7 |
| Viste affiancate, spostamento del disegno                    | 24,5 → 60,0 | 50,7 → 16,8 |   3700,3 → 330,8 |
| Viste affiancate, zoom del disegno                           | 25,5 → 60,0 | 50,8 → 17,2 |   3569,9 → 730,8 |
| Viste affiancate, spostamento dello schema                   | 60,0 → 60,0 | 17,5 → 17,0 |    736,1 → 235,6 |
| Viste affiancate, zoom dello schema                          | 60,0 → 60,0 | 17,6 → 16,8 |    833,2 → 424,1 |
| Viste affiancate, spostamento del disegno con anteprima fili | 27,6 → 60,0 | 50,0 → 17,4 |  3298,7 → 1174,7 |
| Viste affiancate, zoom del disegno con anteprima fili        | 27,4 → 56,8 | 50,0 → 33,3 |  3318,5 → 1565,5 |

In una prova separata di 24 eventi per scenario, il numero di sostituzioni complete dei figli delle scene SVG è sceso a zero. In precedenza, la navigazione del disegno con le viste affiancate ricostruiva entrambe le scene 24 volte ciascuna. Nei due scenari con anteprima dei fili continua ad aggiornarsi il relativo livello dipendente dalla vista. Il compositing GPU tramite CSS rimane un esperimento separato per la fase successiva.

## Verifiche

- Superati 1.132 test dell'editor e 37 test desktop. Superati anche il controllo dei tipi, ESLint, entrambe le build web, il controllo della formattazione dei file modificati e l'aggiornamento del grafo del codice.
- Le prove Electron hanno coperto entrambe le viste, la navigazione affiancata, la selezione e l'evidenziazione, le modifiche e l'annullamento, il ridimensionamento, le viste nascoste e l'anteprima dei fili. L'SVG esportato era identico byte per byte a quello precedente alle modifiche.
- La prova isolata con Chrome 159.0.8154.108 ha confermato che una modifica di plugin con motivo `view` aggiorna entrambe le viste e che la registrazione o la revoca dei simboli e la registrazione dei colori aggiornano i disegni interessati. Risolti entrambi i problemi della revisione.
- Le misure utilizzavano eventi sintetici. I gesti su un trackpad fisico, Windows e l'interfaccia standalone richiedono verifiche di esecuzione separate.
