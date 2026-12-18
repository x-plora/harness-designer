# Sicurezza

[English](SECURITY.md) · [Русский](SECURITY.ru.md)

## Dati e salvataggio

Harness Designer funziona localmente in Electron senza backend, account, database o telemetria. I disegni restano sul computer. I dati di recupero sono memorizzati nel profilo locale dell'applicazione e i disegni collegati vengono salvati automaticamente nei rispettivi file `.json`. L'applicazione non carica i disegni su un server.

## Permessi dei plugin

L'applicazione è distribuita senza plugin e il caricamento di plugin esterni è disabilitato. L'API di estensione rimane nel codice sorgente. Quando l'host carica codice attendibile, questo viene eseguito nel contesto del renderer dell'editor, con accesso al disegno, alla memoria locale e all'interfaccia desktop limitata esposta dal preload. L'host intercetta gli errori durante l'esecuzione.

Il renderer Electron opera in una sandbox. Il processo principale controlla l'accesso ai file tramite token assegnati alle singole viste.

## Apertura dei file

Ogni file `.json` passa da `normalizeDoc` appena viene aperto. La funzione ricostruisce il documento campo per campo, scarta i riferimenti a elementi mancanti, gli identificativi duplicati e i segmenti che collegano un nodo a se stesso. Riporta anche i valori entro gli intervalli previsti. Un file malformato o modificato a mano può alterare il disegno. L'applicazione può recuperare da questa situazione e tratta sempre il contenuto del file come dati.

## Segnalare un problema

Apri una issue su GitHub. Se preferisci parlarne in privato, segnalalo nell'issue senza includere i dettagli. Ti verrà indicato un canale privato.

Indica la versione dell’applicazione, il sistema operativo, i passaggi per riprodurre il problema e il risultato osservato.
