# Rimuovere l’assegnazione del corpo del connettore

[English](CLEAR_CONNECTOR_TYPE_PLAN.md) · [Русский](CLEAR_CONNECTOR_TYPE_PLAN.ru.md)

Piano approvato dall’utente. La finestra di assegnazione del tipo di connettore offre attualmente solo componenti del catalogo.

- [x] In `src/ui/connector-types.ts`, offrire l’opzione «Nessuno» già presente nelle traduzioni durante l’assegnazione del tipo. Renderla selezionabile nella finestra e distinguerla dall’annullamento.
- [x] In `src/core/connector-types.ts`, rimuovere l’assegnazione del corpo conservando il nodo, la tabella dei contatti, gli ID dei contatti, i fili, i terminali, le cuffie, gli isolanti e il termorestringente. Mostrare il simbolo del terminale assegnato oppure il simbolo di un’estremità senza tipo quando nessun componente lo definisce. Applicare la modifica in un’unica operazione annullabile.
- [x] Verificare selezione e annullamento in `tests/component-menus.test.ts` e il comportamento del modello, annullamento/ripristino, salvataggio/riapertura e distinta in `tests/connector-types.test.ts`. Verificare la finestra nel browser, eseguire test, controllo dei tipi, lint ed entrambe le build, e aggiornare Graphify.
