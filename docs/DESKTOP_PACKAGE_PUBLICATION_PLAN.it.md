# Pubblicazione del pacchetto desktop e segnalazione degli errori

[English](DESKTOP_PACKAGE_PUBLICATION_PLAN.md) · [Русский](DESKTOP_PACKAGE_PUBLICATION_PLAN.ru.md)

## Modifiche concordate

- [x] Riprovare a sostituire il pacchetto Windows precedente quando la cartella è bloccata. Se la cartella rimane bloccata, pubblicare il pacchetto verificato in `dist-desktop/updated/`.
- [x] Indicare il percorso effettivo del nuovo eseguibile dopo la creazione del pacchetto.
- [x] Evidenziare in rosso gli errori di creazione del pacchetto nel terminale e segnalarli nelle attività di VS Code.

## Implementazione e verifica

- Aggiornare `scripts/package-desktop.mjs` e `.vscode/tasks.json`. Mantenere la verifica del contenuto del pacchetto e il ripristino del pacchetto precedente in caso di errore durante la sostituzione.
- [x] Verificare la pubblicazione normale, il blocco della cartella principale, l'indisponibilità di entrambe le cartelle e il ripristino dopo un errore di sostituzione. Controllare i messaggi diagnostici e i codici di uscita.
- [x] Eseguire i controlli automatici, creare il pacchetto Windows e aggiornare il grafo del codice. Creare un commit locale.
