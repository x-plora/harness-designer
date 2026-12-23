# Harness Designer

Editor di schemi di cablaggio auto: formboard con fascio a doppia linea, connettori, tabelle cavità,
verifica di coerenza e distinta fili.

[![CI](https://github.com/0xDevDav/harness-designer/actions/workflows/ci.yml/badge.svg)](https://github.com/0xDevDav/harness-designer/actions/workflows/ci.yml)
[![Licenza: MIT](https://img.shields.io/badge/Licenza-MIT-blue.svg)](LICENSE)

[English](README.md) · [Русский](README.ru.md)

Harness Designer è un’applicazione Electron per Windows e macOS. Funziona senza backend o registrazione. Il disegno resta sul computer e viene salvato in un file `.hdraw`, che conserva insieme disegno e revisioni approvate. I vecchi disegni `.json` si aprono ancora e il disegno corrente può essere esportato in JSON.

![Il foglio e lo schema affiancati, con un cablaggio motore a quattro cilindri](docs/images/overview.png)

_Lo schema di esempio incluso, nelle due viste: il foglio a sinistra, lo schema a destra. È il cablaggio
motore di un 1.4 benzina a quattro cilindri: batteria e fusibile principale, scatola fusibili,
alternatore, centralina su due connettori, quattro iniettori e quattro bobine, i sensori, due coppie
accoppiate e il passaparete fino al quadro. Ventiquattro pin-out, oltre settanta fili, e nessun problema
nella verifica. Un filo scelto in una vista si accende anche nell'altra: qui l'alimentazione dell'abitacolo,
dalla scatola fusibili al passaparete, con tutti i rami che percorre accesi lungo il fascio._

## Che cosa fa

| Funzione                      | Descrizione                                                                                                                                                                                  |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Disegno formboard**         | Fascio a doppia linea, calze di giunzione, simboli di terminale, etichette inline per fusibili, corrugato e nastro                                                                           |
| **Squadrato o libero**        | Rami tenuti in orizzontale e verticale con l'angolo che si forma da sé, oppure liberi, con punti di piega dove serve                                                                         |
| **I fili dentro il fascio**   | Selezioni un ramo o un connettore e i fili che ci passano vengono disegnati dalle tabelle cavità, ognuno sulla sua corsia e col suo colore                                                   |
| **Colori dei fili**           | I fili multicolore sono resi come sono davvero: il primo colore è il fondo, gli altri sono bande che lo attraversano, inclinate come se ci fossero avvolte                                   |
| **Vista schema**              | Lo stesso cablaggio letto come circuiti: un riquadro per connettore, un filo per collegamento. Da sola, o accanto al foglio, dove quello che scegli in una vista si accende anche nell'altra |
| **Tabelle cavità**            | Pin-out compilati direttamente sul foglio, legati al loro connettore                                                                                                                         |
| **Alloggiamenti e terminali** | Assegna componenti da X-Components o dalle definizioni salvate nel disegno. Le tabelle riportano i componenti assegnati e le quantità.                                                       |
| **Collegamento automatico**   | Scrivi una destinazione e la cavità corrispondente all'altro capo si compila da sé, colore e sezione compresi                                                                                |
| **Giunti**                    | Due connettori accoppiati: lì il filo finisce e ne comincia un altro, quindi il colore può cambiare e la verifica lo sa                                                                      |
| **Verifica di coerenza**      | Riferimenti incoerenti, cavità mancanti, collegamenti a senso unico, caratteristiche discordanti e lunghezze dei rami mancanti o non interpretabili                                          |
| **Regola dei due capi**       | L’avviso facoltativo sui colori è disattivato per impostazione predefinita. Si attiva nel pannello Verifica. Fili dello stesso colore possono appartenere a circuiti indipendenti.           |
| **Distinta fili**             | Generata dalle tabelle, coppie speculari deduplicate, metraggi sommati, esportabile in CSV                                                                                                   |
| **Lingue**                    | Inglese, italiano e russo; segue la lingua preferita del sistema fino alla scelta manuale, che viene salvata. La lingua di riserva è l’inglese.                                              |
| **Palette dei comandi**       | `Ctrl+K` per ogni azione con la sua scorciatoia                                                                                                                                              |
| **Chiaro e scuro**            | Il foglio resta chiaro in entrambi, perché è quello che si stampa                                                                                                                            |

Il connettore Aptiv 33504115 BLACK ha 24 contatti e tre viste (lato di accoppiamento, lato fili e vista dall’alto) nel catalogo, nella tabella cavità del foglio e nello schema. Il profilo della chiave BLACK è una ricostruzione schematica con geometria approssimativa. Verificare la forma esatta e l’orientamento dei pin sul corpo reale del connettore.

Fai clic con il tasto destro su un connettore e scegli **Assegna tipo di connettore** o **Terminale…** per selezionarne i componenti. Per una tabella contatti senza connettore, collega prima un connettore esistente oppure creane uno collegato. Il comando **Elimina connettore** consente di eliminare il connettore e i fili oppure di rimuovere i componenti conservando i fili, i contatti indipendenti e il percorso.

Scegli **Importa CSV…** nel menu contestuale della tabella contatti oppure **Importa fili** nella palette dei comandi per visualizzare in anteprima i collegamenti e i dati da importare. Usa **+ Nuovo** nel catalogo per aggiungere un componente personalizzato al disegno corrente.

Nella parte superiore della tabella cavità, accanto alle viste del connettore quando disponibili, compaiono la cuffia del connettore, i terminali e gli isolanti dei terminali selezionati. Sono indicati i codici articolo, i disegni dei componenti disponibili, i numeri dei contatti per le assegnazioni individuali e l’applicazione della guaina termorestringente al terminale o ai fili. Le stesse informazioni sono incluse nelle esportazioni SVG e PNG e nella stampa del foglio.

## Avvio rapido

Serve Node 22.12 o superiore per sviluppare e compilare l’applicazione.

```bash
git clone https://github.com/0xDevDav/harness-designer.git
cd harness-designer
npm ci
npm run desktop
```

| Comando                  | Cosa fa                                        |
| ------------------------ | ---------------------------------------------- |
| `npm run desktop`        | Compila e avvia l’app Electron                 |
| `npm run build:renderer` | Compila i file interni del renderer in `dist/` |
| `npm test`               | Vitest sul core                                |
| `npm run typecheck`      | `tsc --noEmit`                                 |
| `npm run lint`           | ESLint                                         |

L’editor TypeScript usa Web Awesome Free 3.16 (MIT) per i componenti dell’interfaccia. Vite integra i componenti e le loro risorse localmente per l’uso offline.

### Applicazione desktop

Dopo aver installato le dipendenze, esegui `npm run desktop` per compilare la libreria di componenti e il renderer e aprire l’app Electron locale. Ogni documento ha una
propria scheda. L’app ripristina le schede e i dati di recupero, usa i dialoghi di sistema per i file
e salva automaticamente nel file collegato. Se il file cambia su disco, la scheda segnala la modifica
da verificare. Con **Salva con nome…** scegli il nome del file `.hdraw` per una nuova copia. Quando un documento in un
formato precedente ha bisogno di una nuova copia, l’app chiede una cartella e crea lì un file `.hdraw` con un nome
libero. Da quel momento il salvataggio automatico scrive nella copia.
L’app offre menu nativi, stampa ed esportazione in PDF. Su macOS, dopo l’installazione, puoi avviarla
dall’icona dell’applicazione o dal Dock.

| Comando                | Sistema di destinazione o funzione               |
| ---------------------- | ------------------------------------------------ |
| `npm run package:win`  | Windows 10/11 x64                                |
| `npm run package:mac`  | macOS su Apple Silicon (arm64)                   |
| `npm run test:desktop` | Test del processo principale, IPC, file e stampa |

Entrambi i comandi di creazione dei pacchetti compilano automaticamente `dist-library/x-components.hdlib`. I comandi `library:build`, `library:verify` e `library:install` permettono anche di compilare, verificare e installare le librerie indipendentemente dall’editor. Consulta la [documentazione delle librerie di componenti](docs/COMPONENT_LIBRARY.it.md) e le [istruzioni di build](docs/DEPLOY.it.md).

`npm run package:mac` installa automaticamente tutte le dipendenze del progetto, comprese quelle
di sviluppo, prima di compilare l’app.

I pacchetti vengono salvati in `dist-desktop/`. Su Windows, avvia
`dist-desktop/Harness Designer-win32-x64/Harness Designer.exe`. La build nativa per macOS crea
`dist-desktop/Harness Designer-darwin-arm64/Harness Designer.app`. È preferibile preparare il pacchetto
macOS su un Mac. Compilandolo da Windows senza i permessi per creare collegamenti simbolici, la
procedura alternativa usa Python 3 e il runner standard per creare
`dist-desktop/Harness Designer-darwin-arm64.zip`. Queste build locali sono prive di firma. Per aprire
e verificare l’app macOS occorre un Mac.

## Come si usa

**Seleziona e sposta è sempre attivo.** Fai clic per selezionare e trascina per spostare nodi, tabelle ed
etichette. Sul foglio e sullo schema, sposta la vista trascinando con il tasto centrale del mouse, trascinando
uno spazio vuoto o scorrendo con due dita sul trackpad in qualsiasi direzione. Usa la rotella del mouse o il
gesto di zoom a due dita sul trackpad per ingrandire o ridurre la vista intorno al puntatore. L’editor riconosce
i gesti automaticamente. Alcuni mouse ad alta precisione e trackpad generano eventi di scorrimento identici.
I pannelli e gli altri controlli dell’interfaccia scorrono normalmente. Funzionano anche i gesti sul touchscreen.

| Azione                         | Come                                                                                                                                                   |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Disegnare un ramo              | Tasto destro sul vuoto → _Inizia un ramo qui_, oppure `B`                                                                                              |
| Normalizzare le lunghezze      | Menu contestuale del foglio di montaggio → _Normalizza lunghezze_. Il segmento con la lunghezza fisica indicata più breve determina la scala.          |
| Normalizzare un segmento       | Menu contestuale del segmento → _Normalizza lunghezza_. Si applica la scala salvata mantenendo fissa l’estremità più vicina al clic lungo il percorso. |
| Ridimensionare il foglio       | Menu contestuale del foglio di montaggio → _Ridimensiona il foglio di montaggio…_, poi inserisci un fattore positivo.                                  |
| Modificare qualsiasi cosa      | Doppio clic sul foglio                                                                                                                                 |
| Aggiungere un'etichetta inline | Tasto destro su un ramo → _Aggiungi etichetta inline qui_                                                                                              |
| Compilare un pin-out           | Doppio clic su una cella, `Tab` per la successiva                                                                                                      |
| Scegliere il colore di un filo | Doppio clic sulla cella colore: tavolozza IEC 60757 e DIN 47002                                                                                        |
| Modificare un collegamento     | Doppio clic sul filo nello schema                                                                                                                      |
| Modificare la sezione del filo | Tasto destro sul filo nello schema → _Modifica sezione…_                                                                                               |
| Copiare e incollare            | `Ctrl+C`, poi `Ctrl+V` ne mette una uguale dov'è il puntatore                                                                                          |
| Sceglierne più di uno          | `Ctrl+clic`, poi tasto destro per ciò che vale su tutto il gruppo                                                                                      |
| Annullare                      | `Ctrl+Z`, e ogni modifica è un solo passo                                                                                                              |

**Non c'è una barra laterale**: le proprietà si modificano dove sono disegnate, il resto sta nel menù del
tasto destro.

### La destinazione di un filo

Si scrive in due modi, entrambi capiti:

```
Verso = "C3.3"                una sola colonna
Verso = "C3"  +  PIN = "3"    divisa in due
```

Compili un capo e l'altro si compila da sé. Se la cavità di arrivo punta già altrove il conflitto viene
segnalato e non si sovrascrive nulla: perdere un collegamento in silenzio è peggio che non crearlo.

## Produzione e revisioni

La sezione **Produzione** raccoglie i documenti di fabbricazione, le etichette dei fili e la gestione delle revisioni. Le revisioni approvate sono memorizzate nello stesso file `.hdraw` del disegno di lavoro: la pubblicazione aggiunge un’istantanea immutabile e non crea cartelle di revisione né file di documenti; i documenti si generano su richiesta. I vecchi file `.json` si aprono come disegni di lavoro e **Salva JSON** esporta il disegno corrente senza cronologia delle revisioni. La [guida alla produzione e alle revisioni](docs/PRODUCTION.it.md) descrive preparazione, esportazione e pubblicazione; il [formato del file](docs/FILE_FORMAT.it.md) è descritto a parte.

## API dei plugin

L’applicazione è distribuita senza plugin e non consente il caricamento di plugin esterni. Il simbolo del connettore circolare DIN è integrato nel renderer. I disegni esistenti con lo stile `round` usano il simbolo integrato e la tavolozza standard riconosce le sigle colore DIN 47002.

L’API di estensione rimane nel codice sorgente. Vedi il [riferimento PluginAPI](docs/PLUGINS.it.md).

## Pacchetti

[Istruzioni per creare i pacchetti desktop](docs/DEPLOY.it.md)

## Struttura del progetto

```
harness-designer/
├── src/
│   ├── main.ts           # avvio: servizi, contesto, ascoltatori
│   ├── app/context.ts    # i contratti dei servizi, da leggere per primo
│   ├── core/             # logica pura, senza DOM: è ciò che i test coprono
│   ├── render/           # disegno SVG
│   ├── ui/               # interfaccia: barra, menù, pannelli, modifica sul posto
│   ├── io/               # archiviazione, file, esportazioni
│   ├── plugins/          # API pubblica e host
│   └── i18n/             # dizionari
├── tests/                # Vitest sul core
└── docs/                 # architettura, pubblicazione, API dei plugin
```

Scelte di progetto e motivazioni: **[docs/ARCHITECTURE.it.md](docs/ARCHITECTURE.it.md)**

## Licenza

MIT: vedi **[LICENSE](LICENSE)**.

Per contribuire: **[CONTRIBUTING.it.md](CONTRIBUTING.it.md)**.

[Registro delle modifiche](CHANGELOG.it.md)

## Crediti

Le icone dell'interfaccia vengono da [Bootstrap Icons](https://icons.getbootstrap.com/) (licenza MIT). I
tracciati sono incorporati nel codice: nessun file viene scaricato dalla rete, così il programma funziona
offline.
