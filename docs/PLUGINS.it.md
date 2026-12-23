# Guida ai plugin / Plugin guide

[English](PLUGINS.md) · [Русский](PLUGINS.ru.md)

> Il contratto di riferimento è `src/plugins/api.ts`.

---

# Italiano

L’applicazione desktop è distribuita senza plugin e il caricamento di plugin esterni è disabilitato. Questo documento descrive l’API di estensione mantenuta nel codice sorgente.

## Cos'è un plugin

Un plugin è un **modulo ES** (un file `.js`) che l'applicazione carica con un `import()` dinamico e che
aggiunge funzionalità senza toccare il codice di Harness Designer: comandi, voci di menù contestuale,
regole di verifica, esportatori, simboli di connettore, nomi colore, sezioni della barra laterale e
traduzioni.

Un plugin **non** è compilato insieme all'applicazione: è JavaScript puro, servito così com'è. Non può
usare gli alias `@/...`, non può importare i moduli interni e non ha bisogno di alcun passo di build.
Tutto ciò che gli serve arriva dall'oggetto `api` passato ad `activate`.

## L'oggetto da esportare

Il modulo deve esportare come **default** un oggetto `HarnessPlugin`:

```ts
interface HarnessPlugin {
  /** identificativo univoco e stabile: distingue il plugin e isola la sua memoria */
  id: string;
  /** nome mostrato nel pannello Plugin */
  name: string;
  version?: string;
  author?: string;
  description?: string;
  activate(api: PluginAPI): void | Promise<void>;
  deactivate?(): void;
}
```

`id` non va più cambiato dopo la prima pubblicazione: è la chiave con cui il plugin viene ricordato fra
una sessione e l'altra e con cui è indicizzata la sua memoria (`api.storage`).

## Ciclo di vita

1. **Caricamento**: l'host importa il modulo dalle risorse incluse e legge l'export default.
2. **`activate(api)`**: è qui che va registrato _tutto_. Può essere `async`: l'host attende la promessa.
3. **Uso**: i contributi restano attivi finché il plugin è abilitato.
4. **`deactivate()`** (facoltativa) e funzioni passate a **`api.onDispose(fn)`**: vengono eseguite alla
   disattivazione o alla rimozione.

Ogni contributo registrato tramite `api` è **revocabile**: l'host raccoglie da sé le funzioni di rimozione e
le esegue alla disattivazione, quindi comandi, voci di menù, regole ed esportatori spariscono senza
ricaricare la pagina. `api.onDispose` serve per ciò che l'host non conosce: timer, `addEventListener` sul
`document`, `AbortController`, connessioni.

Un errore sollevato durante il caricamento, in `activate` o dentro un contributo viene intercettato
dall'host: il plugin viene segnato come _fallito_ nel pannello Plugin e l'applicazione prosegue.

Due accortezze pratiche:

- **guardia dopo la disattivazione**: una voce di menù già aperta può essere premuta dopo che il plugin è
  stato disabilitato; tenere un flag `disposed` impostato da `onDispose` e uscire subito;
- **i nomi colore restano, le traduzioni del plugin no**: `api.colors.registerName` alimenta un registro
  dei colori di sola aggiunta, quindi un colore resta riconosciuto dopo la disattivazione. I messaggi di
  `api.i18n.add` e `api.i18n.registerLocale` vivono in un livello separato del plugin, vengono rimossi alla
  disattivazione e non possono sostituire le chiavi predefinite.

## PluginAPI: elenco completo

```ts
interface PluginAPI {
  /** id dichiarato dal plugin */
  readonly id: string;
  /** versione dell'applicazione, per adattarsi a più versioni */
  readonly appVersion: string;
  /** traduzione nella lingua attiva: t("chiave", { nome: "valore" }) */
  readonly t: (key: string, params?: Record<string, string | number>) => string;

  /* --- documento --- */
  getDoc(): HarnessDoc;
  /** una sola azione annullabile; false se la funzione non ha cambiato nulla */
  edit(mutate: (doc: HarnessDoc) => void, reason?: string): boolean;
  getSelection(): Selection | null;
  select(selection: Selection | null): void;

  /* --- contributi --- */
  commands: {
    register(command: {
      id: string;
      /** chiave i18n del titolo mostrato nella palette (Ctrl+K) */
      titleKey: string;
      /** scorciatoia dichiarativa, es. "Ctrl+Alt+M" */
      shortcut?: string;
      run(app: AppContext): void | Promise<void>;
    }): void;
  };
  menu: {
    /** invocata ad ogni apertura del menù contestuale: restituisci le voci da aggiungere */
    contribute(fn: (ctx: { target: Selection | null; world: Point; app: AppContext }) => MenuItem[]): void;
  };
  validation: { addRule(rule: ValidationRule): void };
  exporters: { register(exporter: Exporter): void };
  symbols: { registerConnector(symbol: ConnectorSymbol): void };
  colors: { registerName(name: string, hex: string): void };
  i18n: {
    /** le tue stringhe; le chiavi predefinite sono protette e non si sostituiscono */
    add(locale: string, messages: Record<string, string>): void;
    /** una lingua nuova con il nome e le stringhe del plugin */
    registerLocale(locale: string, name: string, messages: Record<string, string>): void;
  };

  /* --- interfaccia --- */
  ui: {
    toast(message: string): void;
    confirm(options: {
      title: string;
      body: string;
      confirmLabel?: string;
      cancelLabel?: string;
      danger?: boolean;
    }): Promise<boolean>;
    prompt(options: {
      title: string;
      label: string;
      value?: string;
      placeholder?: string;
    }): Promise<string | null>;
    /** sezione aggiuntiva del pannello proprietà */
    sidebarSection(
      section: (container: HTMLElement, selection: Selection | null, app: AppContext) => void,
    ): void;
  };

  /* --- eventi, memoria, pulizia --- */
  events: { on(event: "doc" | "selection" | "load", fn: (payload: unknown) => void): () => void };
  storage: { get<T>(key: string, fallback: T): T; set(key: string, value: unknown): void };
  onDispose(fn: () => void): void;
}
```

### Tipi che ricorrono

```ts
type EntityType = "node" | "segment" | "inline" | "table";
interface Selection {
  type: EntityType;
  id: string;
}
interface Point {
  x: number;
  y: number;
}

type MenuItem =
  | { label: string; run: () => void; danger?: boolean; disabled?: boolean; shortcut?: string }
  | { separator: true }
  | { header: string };

interface ValidationRule {
  id: string;
  run(ctx: {
    doc: HarnessDoc;
    t: Translate;
    tables: CavityTable[]; // tabelle cavità già riconosciute
    byOwner: Map<string, CavityTable>; // indicizzate per nome del connettore
  }): Issue[];
}

interface Issue {
  rule: string;
  severity: "error" | "warning";
  message: string;
  target?: Selection; // rende il problema cliccabile nel rapporto di verifica
}

interface Exporter {
  id: string;
  labelKey: string;
  run(app: AppContext): void | Promise<void>;
}

interface ConnectorSymbol {
  id: string; // finisce in node.style, quindi nel file del disegno
  labelKey: string; // chiave i18n del nome nei menù
  tip: number; // distanza dall'origine alla punta, per collocare l'etichetta
  draw(group: SVGGElement): void;
  hidden?: boolean;
  role?: "housing" | "termination"; // classificazione del simbolo del componente
}
```

`AppContext` (in `src/app/context.ts`) è il contesto completo dell'applicazione, ricevuto dai comandi e
dalle voci di menù: `store`, `renderer`, `schematic`, `t`, `dialogs`, `toast`, `commands`, `plugins`,
`exporters`, `doc`, `version`, oltre a `refreshUi()`, `refreshProps()`, `showReport()`,
`openFilePicker()`, `pickCsv()`.
Da lì passa, per esempio, `app.renderer.contentBBox()` per sapere dove finisce il disegno.
`app.schematic` è la vista schema: `fitView()`, `zoomBy()`, `centerOnBox(nome)` e `invalidate()` quando
hai cambiato il documento senza passare da `store` (cosa che comunque non dovresti fare).

### Regole di buon vicinato

- **Nessun testo a schermo scritto a mano.** Ogni stringa visibile passa da `t("chiave")`; le chiavi si
  registrano con `api.i18n.add` per **tutte** le lingue dell'applicazione (`it`, `en` e `ru`). Convenzione dei
  nomi: `plugin.<id>.<nome>`. Le chiavi predefinite non si possono sostituire e le traduzioni del plugin
  vengono rimosse alla disattivazione.
- **Modifiche solo tramite `api.edit`.** Mutare il documento fuori da `edit` non aggiorna cronologia,
  salvataggio automatico e ridisegno.
- **Prefissa gli identificativi** di comandi, regole e simboli con l'id del plugin, per non collidere con
  altri plugin.
- **Niente `alert`/`confirm`/`prompt` nativi**: usa `api.ui.confirm` e `api.ui.prompt`.
- **Nessuna dipendenza esterna**: l'applicazione deve restare utilizzabile offline.

## Host delle estensioni

Le preferenze dei plugin e i dati di `api.storage` rimangono nel profilo locale dell'applicazione, separati dai file dei disegni.

### Permessi

I plugin operano nel contesto del renderer dell'editor e hanno accesso al disegno e all'interfaccia desktop limitata. L'host intercetta gli errori dei plugin. Per il modello dei permessi consulta [Sicurezza](../SECURITY.it.md).

## Modello minimo da copiare

```js
export default {
  id: "mio-plugin",
  name: "Il mio plugin",
  version: "1.0.0",
  author: "Nome Cognome",
  description: "Che cosa aggiunge, in una riga.",

  activate(api) {
    let disposed = false;
    api.onDispose(() => {
      disposed = true;
    });

    api.i18n.add("it", { "plugin.mio-plugin.hello": "Ciao dal plugin" });
    api.i18n.add("en", { "plugin.mio-plugin.hello": "Hello from the plugin" });

    api.commands.register({
      id: "mio-plugin.hello",
      titleKey: "plugin.mio-plugin.hello",
      run() {
        if (disposed) return;
        api.ui.toast(api.t("plugin.mio-plugin.hello"));
      },
    });
  },
};
```

Il comando compare subito nella palette (`Ctrl+K`) con il titolo tradotto.

## Simboli dei connettori e colori

Il renderer definisce il simbolo `round` per i corpi dei connettori circolari. L'identificativo rimane in `node.style` nei disegni JSON esistenti e la visualizzazione è indipendente dalle preferenze precedenti del plugin. La tavolozza standard riconosce le sigle DIN 47002 come `ge/sw`.

Per lo sviluppo di estensioni, `api.symbols.registerConnector` accetta una funzione di disegno `draw(g)`. Il gruppo SVG è ruotato affinché il filo entri da destra e l'origine si trovi sul nodo. Il simbolo si sviluppa verso le _x_ negative e `tip` dichiara la distanza dall'origine alla punta per il posizionamento dell'etichetta. I ruoli `housing` e `termination` classificano i simboli per i moduli dei componenti. `api.colors.registerName` registra nomi colore aggiuntivi.
