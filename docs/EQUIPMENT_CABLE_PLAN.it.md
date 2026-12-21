# Apparecchiature elettriche con cavo integrato

[English](EQUIPMENT_CABLE_PLAN.md) · [Русский](EQUIPMENT_CABLE_PLAN.ru.md)

L'editor supporta già connettori, fili fisici e coppie di connettori accoppiati. La modifica approvata consente di inserire nel disegno un'apparecchiatura elettrica acquistata, ad esempio un sensore induttivo, con il suo cavo di fabbrica e di collegarla al cablaggio.

- [x] Aggiungere alla libreria il tipo apparecchiatura elettrica con codice articolo, SVG, lunghezza nominale e diametro esterno del cavo, numero di conduttori, colore, sezione e funzione di ogni conduttore. Supportare il connettore all'estremità del cavo e l'associazione dei conduttori ai contatti.
- [x] Creare il cavo e i conduttori all'inserimento dell'istanza. La lunghezza effettiva è modificabile per ogni istanza, visibile nel disegno e inclusa nel calcolo del percorso. Deve essere positiva e non può superare la lunghezza di fabbrica. Rifiutare le modifiche che superano tale limite.
- [x] Consentire l'assegnazione del connettore e l'associazione dei conduttori ai contatti. Riutilizzare il meccanismo esistente di accoppiamento dei connettori per il collegamento al cablaggio.
- [x] Contare l'apparecchiatura con il cavo di fabbrica come un'unica voce acquistata nella distinta base. Contare separatamente il connettore montato e i terminali. Escludere i conduttori di fabbrica dalla lista di taglio.
- [x] Verificare il collegamento del sensore, la continuità elettrica, la lunghezza del cavo e il relativo limite, il contenuto della distinta base, il salvataggio, la riapertura e la compatibilità dei disegni esistenti.
- [x] In base al requisito aggiuntivo approvato, segnalare come errore di verifica la lunghezza numerica senza unità (ad esempio `600`) di qualsiasi tratto, impedendo il rilascio in produzione. Le lunghezze con unità supportate (`600 mm`, `0,6 m`) sono valide. Mantenere il controllo esistente per i valori vuoti o illeggibili, i valori originali e il calcolo delle lunghezze dei disegni esistenti.
- [x] Durante l'aggiornamento della libreria, conservare nella definizione salvata dell'apparecchiatura la versione associata del connettore consigliato e l'associazione dei conduttori ai contatti. Proporre la nuova versione quando l'utente effettua una nuova scelta dalla libreria.

Le aree interessate sono la libreria in `libs/x-components/`, il modello in `src/core/`, l'interfaccia in `src/ui/`, il rendering in `src/render/`, i report di produzione, le traduzioni e le verifiche.

Il sensore LJ18A3-8-Z/BY è stato aggiunto alla libreria in base ai dati dell'utente. Il cavo di fabbrica è lungo 1000 mm, ha un diametro esterno di 4 mm e tre conduttori da 0,25 mm²: marrone (+V), nero (OUT) e blu (0 V). Il connettore si assegna nel disegno. Il produttore è sconosciuto. L'SVG fornito è conservato come vista laterale completa. Un'immagine separata del corpo consente all'editor di disegnare il percorso del cavo sulla tavola di montaggio.

## Verifica

Sono riusciti tutti i 1518 test Vitest, il controllo dei tipi, il lint, la formattazione dei file modificati, la build e la verifica di X-Components v7 (369 componenti), entrambe le build del renderer e l'aggiornamento del grafo. In Electron su macOS sono stati verificati l'inserimento del sensore, il limite e la modifica della lunghezza, annulla/ripristina, l'associazione dei contatti, l'accoppiamento, la continuità, la distinta base, la lista di taglio, le unità di misura, il salvataggio e la riapertura, le apparecchiature definite dall'utente e le esportazioni effettive SVG/PDF. Il renderer finale è stato riaperto con il disegno di prova. Sono stati utilizzati un profilo isolato e file di prova. Tutti e tre i problemi emersi dalla revisione indipendente sono stati corretti e ricontrollati. Il riavvio del renderer finale con dati di recupero danneggiati ha sbloccato l’interfaccia e conservato la voce originale byte per byte. Il riavvio a freddo con dati di recupero inseriti artificialmente non è stato confermato.

Test desktop: 128 su 129 riusciti. L'errore `missing restored sources retain their capability and protection without being recreated` si riproduce anche sul commit iniziale `ef02930` con la stessa versione di Node.js 26.13.1. Il controllo completo della formattazione segnala inoltre tre avvisi preesistenti in `.codex/CREW.md`, `.vscode/settings.json` e `docs/SVG_Prompt.md`. Questi file non rientravano nell'intervento.
