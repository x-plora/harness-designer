# Aggiungere un componente a X-Components

[English](COMPONENT_ADDITION.md) · [Русский](COMPONENT_ADDITION.ru.md)

Questo documento definisce lo standard e il percorso per aggiungere un componente a X-Components: scheda della posizione, requisiti SVG, modelli JSON e controlli automatici. La struttura JSON è definita in [`component.schema.json`](../libs/x-components/component.schema.json). Le regole semantiche delle apparecchiature elettriche si trovano in [`shared/component-rules.mjs`](../shared/component-rules.mjs) (attività T6) e sono condivise da [`shared/component-library.mjs`](../shared/component-library.mjs) e [`src/core/component-library.ts`](../src/core/component-library.ts). Per il formato della libreria, l’installazione e le copie nei disegni, vedi la [libreria X-Components](COMPONENT_LIBRARY.it.md). Per raccogliere prima le posizioni mancanti e le priorità, usa il [modello di inventario X-Components](COMPONENT_INVENTORY.it.md).

## Quando aggiungere un componente

- **Usa un componente esistente** quando tipo, proprietà, geometria, immagini e applicabilità corrispondono al pezzo fisico. Correggi una voce esistente solo per una correzione verificata o per una vista mancante, mantenendo stabile il suo identificatore.
- **Aggiungi un nuovo componente** con un nuovo `id` permanente quando il pezzo fisico non è nella libreria e deve essere selezionabile nel disegno o conteggiato nella distinta materiali (BOM).
- **Aggiungi una nuova variante come componente separato** quando la differenza influisce sulla scelta, sulla geometria, sul colore, sulla corrente nominale, sull’applicazione o sulla compatibilità. Esempi: zoccolo relè con e senza diodo, fusibili ATO di correnti diverse, guaina termorestringente con e senza adesivo, terminale di altra larghezza. Assegna alla variante un proprio `id`, mantieni riconoscibile la famiglia in `name`, `series` e `order`; le varianti possono convivere nello stesso disegno e nella stessa BOM.
- **Usa una copia nel disegno** quando la posizione serve solo in quel disegno o viene creata manualmente con **+ Nuovo**. Assegnando un componente della libreria, la sua descrizione e le viste SVG vengono copiate nell’array `components` del disegno. Una copia non è una voce della libreria e non sostituisce l’aggiunta o l’aggiornamento di un componente nella libreria. Le revisioni approvate conservano le descrizioni salvate.

## Tipo e categoria

Il file JSON e le sue viste SVG appartengono alla cartella della categoria corrispondente al tipo di componente.

| Tipo (`type`)                        | Cartella di categoria X-Components |
| ------------------------------------ | ---------------------------------- |
| `connector`                          | `connectors/`                      |
| `terminal`                           | `terminals/`                       |
| `conduit`                            | `conduits/`                        |
| `tape`                               | `tapes/`                           |
| `fitting`                            | `fittings/`                        |
| `boot`, `insulator`, `heat-shrink`   | `protections/`                     |
| `fuse`                               | `fuses/`                           |
| `wire`                               | `wires/`                           |
| `equipment`                          | `equipment/`                       |
| `accessory` (solo schema; vedi nota) | nessuna cartella standard          |

Lo schema supporta anche `accessory` (`seal`, `plug`, `secondary-lock`, `other`). Il manifest standard di X-Components non ha una cartella per gli accessori; aggiungi una categoria al manifest della libreria solo nell’ambito di una modifica approvata della libreria. Il tipo `cover` non esiste: per un cappuccio di protezione si usa `type: "boot"`.

## Scheda della posizione

Compila la scheda prima di scrivere il JSON. I dati che non hanno un campo nello schema (fonte, data di verifica e note esterne) si annotano nel piano approvato, nella nomenclatura o nella tabella di riferimento, oppure nella descrizione della revisione. Non aggiungere chiavi sconosciute al JSON: la radice dello schema ha `additionalProperties: false`.

| Voce della scheda      | Cosa annotare                                                                                                                                                                                                                                                                                                             |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fonte e data verifica  | Catalogo, disegno o pagina del fornitore, sigla del documento e data in cui i dati sono stati verificati. Indica cosa è stato verificato, per esempio ordine dei contatti o colore.                                                                                                                                       |
| Codice articolo        | Esatto `partNumber` del costruttore. Usa una stringa vuota solo se il codice è sconosciuto; non inventarlo.                                                                                                                                                                                                               |
| Costruttore e serie    | `manufacturer` e `series` verificati. Se sconosciuti, ometti il campo; quando presente, il campo non può essere vuoto né contenere solo spazi.                                                                                                                                                                            |
| Tipo, categoria, unità | `type` dello schema, cartella di categoria corrispondente e `unit`: `piece` o `m`. `conduit`, `tape` e `wire` usano `m`; la maggior parte degli altri tipi usa `piece`.                                                                                                                                                   |
| Nomi                   | `name` completo e `shortName` breve per il disegno, entrambi in `ru`, `en` e `it`. Aggiungi facoltativamente `description` nelle stesse tre lingue.                                                                                                                                                                       |
| Proprietà              | Valori verificati specifici del tipo in `properties`. Controllali con lo schema e con le regole semantiche condivise prima della compilazione.                                                                                                                                                                            |
| Applicabilità          | Compatibilità e uso: elenchi di terminali per il connettore, `terminalSelection` solo per descrizioni salvate precedenti, corrispondenza tra conduttori e contatti dell’apparecchiatura, stile fusibile ammesso, intervallo di sezioni del terminale, misure delle uscite della derivazione, `terminalId` dell’isolatore. |
| Note                   | Orientamento, ordine dei contatti, significato dei colori, dimensioni e link alle fonti. Metti le note brevi per l’utente in `description`; conserva la fonte completa con l’attività.                                                                                                                                    |

I testi localizzati richiedono tutte e tre le lingue (`ru`, `en`, `it`) e ogni valore deve contenere un carattere non di spazio. Usa i termini del [glossario](GLOSSARY.it.md).

## Requisiti SVG

I file SVG sono facoltativi, ma quando presenti devono rispettare il sottoinsieme SVG passivo verificato da [`shared/component-svg.mjs`](../shared/component-svg.mjs) e dallo strumento di verifica della libreria.

### File e viste

- Metti ogni SVG nella stessa cartella di categoria del JSON. L’oggetto `views` associa il ruolo della vista al nome del file in quella cartella; il ruolo corrisponde a `^[a-z][A-Za-z0-9]*$`, il nome del file non contiene `/` o `\` e termina con `.svg`.
- Un `views: {}` vuoto è valido quando non ci sono immagini. Ogni file indicato in `views` deve esistere nella cartella del componente.
- Ogni file deve essere al massimo 8 MiB (`MAX_FILE_SIZE` e il limite del sorgente SVG sono 8 MiB). I sorgenti o l’archivio della libreria sono limitati a 128 MiB e 20 000 voci. Un SVG può contenere al massimo 100 000 elementi e 64 livelli di annidamento, compresa l’espansione dei riferimenti.
- Mantieni contorni e sigle come elementi vettoriali. `viewBox` è ammesso ed è consigliato per una scala prevedibile; il sanitizzatore non lo richiede. Le coordinate geometriche dichiarate devono corrispondere al sistema di coordinate della vista usata dall’editor.

### Sottoinsieme SVG sicuro

- La radice XML deve essere `<svg xmlns="http://www.w3.org/2000/svg">` nello spazio dei nomi SVG. Le dichiarazioni del tipo di documento, `DOCTYPE` ed `ENTITY` vengono rifiutate. Fuori dalla radice sono ammessi solo l’eventuale dichiarazione XML, i commenti e gli spazi.
- Elementi ammessi: `svg`, `g`, `defs`, `symbol`, `use`, `title`, `desc`, `metadata`, `path`, `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`, `text`, `tspan`, `linearGradient`, `radialGradient`, `stop`, `pattern`, `clipPath`, `mask` e `marker`. Altri elementi, tra cui `script`, `foreignObject`, l’elemento `<style>`, `image` e gli elementi di animazione, vengono rifiutati.
- Gli attributi devono appartenere all’elenco ammesso. Gli attributi evento (`on*`), gli attributi sconosciuti e gli spazi dei nomi sconosciuti vengono rifiutati. Sono ammessi `xml:space` e `xml:lang`, nonché le dichiarazioni degli spazi dei nomi XML.
- L’attributo `style` può contenere solo dichiarazioni di presentazione ammesse dallo stesso elenco degli attributi di presentazione. Escape CSS, `@`, commenti (`/*`) e caratteri `<` o `>` vengono rifiutati. I riferimenti locali `url(#id)` sono ammessi solo su proprietà di riempimento e riferimento come `fill`, `stroke`, `clip-path`, `mask` e marker. Le funzioni CSS sono limitate (`rgb`, `rgba`, `hsl`, `hsla`, `hwb`, `lab`, `lch`, `oklab`, `oklch`, `color`, `color-mix`, `calc`, `min`, `max`, `clamp`).
- `href` e `xlink:href` sono accettati solo su `use`, `linearGradient`, `radialGradient` e `pattern` e solo con un riferimento locale `#id`. Gli indirizzi esterni vengono rifiutati; anche la presenza simultanea di `href` e `xlink:href` viene rifiutata.
- I valori `id` degli elementi devono corrispondere a `^[A-Za-z_][A-Za-z0-9_.:-]*$`, essere univoci nell’SVG e ogni riferimento deve risolversi a un id dello stesso SVG. Le catene di riferimenti cicliche o troppo profonde vengono rifiutate.

### Ruoli delle viste e geometria per tipo

- **Connettore (`connector`).** `properties.wireSide` e `properties.latchSide` sono proiezioni obbligatorie, `properties.topSide` è facoltativa. I ruoli SVG `wireSide`, `latchSide` e `topSide` corrispondono a queste proiezioni; `thirdView: "side"` richiede `topSide`. Ogni proiezione ha `outlines` (un array di array di punti, ciascuno con almeno due punti) e `contacts`. Le coordinate di punti e contatti usano il quadrato 0–100 (`coordinate` da 0 a 100). `wireSide` e `latchSide` devono elencare ogni contatto di `pins` esattamente una volta; `topSide` può omettere contatti, ma le sigle devono essere univoche e appartenere a `pins`. Le sigle dei contatti devono coincidere con SVG, proiezioni e tabella cavità. Usa `compatibleTerminalIds` e `compatibleTerminalIdsByPin` solo con dati di compatibilità verificati.
- **Apparecchiature elettriche (`equipment`).** Con cavo originale, la vista `body` mostra il corpo dell’apparecchiatura, come in [`lj18a3-8-z-by.json`](../libs/x-components/equipment/lj18a3-8-z-by.json). Con collegamento diretto dei fili, `body` mostra il lato di collegamento e l’eventuale `front` mostra il lato di servizio, come in [`bp-2-01.json`](../libs/x-components/equipment/bp-2-01.json). Nel collegamento diretto `pins` e `fuseSlots` usano valori `x` e `y` non negativi nel sistema di coordinate SVG della vista `body` o `front` (non limitati a 0–100); allinea i contatti alle connessioni e gli alloggiamenti ai fusibili mostrati nella vista `front`. `nodes` elenca i nodi interni; ogni contatto e alloggiamento deve riferirsi a nodi dichiarati, e `from` e `to` di un alloggiamento devono essere diversi.
- **Fusibile (`fuse`).** `properties.ratedCurrentA` è la corrente nominale positiva in ampere. `style` corrisponde al `fuseStyle` degli alloggiamenti delle apparecchiature e allo `style` della famiglia di fusibili; `color` è un colore CSS come `#dc5151`, mostrato nel disegno e nella finestra di scelta. Mantieni coerente il colore in `properties` con l’SVG. I ruoli di vista `top`, `front` o `side` seguono l’immagine fornita.
- **Terminale (`terminal`).** `properties.kind` è `male`, `female`, `ring` o `ferrule`. Registra larghezza, diametro, linguetta di ritegno, isolamento e intervallo di sezioni del filo verificati. Le viste usuali sono `side` e `top`; dove serve sono validi anche `opening`, `end` o `preview`.
- **Cappuccio di protezione (`type: "boot"`).** Per un cappuccio di protezione si usa `boot`; il tipo `cover` non esiste. Le viste tipiche sono `side`, `opening` e `wire`. Tra le proprietà ammesse: `alternateDesignation`, `compatibleSeries`, `contactCount` e `flexibleTail`.

## Percorso di aggiunta

1. **Scegli tipo, categoria e identificatore.** Individua la cartella dalla tabella e assegna un `id` permanente univoco in tutta la libreria e per tutti i tipi. Non usare spazi all’inizio o alla fine. Preferisci identificatori in minuscolo con trattini, come `te-282191-1`; il nome del file deve essere un segmento di percorso sicuro. Gli id esistenti come `1/02497-06` si conservano, mentre il loro file si chiama `1-02497-06.json`.
2. **Compila la scheda e copia un modello.** Parti dal file corrispondente in [`docs/component-templates/`](component-templates/) e sostituisci ogni segnaposto (`example-*` id, nomi, codice articolo e viste). I modelli sono tracce, non posizioni pronte della libreria: stanno fuori da `libs/x-components/`, quindi `library:build`, `library:verify` e i test della libreria non li indicizzano.
3. **Aggiungi i file SVG.** Metti ogni disegno nella stessa cartella di categoria, aggiorna `views` con i nomi reali dei file oppure lascia `views: {}` se non ci sono immagini. Per le proiezioni dei connettori, i contatti e gli alloggiamenti delle apparecchiature e il fusibile, controlla che coordinate e colori corrispondano all’SVG.
4. **Compila e verifica automaticamente.**

   ```bash
   npm run library:build
   npm run library:verify
   npm run library:verify -- libs/x-components
   npm test -- tests/component-library.test.ts tests/component-rules.test.ts
   ```

   `library:build` legge solo `libs/x-components/`, controlla manifest e categorie, percorsi e limiti di dimensione delle voci, convalida ogni descrizione JSON con lo schema, applica le regole condivise T6 tramite `verifyGeometry` e `equipmentPropertiesProblem`, verifica l’unicità degli id dei componenti, convalida ogni SVG con il sanitizzatore SVG sicuro, controlla l’esistenza di ogni vista e i riferimenti incrociati (`connector.componentId` e corrispondenza dei contatti per le apparecchiature, `terminalId` per l’isolatore). Crea un archivio temporaneo, lo verifica di nuovo con lo stesso strumento, confronta il digest con i sorgenti e scrive in modo atomico `dist-library/x-components.hdlib`. `library:verify` controlla l’archivio per impostazione predefinita e la cartella dei sorgenti quando riceve un argomento; stampa nome, versione e numero di componenti della libreria. Il numero deve aumentare della quantità attesa di componenti aggiunti. I due file Vitest controllano descrizioni e risoluzione delle immagini della libreria inclusa, le regole condivise delle apparecchiature e il loro uso da parte dello strumento di verifica e del runtime.

5. **Controlla il componente nell’editor.** Apri l’editor con la libreria ricompilata e controlla foglio di montaggio, schema, catalogo e distinta materiali:
   - il catalogo mostra nome completo, sigla breve e anteprima, e il disegno usa l’SVG previsto;
   - il connettore mostra entrambe le proiezioni, sigle dei contatti coerenti, tabella cavità e compatibilità dei terminali in **Terminale…**;
   - l’apparecchiatura con cavo originale propone conduttori, lunghezza effettiva e connettore facoltativo; l’apparecchiatura con collegamento diretto mostra indirizzi dei contatti come `FB1.A1.1`, consente di scegliere il fusibile negli alloggiamenti, mostra i fusibili colorati installati nella vista frontale e la commutazione nello schema, e nella BOM conta un’apparecchiatura più i fusibili installati;
   - il fusibile mostra corrente nominale, stile e colore previsti; terminale e cappuccio di protezione compaiono nelle finestre di scelta e negli elenchi di terminazione;
   - salvataggio, riapertura e **Ricarica** conservano la copia del componente e riconoscono la libreria aggiornata.
6. **Aggiorna il rilascio della libreria e le registrazioni.** Per un rilascio della libreria incrementa il campo intero `version` in [`libs/x-components/library.json`](../libs/x-components/library.json), ricompila e verifica così che `dist-library/x-components.hdlib` porti la nuova versione, e aggiorna i riferimenti alle fonti, la nomenclatura o la documentazione di riferimento e `CHANGELOG` nelle tre lingue quando serve. Non aumentare la versione per documentazione, modelli o modifiche non correlate.
7. **Rivedi e sottoponi a commit.** Controlla insieme il diff di JSON, SVG, versione e documentazione, verifica che non restino segnaposto e crea il commit solo dopo il passaggio dei controlli richiesti e l’approvazione della modifica.

## Elenco di controllo «pronto per la consegna»

- [ ] Sono stati scelti consapevolmente componente esistente, nuovo componente o nuova variante; l’identificatore è nuovo, permanente e univoco per tutti i tipi.
- [ ] La scheda riporta fonte, sigla del documento e data di verifica; codice articolo, costruttore, serie e proprietà sono verificati e i dati sconosciuti non sono inventati.
- [ ] Tipo, cartella di categoria e `unit` sono corretti; `name`, `shortName` e l’eventuale `description` sono compilati in `ru`, `en` e `it`.
- [ ] Non ci sono chiavi di radice sconosciute né chiavi in più in contatti, alloggiamenti o contatti delle proiezioni; l’apparecchiatura non mescola campi del cavo originale e del collegamento diretto.
- [ ] I file SVG sono nella stessa cartella di categoria, elencati in `views`, entro 8 MiB e conformi al sottoinsieme SVG sicuro; non restano script, `foreignObject`, riferimenti esterni o dichiarazioni del tipo di documento.
- [ ] I contatti del connettore coincidono con `pins` nelle proiezioni 0–100; nodi, contatti e alloggiamenti dell’apparecchiatura si riferiscono a nodi dichiarati e coincidono con le coordinate della vista; corrente nominale, stile e colore del fusibile sono coerenti.
- [ ] `npm run library:build` e entrambe le forme di `npm run library:verify` passano; il numero di componenti è cambiato come previsto e `dist-library/x-components.hdlib` è stato ricompilato.
- [ ] `npm test -- tests/component-library.test.ts tests/component-rules.test.ts` passa.
- [ ] Il componente è controllato nell’editor su foglio di montaggio, schema, catalogo e distinta materiali, compresi salvataggio, riapertura e Ricarica.
- [ ] Per un rilascio della libreria è aumentata la versione di X-Components e documentazione, fonti e registro delle modifiche sono aggiornati nelle tre lingue.
- [ ] Il diff è stato rivisto e non contiene segnaposto dei modelli né modifiche estranee.

## Errori frequenti e messaggi dello strumento di verifica

| Messaggio o sintomo                                                                                                                                                                                     | Causa probabile e correzione                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Invalid component descriptor: <file>: ...`                                                                                                                                                             | Violazione dello schema JSON: campo obbligatorio mancante, chiave di radice sconosciuta, `unit` o `type` errato, testo localizzato vuoto o `views` non valido. Leggi percorso e messaggio Ajv e correggi la descrizione.                                        |
| `Invalid component identifier or order: <id>`                                                                                                                                                           | Spazi all’inizio o alla fine di `id` oppure `order` non ammesso. Rimuovi gli spazi e usa per `order` un intero sicuro non negativo.                                                                                                                             |
| `Duplicate library component: <id>`                                                                                                                                                                     | Un altro JSON in qualsiasi categoria usa già l’id. Scegli un nuovo id permanente; gli id sono univoci per tutti i tipi.                                                                                                                                         |
| `Invalid connector contacts: <id> (wireSide\|latchSide\|topSide)`                                                                                                                                       | In una proiezione un contatto è ripetuto o mancante, oppure `topSide` contiene una sigla assente da `pins`. In `wireSide` e `latchSide` indica ogni contatto una volta; in `topSide` le sigle devono essere univoche e presenti in `pins`.                      |
| `Invalid connector pin labels: <id>` o `Invalid terminal compatibility ...: <id>`                                                                                                                       | Una sigla di contatto o un identificatore di terminale compatibile contiene spazi ai margini, oppure `compatibleTerminalIdsByPin` usa un contatto sconosciuto. Usa id senza spazi e contatti di `pins`.                                                         |
| `Mixed equipment properties: <id>`                                                                                                                                                                      | Campi del collegamento diretto (`connection` o `fuseSlots`) mescolati con campi del cavo originale (`nominalLengthMm`, `outerDiameterMm`, `conductors` o `connector`). Rimuovi i campi dell’altra forma.                                                        |
| `Invalid equipment nodes: <id>` o `Invalid equipment node: <id>`                                                                                                                                        | `nodes` non è un array non vuoto oppure contiene un nodo vuoto o duplicato. Usa un elenco non vuoto di nodi univoci.                                                                                                                                            |
| `Invalid equipment pin: <id>` o `Invalid equipment fuse slot: <id>`                                                                                                                                     | Un contatto o alloggiamento ha una chiave in più, un id duplicato o vuoto, una coordinata negativa o non finita, un nodo sconosciuto oppure `from` uguale a `to`. Correggi la voce e i riferimenti ai nodi.                                                     |
| `Invalid equipment designation or fuse style: <id>`                                                                                                                                                     | `designationPrefix` o `fuseStyle` è vuoto o contiene solo spazi. Ometti il campo facoltativo o indica un valore non vuoto.                                                                                                                                      |
| `Invalid equipment cable dimensions: <id>`, `Invalid equipment conductors: <id>`, `Invalid equipment conductor: <id>` o `Duplicate equipment conductor ID: <id>`                                        | Lunghezza o diametro del cavo non positivi, `conductors` vuoto, id conduttore non alfanumerico o duplicato, colore vuoto, sezione non valida per `mm2`/`awg` oppure `func` non è una stringa.                                                                   |
| `Invalid equipment connector: <id>`, `Invalid equipment connector mapping: <id>` o `Invalid equipment connector reference: <id>`                                                                        | L’oggetto connettore è malformato, le chiavi `pins` non coprono ogni conduttore una volta con sigle di cavità univoche senza spazi, oppure `componentId` non è un connettore della libreria / un contatto manca.                                                |
| `Missing or invalid SVG view: <file>: <view>`                                                                                                                                                           | Il ruolo di vista punta a un file mancante, a un percorso con `/` o `\`, a un nome senza `.svg`, oppure il file è nella cartella sbagliata. Metti il file nella stessa cartella e correggi `views`.                                                             |
| `Invalid SVG: <file>: <message>`                                                                                                                                                                        | L’SVG supera 8 MiB, contiene `DOCTYPE`/`ENTITY`, non è XML valido, usa elemento, attributo, stile o href non ammessi, ha id duplicati o non validi oppure riferimenti sconosciuti, ciclici o non locali. Correggi l’SVG.                                        |
| `Invalid library manifest`, `Unknown library category`, `Invalid library path`, `Unexpected library entry`, `Unexpected root library file`, `Duplicate library path` o `Library contains no components` | Struttura o manifest non corretti: categoria non dichiarata, voce non supportata, file nella radice diverso da `library.json`/`component.schema.json`, percorsi in conflitto o nessuna descrizione. Correggi le cartelle.                                       |
| `Invalid conduit diameters: <id>` o `Invalid terminal wire section range: <id>`                                                                                                                         | Regola geometrica condivisa violata: il diametro interno deve essere minore di quello esterno e la sezione minima del terminale non deve superare la massima.                                                                                                   |
| Mancano traduzioni o il componente non compare                                                                                                                                                          | Ogni testo localizzato richiede `ru`, `en` e `it`; l’assenza fallisce schema e controllo del runtime. Verifica che il JSON sia nella cartella della categoria del tipo e che `views` sia presente.                                                              |
| Il componente appare spostato o con colore o stile errati nonostante la verifica riuscita                                                                                                               | Lo strumento controlla intervalli, riferimenti e sicurezza, non confronta i pixel dell’SVG con le coordinate, la sintassi CSS del colore o la corrispondenza dello stile del fusibile. Allinea geometria, sigle SVG e colori a mano nell’anteprima dell’editor. |

## Modelli JSON

I file in [`docs/component-templates/`](component-templates/) sono tracce minime. Non sono voci della libreria e non vengono inseriti nel `.hdlib`; copia quello adatto nella cartella di categoria e sostituisci tutti i dati di esempio.

| Modello                                                              | Tipo e scopo                                                                                                                                                                 |
| -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`connector.json`](component-templates/connector.json)               | `connector`: `pins`, proiezioni `wireSide` e `latchSide` nel quadrato 0–100 con contatti, `views` per i due ruoli e metadati facoltativi come `gender`, `pitchMm` e `color`. |
| [`equipment-cable.json`](component-templates/equipment-cable.json)   | `equipment` con cavo originale: `nominalLengthMm`, `outerDiameterMm` e `conductors`; aggiungi il blocco `connector` solo quando il connettore indicato esiste.               |
| [`equipment-direct.json`](component-templates/equipment-direct.json) | `equipment` con `connection: "direct"`: `nodes`, `pins` con `node`, `fuseSlots` con `from`/`to`, `designationPrefix`, `fuseStyle` e viste `body`/`front`.                    |
| [`fuse.json`](component-templates/fuse.json)                         | `fuse`: `ratedCurrentA`, `style` e `color` con vista `top`.                                                                                                                  |
| [`terminal.json`](component-templates/terminal.json)                 | `terminal`: `kind`, dimensioni, intervallo di sezioni e viste `side`/`top`.                                                                                                  |
| [`cover.json`](component-templates/cover.json)                       | Cappuccio di protezione con `type: "boot"`, proprietà del cappuccio e viste `side`/`opening`; `cover` è il nome del documento, non un tipo dello schema.                     |

Per le apparecchiature con cavo originale, il blocco facoltativo del connettore associa l’id di ogni conduttore a una sigla di cavità distinta di un componente connettore esistente:

```json
"connector": {
  "componentId": "example-connector-2p",
  "pins": { "1": "1", "2": "2" }
}
```

Ogni conduttore deve avere una voce in `pins`, il componente indicato deve avere `type: "connector"` e ogni sigla associata deve esistere in `properties.pins` di quel connettore. Senza un connettore verificato, ometti il blocco.
