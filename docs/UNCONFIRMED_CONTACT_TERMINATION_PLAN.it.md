# Terminali dei contatti non confermati

[English](UNCONFIRMED_CONTACT_TERMINATION_PLAN.md) · [Русский](UNCONFIRMED_CONTACT_TERMINATION_PLAN.ru.md)

Piano approvato dall’utente. Contatti come W05 e W07 possono avere terminali già assegnati, ma la finestra di assegnazione e la distinta dei materiali di protezione li escludono perché le loro etichette sono contrassegnate come non confermate.

- [x] In `src/core/connector-end-protection.ts`, includere tutti i contatti esistenti appartenenti al connettore tra i destinatari dei terminali. Conservare gli ID dei contatti, le assegnazioni e lo stato non confermato. Continuare a segnalare come non disponibile un’assegnazione a un contatto assente.
- [x] Aggiungere una verifica di regressione in `tests/connector-end-protection.test.ts` per l’apertura di un disegno precedente, il recupero e la modifica dei terminali assegnati per ID del contatto, la riapertura di un disegno salvato e l’inclusione dei terminali assegnati nella distinta.
- [x] Verificare con X-Dev gli scenari interessati, compresi la finestra di assegnazione e la distinta. Eseguire i test, il controllo dei tipi, il lint e le build. Aggiornare Graphify.
