# Prestazioni della navigazione SVG

[English](SVG_NAVIGATION_PERFORMANCE_PLAN.md) · [Русский](SVG_NAVIGATION_PERFORMANCE_PLAN.ru.md)

## Fase 1. Riutilizzo degli elementi SVG durante la navigazione

Ambito approvato: il disegno del cablaggio e lo schema elettrico, compresa la vista affiancata. Prima di questa fase, ogni ridisegno durante la navigazione ricreava gli elementi SVG. Conservare gli elementi esistenti e aggiornare la trasformazione della vista, aggiornando i livelli che dipendono dall'area visibile. Mantenere il funzionamento delle modifiche al documento, della selezione, del riconoscimento degli elementi sotto il puntatore, delle viste indipendenti e dell'esportazione.

- [x] Misurare l'editor attuale su una copia isolata del documento di lavoro `wire-harness.json`. Registrare FPS, tempi dei fotogrammi, carico della CPU e condizioni di prova.
- [x] Aggiornare `src/render/renderer.ts`, `src/render/schematic.ts` e `src/main.ts` per distinguere i cambi della vista dai ridisegni completi. Aggiornare l'anteprima dei fili sul disegno quando cambia l'area visibile e mantenere il ridisegno completo per le modifiche al contenuto e alla presentazione.
- [x] Estendere le verifiche di navigazione in `tests/navigation-viewport.test.ts` e aggiornare la documentazione dell'architettura nelle tre lingue.
- [x] Risolvere i problemi di compatibilità emersi dalla revisione. Distinguere gli eventi di navigazione dai motivi di modifica definiti dall'utente in `src/core/store.ts` e aggiornare esplicitamente le viste dopo i contributi al disegno in `src/plugins/host.ts`. Coprire questi casi con verifiche di regressione.
- [x] Verificare la navigazione in entrambe le viste e in modalità affiancata, la selezione, le modifiche e l'esportazione. Eseguire i test, il controllo dei tipi, il lint, entrambe le build web e aggiornare il grafo del codice.
- [x] Ripetere le misure nelle stesse condizioni e registrare i risultati. Valutare il compositing GPU tramite CSS in una fase successiva separata, sulla base dei risultati.

### Risultati delle misure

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

### Verifiche

- Superati 1.132 test dell'editor e 37 test desktop. Superati anche il controllo dei tipi, ESLint, entrambe le build web, il controllo della formattazione dei file modificati e l'aggiornamento del grafo del codice.
- Le prove Electron hanno coperto entrambe le viste, la navigazione affiancata, la selezione e l'evidenziazione, le modifiche e l'annullamento, il ridimensionamento, le viste nascoste e l'anteprima dei fili. L'SVG esportato era identico byte per byte a quello precedente alle modifiche.
- La prova isolata con Chrome 159.0.8154.108 ha confermato che una modifica di plugin con motivo `view` aggiorna entrambe le viste e che la registrazione o la revoca dei simboli e la registrazione dei colori aggiornano i disegni interessati. Risolti entrambi i problemi della revisione.
- Le misure utilizzavano eventi sintetici. I gesti su un trackpad fisico, Windows e l'interfaccia standalone richiedono verifiche di esecuzione separate.

## Fase 2. Compositing GPU tramite CSS

Esperimento approvato: sostituire le trasformazioni dei due gruppi SVG della vista con trasformazioni CSS e richiedere il compositing con `will-change: transform`. Conservare le coordinate della vista, il disegno SVG, l'interazione e l'esportazione. Confrontare l'implementazione attuale e quella candidata su copie isolate e mantenere la modifica nel progetto solo se le prestazioni migliorano senza regressioni.

- [x] Misurare la versione attuale sulla stessa copia del documento della fase 1, con gli stessi scenari di navigazione.
- [x] In una copia di prova, aggiornare `src/render/renderer.ts`, `src/render/schematic.ts`, `src/styles/app.css` e `tests/navigation-viewport.test.ts` per utilizzare trasformazioni CSS e un suggerimento di compositing sui due gruppi esistenti della scena.
- [x] Esaminare i livelli effettivamente composti da Chromium e confrontare FPS, intervalli tra fotogrammi, carico della CPU e metriche GPU disponibili con la versione iniziale.
- [x] Verificare nitidezza dell'immagine, selezione, modifiche ed esportazione. Se la modifica viene mantenuta, ripetere le verifiche di progetto e aggiornare il grafo del codice e la documentazione dell'architettura.
- [x] Registrare il risultato e la decisione relativa al mantenimento della modifica.

### Risultati delle misure

La build di riferimento proveniva dal commit `5d72bdb` e la variante candidata utilizzava trasformazioni CSS con `will-change: transform` su entrambi i gruppi SVG della vista. Entrambe le build utilizzavano il documento e l'ambiente Electron/macOS della fase 1, profili isolati nuovi e gli stessi dieci scenari con tre esecuzioni di 90 eventi per scenario. Le mediane qui sotto riportano riferimento → variante candidata. `TaskDuration` misura il tempo delle attività del thread principale del renderer e il tempo CPU del processo GPU misura il lavoro della CPU del processo GPU di Chromium tramite CDP. L'utilizzo hardware della GPU e l'allocazione della VRAM non sono stati misurati.

| Scenario                                                     |         FPS |     p95, ms | TaskDuration, ms | CPU processo GPU, ms |
| ------------------------------------------------------------ | ----------: | ----------: | ---------------: | -------------------: |
| Disegno, spostamento                                         | 60,0 → 60,0 | 17,3 → 17,2 |    283,9 → 335,3 |        254,7 → 158,2 |
| Disegno, zoom                                                | 60,0 → 60,0 | 17,5 → 17,6 |    705,4 → 727,7 |        247,4 → 435,3 |
| Schema, spostamento                                          | 60,0 → 60,0 | 17,5 → 17,5 |    162,8 → 282,1 |        336,5 → 207,4 |
| Schema, zoom                                                 | 60,0 → 60,0 | 17,4 → 16,8 |    361,9 → 396,6 |        373,5 → 383,0 |
| Viste affiancate, spostamento del disegno                    | 60,0 → 60,0 | 17,5 → 17,6 |    319,2 → 340,3 |        314,4 → 144,0 |
| Viste affiancate, zoom del disegno                           | 60,0 → 60,0 | 17,5 → 17,5 |    724,5 → 728,5 |        292,2 → 361,6 |
| Viste affiancate, spostamento dello schema                   | 60,0 → 60,0 | 17,5 → 16,9 |    209,4 → 192,3 |        293,1 → 156,4 |
| Viste affiancate, zoom dello schema                          | 60,0 → 60,0 | 17,1 → 17,3 |    407,5 → 374,2 |        302,4 → 371,0 |
| Viste affiancate, spostamento del disegno con anteprima fili | 60,0 → 60,0 | 17,5 → 17,6 |  1168,3 → 1282,0 |        314,1 → 657,3 |
| Viste affiancate, zoom del disegno con anteprima fili        | 55,7 → 52,9 | 33,3 → 33,3 |  1618,4 → 1698,4 |        369,2 → 747,4 |

Il LayerTree di Chromium ha confermato che il suggerimento `WillChangeTransform` creava livelli compositi separati per entrambi i gruppi della vista, portando il numero di livelli da 10 a 17 alle scale ordinarie e a 42 con zoom 2×. Il livello del disegno copriva la griglia di 12.000 × 12.000 unità. Con zoom 2× i suoi limiti riportati raggiungevano 21.832 × 14.538. Questi limiti descrivono il livello, mentre l'allocazione fisica dipende dalla suddivisione in tile. Nelle istantanee rilevate, la memoria residente del processo GPU è passata da circa 89 a 106 MiB alle scale ordinarie e da 104 a 128 MiB con zoom 2×.

La traccia di 60 eventi ha confermato una riduzione delle attività di rasterizzazione durante lo spostamento del disegno con viste affiancate (296 → 124). Lo zoom ne ha aumentato il numero (292 → 801), soprattutto con l'anteprima dei fili (295 → 1.447). Gli FPS di quest'ultimo scenario variavano tra le esecuzioni (52,9 FPS nella serie completa della variante e 56,3 FPS nella ripetizione breve). In entrambe, il tempo CPU del processo GPU risultava circa doppio con il suggerimento attivo. Una ripetizione breve con `will-change: auto` ha ripristinato la disposizione a 10 livelli e ha prodotto 58,1 FPS durante lo zoom con anteprima. Questo piccolo miglioramento non è stato confermato da una ripetizione indipendente.

La build sperimentale ha superato 86 test mirati, il controllo dei tipi, ESLint e il controllo della formattazione dei file modificati. La revisione e le prove Electron hanno confermato coordinate equivalenti sullo schermo, nitidezza dei dettagli, selezione, modifiche e annullamento, indipendenza delle viste, ridimensionamento, viste nascoste, anteprima dei fili ed esportazione SVG identica byte per byte. La differenza massima misurata nelle due matrici della vista era 1,49 × 10⁻⁸ e il valore RMSE normalizzato massimo delle schermate era 0,00152.

**Decisione:** mantenere l'implementazione delle trasformazioni SVG della fase 1. Il suggerimento CSS ha creato i livelli e ha portato benefici nello spostamento, ma il lavoro aggiuntivo di rasterizzazione e il costo del processo GPU durante lo zoom e l'anteprima dei fili hanno superato tali benefici negli scenari provati. Il CSS senza il suggerimento non ha dimostrato né la creazione di livelli compositi distinti né un miglioramento ripetibile. La variante candidata è rimasta nella copia isolata di prova. Per il progetto principale, questa fase registra i risultati dell'esperimento nel piano.

## Fase 3. Prestazioni dell'anteprima dei fili

Ambito approvato: l'anteprima dei fili sul disegno del cablaggio. Durante lo spostamento della vista l'anteprima attuale ricalcola i percorsi, le curve e le marcature colorate e sostituisce gli elementi SVG. Conservare la geometria preparata finché documento e selezione sono attuali. Riutilizzare i percorsi SVG e aggiornare solo le marcature colorate visibili e gli elementi cambiati, mantenendo geometria, ordine dei livelli, colori e regole di visibilità.

- [x] Misurare la versione attuale sul documento isolato utilizzato nelle fasi precedenti.
- [x] Aggiornare `src/render/wires.ts` e `src/render/renderer.ts` per conservare la geometria dell'anteprima selezionata e riutilizzare gli elementi SVG durante i cambi della vista. Aggiornare l'anteprima quando cambiano i dati da cui deriva o la presentazione. Mantenere le regole di visibilità e di dimensione delle marcature e continuare a escludere l'anteprima dall'esportazione.
- [x] Estendere le verifiche di regressione della navigazione e dell'anteprima per coprire il riutilizzo, i limiti di visibilità, lo zoom, le modifiche al documento e alla selezione e i ridisegni completi.
- [x] Ripetere le misure nelle stesse condizioni. Confrontare con il riferimento la geometria dell'anteprima, le modifiche e l'esportazione. Verificare il progetto e aggiornare il grafo del codice e la documentazione dell'architettura.
- [x] Registrare i risultati della terza fase.

### Risultati delle misure

Il commit di riferimento `ecae179` e la variante candidata sono stati misurati sulla stessa copia isolata del documento e nello stesso ambiente Electron/macOS delle fasi precedenti. Gli esperimenti utilizzavano profili nuovi e gli stessi dieci scenari con tre esecuzioni di 90 eventi per scenario. Le mediane qui sotto riportano riferimento → variante candidata.

| Scenario                                                     |         FPS |     p95, ms | TaskDuration, ms |
| ------------------------------------------------------------ | ----------: | ----------: | ---------------: |
| Disegno, spostamento                                         | 60,0 → 60,0 | 17,2 → 16,8 |    308,6 → 289,4 |
| Disegno, zoom                                                | 60,0 → 60,0 | 17,4 → 16,8 |    726,4 → 696,7 |
| Schema, spostamento                                          | 60,0 → 60,0 | 16,8 → 16,8 |    165,0 → 139,6 |
| Schema, zoom                                                 | 60,0 → 60,0 | 16,8 → 16,8 |    374,5 → 350,5 |
| Viste affiancate, spostamento del disegno                    | 60,0 → 60,0 | 16,8 → 16,9 |    324,0 → 290,6 |
| Viste affiancate, zoom del disegno                           | 60,0 → 60,0 | 17,4 → 16,8 |    707,4 → 711,3 |
| Viste affiancate, spostamento dello schema                   | 60,0 → 60,0 | 17,5 → 16,8 |    175,5 → 168,0 |
| Viste affiancate, zoom dello schema                          | 60,0 → 60,0 | 17,2 → 16,8 |    386,7 → 369,4 |
| Viste affiancate, spostamento del disegno con anteprima fili | 60,0 → 60,0 | 17,5 → 17,3 |  1273,0 → 1152,4 |
| Viste affiancate, zoom del disegno con anteprima fili        | 58,1 → 60,0 | 17,7 → 17,2 |  1504,7 → 1276,6 |

Nello scenario di spostamento del disegno con anteprima, il tempo delle attività del thread principale è diminuito del 9,5% e il tempo JavaScript da 297,7 a 214,7 ms. Nello scenario di zoom con anteprima, il tempo delle attività del thread principale è diminuito del 15,2%, il tempo JavaScript da 298,9 a 217,7 ms e il tempo di layout da 853,9 a 721,5 ms. Il tempo CPU del processo GPU era simile in entrambe le versioni. Una traccia separata di 60 eventi non ha confermato un'accelerazione della rasterizzazione.

Nella prova delle mutazioni su 90 eventi di spostamento con anteprima, prima della modifica sono stati aggiunti 2.944 percorsi e rimossi altrettanti, mentre dopo ne sono stati aggiunti e rimossi 2. Durante lo zoom i conteggi corrispondenti sono passati da 2.307 a 5. Tutti i 33 percorsi iniziali sono rimasti gli stessi oggetti DOM alla fine di entrambi gli scenari della variante candidata. In precedenza nessuno rimaneva. I percorsi delle marcature colorate continuano ad aggiornare i loro attributi `d` quando cambiano le marcature visibili.

Una verifica comparativa dei ridisegni completi a scala 0,15 utilizzava tre esecuzioni di dieci ridisegni o coppie di selezioni. Il tempo mediano del ridisegno sincrono era 14,0 → 14,2 ms per il documento reale con 30 fili, 5,2 → 5,6 ms per un documento sintetico con 60 fili multicolore e 120 percorsi visibili dell'anteprima, e 5,4 → 5,8 ms quando tutti questi percorsi erano fuori dall'area visibile. La latenza mediana di aggiornamento visibile restava di circa 33,3 ms per i ridisegni completi, e la latenza di selezione restava simile o migliorava. La cache aggiunge un piccolo costo alla preparazione di un ridisegno completo a basso zoom.

### Verifiche e decisione

La variante candidata è stata mantenuta nel progetto. I 256 stati del confronto geometrico, comprese le combinazioni da uno a quattro colori, i raccordi e le curve, le soglie del livello di dettaglio, i limiti di visibilità, i temi e i cambi della selezione, coincidevano con il riferimento nell'ordine e negli attributi dei percorsi. Superate le prove Electron di navigazione, selezione, modifiche e annullamento, ridimensionamento, ritorno da viste nascoste, anteprima e modifica in linea. L'esportazione SVG era identica byte per byte al riferimento. Le schermate di anteprima coincidevano alla scala bassa e mostravano differenze trascurabili alle altre scale. Una prova isolata con Chrome 159 ha confermato che la registrazione di un colore da parte di un plugin aggiorna l’anteprima attiva e rimane valida durante la navigazione.

Superate le verifiche complete sui sorgenti attuali, compresa la modifica indipendente dell'interfaccia del commit `6212868`: 1.134 test dell'editor, 37 test desktop, TypeScript, ESLint, entrambe le build web, formattazione dei file modificati e aggiornamento del grafo del codice. I gesti su un trackpad fisico, Windows e l'interfaccia standalone richiedono verifiche di esecuzione separate.
