# Zoccolo del relè, assegnazione dei contatti e tabelle delle cavità

[English](RELAY_AND_CAVITY_TABLES_PLAN.md) · [Русский](RELAY_AND_CAVITY_TABLES_PLAN.ru.md)

Questo piano documenta l’implementazione originale nel ramo locale. L’integrazione nell’architettura attuale di Electron e `.hdlib` e la relativa accettazione sono documentate nel [piano di reintegrazione](LOCAL_BRANCH_REINTEGRATION_PLAN.it.md).

- [x] Aggiungere lo zoccolo del relè Ф57.830.065, con cinque contatti femmina da 6,3 mm, codice OKP 45 7373 9078 e le tre viste SVG fornite. Usare le sigle riportate nelle viste anteriore e posteriore fornite (30, 85, 86, 87, 87a).
- [x] Uniformare le tabelle delle cavità nuove ed esistenti all’apertura di un disegno. Adottare l’ordine cavità, colore, sezione, tipo filo, terminazione, destinazione, pin di destinazione, funzione e note. Salvare identificativi stabili delle intestazioni e tradurre la visualizzazione. Conservare i dati dei fili, le unità di sezione e le colonne aggiuntive dell’utente. Separare le destinazioni combinate esistenti quando sono identificabili.
- [x] Consentire la selezione di contatti femmina da 6,3 mm per lo zoccolo del relè dalla libreria dei componenti. Conservare la regola di assegnazione esistente per gli altri involucri.
- [x] Alla selezione del contatto, compilare le celle delle terminazioni e le corrispondenti estremità dei fili con la sigla del contatto. Aggiungere o riutilizzare la voce nel catalogo delle terminazioni del disegno, conservando il codice del produttore nel catalogo. Sincronizzare modifica e rimozione dell’assegnazione in un’unica operazione annullabile.
- [x] Includere nella selezione i contatti dei disegni precedenti dichiarati esplicitamente, come W05 e W07, anche quando la numerazione fisica non è ancora confermata. Escludere dalla selezione i contatti dedotti senza una riga dichiarata.
- [x] Visualizzare l’isolatore e la guaina termorestringente selezionati accanto alla sigla del contatto. Mostrare la guaina assegnata a un singolo filo solo nella riga corrispondente. Conservare separatamente gli identificativi dei componenti per la distinta delle protezioni.
- [x] Raggruppare le schede identiche delle protezioni nella tabella di montaggio per componente e modalità di applicazione, elencando tutti i contatti interessati in una sola scheda. Mantenere distinguibili le diverse modalità di applicazione.
- [x] Denominare le viste corrispondenti dei connettori Lato fili e Lato dispositivo nelle tre lingue. Indicare correttamente la vista laterale del relè.
- [x] Verificare l’inserimento dal catalogo, la conversione delle tabelle esistenti e la conservazione dei dati, il cambio di lingua, l’assegnazione dei contatti e delle protezioni, il salvataggio e la riapertura, l’annullamento e il ripristino delle modifiche e le build di produzione. Aggiornare il grafo di conoscenza.
