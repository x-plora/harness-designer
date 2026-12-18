# Contrasto del testo dei controlli

[English](CONTROL_CONTRAST_PLAN.md) · [Русский](CONTROL_CONTRAST_PLAN.ru.md)

Approvato: usare APCA come misura del contrasto percettivo. Dopo aver visto lo sfondo arancione più scuro, l'utente ha chiesto esplicitamente di ripristinare `#EE6B1E` e ha scelto il testo bianco dando priorità ad APCA. Questa coppia dà circa Lc −63 e un contrasto WCAG di 3,11:1, inferiore alla soglia WCAG AA per il testo di dimensioni normali. Conservare gli sfondi esistenti e scegliere colori in primo piano contrastanti per gli altri controlli, usando WCAG 2.2 AA come soglia minima per questi ultimi.

Riferimenti: [APCA](https://git.apcacontrast.com/documentation/README.html) e [criterio di contrasto WCAG 2.2](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum).

- [x] In `src/styles/app.css` e `src/styles/webawesome.css`, ripristinare lo sfondo dell'accento brillante e conservare i colori originali degli stati. Usare il testo bianco nelle azioni arancioni, nei menu e nelle voci selezionate dei selettori. Scegliere colori leggibili per gli altri pulsanti, campi e segnaposto, suggerimenti e controlli di stato nei due temi.
- [x] Verificare le coppie di colori effettivamente renderizzate con APCA e WCAG 2.2. Riportare l'eccezione arancione e bianco scelta dall'utente, verificando il contrasto di almeno 4,5:1 per il restante testo attivo. Usare la struttura e gli stili dei controlli esistenti, senza ulteriori dipendenze in fase di esecuzione.
- [x] Verificare i temi chiaro e scuro, eseguire i test pertinenti e le build web, autonoma e macOS, aggiornare il grafo del codice. Registrare risultati e limiti.

## Risultati

Le build web, autonoma e macOS sono riuscite. Revisione, ESLint, Prettier, 1122 test Vitest e aggiornamento del grafo del codice sono riusciti. Tutti i 37 test desktop sono riusciti con un percorso `TMPDIR` canonico (l'alias di percorso predefinito di macOS causa un errore preesistente in un'asserzione sui percorsi temporanei).

I controlli renderizzati nei due temi sono stati verificati nelle tre build. Tutte le 547 coppie di testo campionate al di fuori dell'eccezione arancione concordata raggiungono almeno 5,73:1. I 104 campioni di testo bianco su arancione comprendono gli sfondi originali negli stati normale, al passaggio del puntatore e premuto. Il bianco su `#EE6B1E` misura Lc −62,7 e 3,11:1. Al passaggio del puntatore si misurano Lc −60,2 e 2,91:1 nel tema chiaro, Lc −57,8 e 2,74:1 nel tema scuro. Lo sfondo premuto campionato misura Lc −69,9 e 3,75:1. Il valore assoluto minimo di Lc nei campioni ordinari è 44,0. Le misurazioni riguardano il contrasto cromatico; i requisiti APCA relativi a dimensione e peso del carattere erano fuori dall'ambito della verifica. Nessuna asserzione del browser è fallita e non sono state osservate eccezioni JavaScript.
