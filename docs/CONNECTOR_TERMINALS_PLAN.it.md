# Piano di compatibilità tra corpi connettore e terminali

[English](CONNECTOR_TERMINALS_PLAN.md) · [Русский](CONNECTOR_TERMINALS_PLAN.ru.md)

- [x] Aggiungere lo zoccolo Bosch 3334485008 con diodo come voce separata, con i due SVG forniti, i contatti 30, 85, 86, 87 e 87a, la polarità illustrata e i nomi localizzati. Rimuovere la descrizione Ф57.830.065 e i suoi tre SVG da X-Components. Consentire per entrambi gli zoccoli Bosch terminali femmina da 6,3 mm con linguetta di ritegno; l'unico articolo già compatibile è 1/02505-02. Correggere 1/20608 come terminale privo di linguetta.
- [x] Integrare in `libs/x-components/connectors/` e `terminals/` i codici e le compatibilità verificati sulla documentazione dei produttori, anche per le singole cavità. Consentire la scelta libera quando la compatibilità è sconosciuta. Elencare i codici per corpo, cavità e sezione del filo, con le fonti. Portare a 4 la versione in `library.json`.
- [x] Estendere lo schema e il modello dei componenti. Applicare la stessa compatibilità in `src/core/connector-end-protection.ts` per scelta, validazione e dati derivati. Conservare le assegnazioni incompatibili esistenti con una diagnostica. Continuare a leggere le descrizioni salvate e la regola precedente `terminalSelection`.
- [x] Aggiornare la finestra di terminazione, le stringhe localizzate, i test e la documentazione pertinente. Verificare il filtro per corpo e cavità, la scelta libera quando mancano dati, il rifiuto delle nuove assegnazioni incompatibili, la diagnostica dopo la sostituzione del corpo, il salvataggio e la riapertura.
- [x] Creare e verificare la libreria ed eseguire le verifiche X-Dev. Sostituire E31 in `C:\GIT\bt-wire-harness\wire-harness.json` con lo zoccolo Bosch con diodo, conservando cablaggio e terminali assegnati. Verificare una copia prima della scrittura. Fornire un elenco separato dei codici dei terminali.

La verifica della formattazione dell'intero repository ha rilevato tre problemi preesistenti in `.codex/CREW.md`, `.vscode/settings.json` e `docs/SVG_Prompt.md`. La verifica dei file modificati è riuscita. I codici sono elencati nella [nomenclatura dei componenti](HARNESS_COMPONENT_NOMENCLATURE.it.md).
