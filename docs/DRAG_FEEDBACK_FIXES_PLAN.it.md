# Riscontro del trascinamento e difetti rilevati

[English](DRAG_FEEDBACK_FIXES_PLAN.md) · [Русский](DRAG_FEEDBACK_FIXES_PLAN.ru.md)

L'utente segnala difetti di trascinamento e allunga l'elenco man mano che emergono. Ogni voce si implementa dopo la sua approvazione; i controlli comuni girano in blocco sui file toccati. Nessun commit viene creato finché l'utente non lo chiede.

## 1. Il riquadro di un componente nello schema non segue il puntatore

Premendo e trascinando il riquadro di un componente nello schema, il riquadro resta fermo e salta nella nuova posizione solo al rilascio del mouse. Comportamento atteso: il riquadro e i suoi fili seguono il puntatore fotogramma per fotogramma, come quando si trascina un filo.

Causa. Il trascinamento del riquadro scrive la posizione tramite `store.live(..., "schematic")` (`src/ui/schematic.ts:494`). Il gestore `doc` in `src/main.ts:451` ridisegna solo il foglio e esce a ogni modifica live: `if (showsBoard()) renderer.requestLiveRedraw(); return;`. Lo schema non viene ridisegnato e il suo modello non viene sganciato con `schematic.invalidate()`, quindi nella modalità del solo schema (`showsBoard()` falso) un fotogramma non fa nulla, e lo spostamento si vede solo al `pointerup`, quando `store.endLive("schematic")` raggiunge il ramo ordinario del gestore. La regressione risale a `6c17014`: prima ogni fotogramma chiamava `drawViews()` per entrambe le viste. Il trascinamento dei fili non è toccato perché disegna un proprio ghost (`moveWireDrag` → `requestGhostRedraw`, `src/render/schematic.ts:274`); al riquadro manca quel riscontro live.

- [x] In `src/ui/schematic.ts`, in `onPointerMove` dopo `store.live(...)`, aggiungere `schematic.invalidate()` e `schematic.requestRedraw()`: il modello dello schema dipende dalla posizione del riquadro e va ricostruito, e `requestRedraw` è coalescente per fotogramma. Non toccare `src/main.ts`.
- [x] In `tests/navigation-interaction.test.ts`, accanto al test esistente del trascinamento del riquadro, aggiungere un test: nessun ridisegno sotto la soglia di movimento, `invalidate` e `requestRedraw` chiamate a ogni spostamento live, posizione nel documento che cambia prima del rilascio, cronologia che cresce solo al `pointerup`, Escape che annulla lo spostamento e ripristina la posizione.
- [x] Controlli: `npx vitest run tests/navigation-interaction.test.ts tests/schematic.test.ts tests/navigation-viewport.test.ts`, `npm run typecheck`, `npm run lint`, `graphify update .`.
- [x] Aggiornare `CHANGELOG.md`, `CHANGELOG.it.md`, `CHANGELOG.ru.md`.

Fuori dall'ambito della voce: ridisegno incrementale del solo riquadro spostato e dei suoi fili; per ora un fotogramma ridisegna l'intero schema, come prima di `6c17014`.

## 2. Un filo tra due contatti dello stesso relè non si crea

L'utente trascina un filo da un contatto del relè a un altro contatto dello stesso relè (un ponte 30 → 86 su uno zoccolo Bosch 3334485008) e riceve il rifiuto "Un filo non può andare da un connettore a se stesso". Comportamento atteso: il ponte dentro un connettore si crea, entrambe le righe della tabella ricevono l'indirizzo opposto, viene legato un solo filo fisico e il controllo complessivo non segnala errori.

Causa. Il divieto di uguale nome del connettore è espresso in quattro punti e scatta prima di ogni altra condizione: `checkConnect` (`src/core/rewire.ts:441`), il controllo della destinazione in uno spostamento (`src/core/rewire.ts:760`), il controllo nell'unione tramite nuovo splice (`src/core/rewire.ts:930`), il rifiuto nell'editor del filo per proprietario o nodo (`src/ui/wire-editor.ts:360`) e `ends()` (`src/core/wire-edit.ts:37`), che scarta un proprietario uguale quando gli estremi non sono cambiati. Togliere solo il divieto non basta: `autoLinkRow` esce sulla stessa tabella prima di scrivere la riga opposta (`src/core/autolink.ts:214`), e il controllo `cross-references` cerca la seconda riga per `tableId` e su una sola tabella trova la prima riga stessa (`src/core/validate.ts:262`). Misurato su una copia di prova con il solo divieto in `checkConnect` rimosso: `connectEnds` scrisse solo `30 → C1.86`, la riga 86 restò vuota, nessun filo fisico venne legato e il controllo segnalò "Wrong cross-reference: C1.30 → C1.86, but C1.86 → C1.86".

Regola dopo la modifica: si rifiuta solo il filo verso lo stesso identico contatto (stesso connettore e stessa cavità); cavità diverse di uno stesso connettore sono ammesse per qualunque connettore, non solo per i relè, perché i ponti si mettono anche in altri zoccoli. Il testo `toast.rewire.same-connector` cambia in tutti e tre i dizionari per significare "un estremo ha bisogno di un altro contatto".

- [x] In `src/core/rewire.ts` trasformare i tre controlli in "stesso connettore e stessa cavità": le cavità diverse passano.
- [x] In `src/core/wire-edit.ts` correggere `ends()`: proprietario uguale va bene quando i contatti sono diversi.
- [x] In `src/ui/wire-editor.ts` togliere il rifiuto per proprietario e nodo, mantenere il rifiuto sullo stesso contatto.
- [x] In `src/core/autolink.ts` insegnare a `autoLinkRow` a collegare righe della stessa tabella tramite la riga opposta esplicita (`mirror`) e a non considerare la riga stessa come opposta quando le cavità coincidono.
- [x] In `src/core/validate.ts` in `cross-references`, quando le tabelle coincidono, cercare la riga opposta in `wire.sources` escludendo la riga di origine.
- [x] In `src/i18n/{en,it,ru}.ts` sostituire il testo `toast.rewire.same-connector`.
- [x] Test: `connectEnds`, `moveWireEnd` e l'unione tramite splice fra due cavità di uno stesso zoccolo; il rifiuto sullo stesso contatto; indirizzi opposti in entrambe le righe e un solo filo fisico; `validateDoc` senza errori; un filo fra cavità di uno stesso nodo nel modello dello schema (un anello da un riquadro a se stesso); l'editor del filo che accetta due contatti diversi di uno stesso relè.
- [x] Controlli: `npx vitest run tests/rewire.test.ts tests/wireedit.test.ts tests/autolink.test.ts tests/validate.test.ts tests/schematic.test.ts tests/production-assembly*.ts`, `npm run typecheck`, `npm run lint`, `graphify update .`.
- [x] Aggiornare `CHANGELOG.md`, `CHANGELOG.it.md`, `CHANGELOG.ru.md`.

Fuori dall'ambito della voce: la tracciatura di un simile filo sul foglio (la sua lunghezza è nulla perché il percorso sui rami è vuoto) e il disegno del ponte sul foglio a sé.

## 3. Controllo: due fili in un morsetto del relè

Verificato su una copia di prova, nessuna modifica necessaria. Un secondo filo in una cavità occupata del relè passa: `canConnectEnds` riesce sia prima sia dopo il primo filo, `connectEnds` alloca una riga separata con la stessa cavità (in una tabella di cinque cavità è finita come riga 6), la cavità resta con un solo contatto, i fili fisici sono due, ciascuno con i propri `sources`. Lo schema mostra entrambi i fili su una cavità e unisce le righe (`cavitySpan` 2), e il controllo complessivo dà solo l'avviso `duplicate-cavities` "C1: cavity 30 carries 2 wires to different destinations, check this is intended", come previsto. Nessun errore.

Una particolarità visibile: la nuova riga viene aggiunta in fondo alla tabella invece che accanto alla prima riga della stessa cavità, quindi sul foglio cavità uguali stanno lontane (`reusableSharedContactRow`, `src/core/cavity-table.ts:260`, riusa solo una riga libera della stessa cavità, altrimenti `rowForWire` aggiunge in fondo, `src/core/rewire.ts:142-148`).

- [x] Fissare il comportamento con un test: due fili in una cavità del relè restano ammessi, una cavità, due fili, entrambi visibili nel modello dello schema, nessun errore di controllo.
- [x] Concordare a parte: collocare la nuova riga subito dopo l'ultima riga della stessa cavità, così stanno insieme sul foglio. Ora cambia l'ordine delle righe ed è fuori dalla voce.

## 4. Dopo lo scollegamento di un secondo filo da un contatto del relè, il campo resta nella tabella

Un secondo filo è stato collegato a un secondo contatto del relè e poi scollegato, ma il campo lasciato da quel filo resta nella tabella dei collegamenti del relè: la riga continua a indicare il contatto precedente. Comportamento atteso: cancellando o sostituendo l'indirizzo, la riga della stessa cavità del relè viene svuotata o riscritta, la riga doppia in più sparisce come dopo l'eliminazione di un filo e il controllo complessivo non segnala nuovi errori.

Causa. La modifica di una cella sul foglio avvia il collegamento opposto solo quando la riga ha già un indirizzo: `commitCell` chiama `runAutoLink` dopo ogni modifica (`src/ui/sheet-edit.ts:231`) e `runAutoLink` esce con `!rowHasDestination`, quindi un indirizzo cancellato non arriva mai alla riga opposta. Quando l'indirizzo viene sostituito, `autoLinkRow` non sposta il collegamento: la riga opposta (nel relè) indica ancora il vecchio contatto, quindi il collegamento risulta già presente e non scrive nulla, e la riga opposta non si può cercare per cavità perché la prima riga di quella cavità appartiene all'altro filo. Misurato su una copia di prova: dopo la cancellazione resta `C3.1` nella riga del relè; dopo la sostituzione il controllo segnala "Wrong cross-reference: C1.30 → C3.1, but C3.1 → C4.1". L'eliminazione del filo (`removePhysicalWire` per id) e il trascinamento dell'estremo su un altro connettore funzionano correttamente, quindi è rotto solo il percorso tramite tabella. Anche `disconnectWire` senza id svuota un solo lato e oggi non è chiamata dall'interfaccia.

- [x] In `src/ui/sheet-edit.ts` in `commitCell`, per una cella indirizzo ricordare l'indirizzo precedente e, alla sostituzione o alla cancellazione, liberare prima la vecchia riga opposta scelta tramite `wire.sources`, poi collegare il nuovo indirizzo, e rimuovere la riga in più liberata con `clearReleasedWireProjection`.
- [x] In `src/ui/sheet-edit.ts` e `src/core/autolink.ts` permettere a `runAutoLink` di lavorare anche con l'indirizzo vuoto, così la cancellazione arriva alla riga opposta.
- [x] In `src/core/autolink.ts` in `mirrorCandidate`, senza una riga legata, prendere una riga libera della cavità voluta invece della prima trovata, e lasciare `foreign` solo per le righe davvero occupate.
- [x] In `src/core/rewire.ts` in `disconnectWire` senza id, svuotare tutte le righe della cavità che indicano l'altro estremo invece della prima trovata.
- [x] Test: cancellazione dell'indirizzo nella seconda riga di una cavità condivisa e sua sostituzione con un altro contatto; attesi la riga del relè svuotata o riscritta, la riga in più rimossa, nessun errore di controllo; eliminazione del filo e trascinamento dell'estremo restano senza regressioni.
- [x] Controlli: `npx vitest run tests/autolink.test.ts tests/rewire.test.ts tests/validate.test.ts tests/store.test.ts tests/production-assembly*.ts`, `npm run typecheck`, `npm run lint`, `graphify update .`.
- [x] Aggiornare `CHANGELOG.md`, `CHANGELOG.it.md`, `CHANGELOG.ru.md`.

Fuori dall'ambito della voce: la modifica di una cella indirizzo su una cavità libera e lo spostamento di un filo tramite la tabella nel suo insieme.

## 5. In attesa di descrizione

La sezione cresce con i prossimi difetti indicati dall'utente, con lo stesso schema: comportamento osservato e atteso, causa con riferimenti al codice, file e ordine delle modifiche, controlli.

## Verifica

L'intera suite `npx vitest run` è passata con 1792 test, compresi i nuovi scenari di ogni voce; `npm run lint`, `npm run typecheck`, `npx prettier --check` sui file modificati ed entrambe le build Vite sono passati. La revisione ha confermato e chiuso 9 rilievi: lo scorrimento dell'indice all'inserimento della riga opposta, l'indice fisso in `commitCell`, la modifica della colonna PIN, la regola di importazione, il rifiuto `no-table` nell'editor e le lacune di copertura. `graphify update .` è stato eseguito. Non eseguiti: la prova manuale in Electron; l'importazione del ponte è coperta solo dall'anteprima, senza applicazione.
