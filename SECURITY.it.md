# Sicurezza

[English](SECURITY.md) · [Русский](SECURITY.ru.md)

## Dati e salvataggio

Harness Designer è un sito statico e funziona senza backend, account, database o telemetria. Ogni disegno resta sul tuo dispositivo, nel `localStorage` del browser che lo ha aperto per il salvataggio automatico e nei file `.json` che salvi tu. L'applicazione non carica i disegni su un server.

## I plugin hanno gli stessi permessi della pagina

Un plugin è un modulo JavaScript che l'applicazione importa ed esegue. Viene eseguito senza sandbox e può fare tutto ciò che può fare la pagina, compreso leggere e riscrivere il disegno e la sua copia salvata. L'host intercetta gli **errori** dei plugin per evitare che un guasto blocchi l'applicazione. I plugin mantengono i permessi della pagina.

- **Installa solo plugin di cui ti fidi.** Il pannello Plugin mostra questo avviso prima dell'installazione.
- **I plugin esterni si caricano solo su `https:`.** L'applicazione accetta anche gli indirizzi della stessa origine della pagina. Questo consente l'uso dei plugin inclusi, del server di sviluppo e della versione a file unico aperta dal disco. Gli indirizzi HTTP esterni e gli URL `data:` incollati vengono rifiutati perché l'indirizzo di un plugin viene salvato e il plugin viene eseguito a ogni avvio.

## Apertura dei file

Ogni file `.json` passa da `normalizeDoc` appena viene aperto. La funzione ricostruisce il documento campo per campo, scarta i riferimenti a elementi mancanti, gli identificativi duplicati e i segmenti che collegano un nodo a se stesso. Riporta anche i valori entro gli intervalli previsti. Un file malformato o modificato a mano può alterare il disegno. L'applicazione può recuperare da questa situazione e tratta sempre il contenuto del file come dati.

## Segnalare un problema

Apri una issue su GitHub. Se preferisci parlarne in privato, segnalalo nell'issue senza includere i dettagli. Ti verrà indicato un canale privato.

Indica il browser e la sua versione, che cosa hai fatto e che cosa è successo.
