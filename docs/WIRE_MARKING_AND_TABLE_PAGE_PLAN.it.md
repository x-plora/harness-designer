# Marcatura dei fili e tabelle di pinout su una pagina

[English](WIRE_MARKING_AND_TABLE_PAGE_PLAN.md) · [Русский](WIRE_MARKING_AND_TABLE_PAGE_PLAN.ru.md)

Approvato dall’utente. Non si introduce l’entità circuito: il filo prende nome dalla propria marcatura e le marcature uguali non formano un gruppo.

## Comportamento attuale

- La marcatura di un filo si digita solo nella cella di una vecchia tabella. Le tabelle create dal catalogo connettori non hanno la colonna della marcatura (`cavityHeadings`, `src/core/cavity-table.ts:12-22`).
- Il campo della marcatura è nascosto nella scheda delle proprietà aperta con doppio clic sul filo nello schema (`src/ui/wire-editor.ts:393,646`).
- Il menu contestuale del filo offre colore e collegamento, ma non la rinomina (`src/ui/schematic.ts:556-580`).
- La tabella cresce in basso senza limite, quindi la stampa la adatta alla larghezza del foglio e la sposta su una seconda pagina.
- L’intestazione `Circuit` viene oggi letta come colonna della funzione (`src/core/doc.ts:722`).

## Comportamento atteso

- La voce del menu contestuale del filo apre la scheda delle proprietà con il cursore nel campo della marcatura.
- Il campo della marcatura è sempre presente nella scheda delle proprietà, compresa quella aperta con doppio clic nello schema. La modifica cambia solo questo filo.
- L’ordine standard delle colonne di pinout riceve `marking` subito dopo `cavity`. La modifica della cella cambia il filo di quella riga. `Circuit`, `Circuito`, `цепь` e `номер цепи` vengono letti come marcatura; `Circuit Function` e `Funzione circuito` restano la funzione e sono controllati per primi.
- La standardizzazione colloca la colonna della marcatura al suo posto e la conserva; le intestazioni storiche vengono riconosciute.
- Una tabella di pinout viene disposta in blocchi dell’intero insieme di colonne finché la sua altezza non entra in una pagina stampata. Le righe scendono nel blocco e continuano nel successivo, l’intestazione si ripete sopra ogni blocco e l’unione di una cavità viene tagliata al bordo del blocco e ripetuta all’inizio del blocco seguente.
- Schermo, SVG, PNG e stampa usano un unico calcolatore. Doppio clic sulla cella, modifica della cella, evidenziazione di Find, cornici del report e porte dello schema funzionano in ogni blocco.

## Ipotesi

- Il limite di pagina segue la stampa attuale: A4, margini 12 mm, orientamento secondo la proporzione della tabella, altezza ammessa `W × 186/273`.
- La disposizione in blocchi riguarda solo le tabelle di pinout (`isCavityTable`). I cataloghi di custodie e terminali restano invariati.

## File e ordine

1. `src/ui/schematic.ts`: voce di menu e modo `label` di `WireEditorRequest`.
2. `src/ui/wire-editor.ts`: campo della marcatura fuori dal modulo «solo collegamento», cursore nel campo nel modo `label`.
3. `src/core/wiring.ts`: `labelColumn` riconosce `circuit`, `circuito`, `цепь`, `номер цепи`.
4. `src/core/doc.ts`: la forma in due parole della funzione è controllata prima del solo `circuit`, che esce dalla funzione.
5. `src/core/cavity-table.ts`: `marking` in `STANDARD_HEAD`, `columnIndices` e `LABEL_KEYS`.
6. `src/render/tables.ts`, `src/core/schematic.ts`: blocchi per pagina, disposizione, dimensione, test di caduta, limiti delle righe, porte.
7. `src/i18n/en.ts`, `it.ts`, `ru.ts`: `table.head.marking`, `menu.wireRename`.
8. Test: `tests/cavity-table.test.ts`, `tests/table-layout.test.ts`, `tests/connector-end-protection-render.test.ts`, più casi su limite di pagina, blocchi, importazione di `Circuit` e standardizzazione della marcatura.
9. Documentazione: questo piano in tre lingue e `CHANGELOG*.md` sotto `Unreleased`.

## Verifica

- Marcatura: la voce di menu porta il cursore nel campo; la modifica cambia solo questo filo e la cella della sua riga; il `Circuit` importato diventa la marcatura e `Circuit Function` la funzione; la standardizzazione conserva la colonna.
- Pagina: zero, esattamente il limite, limite più uno e 50 cavità; un blocco per una tabella corta; caduta nelle celle di ogni blocco; unione tagliata al bordo; schermo ed export coincidono; una sola pagina in stampa.
- Regressioni: le suite Vitest interessate, `npm run typecheck`, `npm run lint`, Prettier sui file modificati, la build, `graphify update .`.

## Rischi

- Una tabella più larga sposta il proprio ingombro; la posizione della tabella resta e lo schema viene ricalcolato.
- Una intestazione `Circuit` isolata smette di essere la funzione e diventa la marcatura. Va verificata sul disegno salvato dell’utente prima delle modifiche al renderer.

## Risultati

Eseguito come da piano. La marcatura è diventata una colonna standard subito dopo la cavità, le intestazioni `Circuit`, `Circuito`, «цепь» e «номер цепи» vengono lette come tale e un `circuit` isolato o qualificato non prende più la funzione. Il menu del filo nello schema apre le proprietà con il cursore nel campo della marcatura, il modulo del collegamento conserva quel campo e la modifica tocca solo il proprio filo. Una tabella di pinout viene divisa in blocchi dell’intero insieme di colonne fino a una pagina, l’intestazione si ripete sopra ogni blocco, una cavità comune continua nel blocco seguente e l’altezza segue il blocco più alto.

La revisione X-Dev ha trovato e chiuso la perdita di lunghezza di una cella unita, l’altezza presa dal blocco più corto, il salto dei blocchi nelle tabelle strette, il titolo errato del modulo e le varianti di intestazione non intercettate. Verifiche superate: 1762 test Vitest, 144 test desktop, controllo dei tipi, ESLint, Prettier, build dell’interfaccia e Graphify. In Electron una tabella da 50 cavità ha mostrato due blocchi con intestazione ripetuta, il taglio della cavità comune, doppio clic e Find nel blocco lontano e una sola pagina A4 stampata.
Un secondo passaggio di revisione ha chiuso ciò che il primo aveva mancato: `Circuito` non fa più anche da destinazione, una colonna di marcatura esplicita vince su un `Circuit` isolato in qualsiasi ordine, le righe oltre il limite di blocchi restano dentro la cornice e la proiezione si costruisce una volta e si porta avanti invece di essere ricostruita per colonna e riscansita per riga.
