# Documenti di produzione e revisioni

[English](PRODUCTION.md) · [Русский](PRODUCTION.ru.md)

Apri **Produzione** nell’editor per preparare i documenti di fabbricazione del cablaggio corrente. L’anteprima e le esportazioni utilizzano gli stessi fili fisici, contatti, assegnazioni dei componenti e parametri di produzione. I documenti in bozza sono disponibili anche con dati incompleti. Controlla l’elenco dei problemi nell’anteprima prima di rilasciare i documenti per la fabbricazione.

## Prepara il cablaggio

1. Definisci i collegamenti, i percorsi e le lunghezze fisiche dei fili. Inserisci le maggiorazioni di taglio, indicando esplicitamente zero dove opportuno, e approva le lunghezze di taglio.
2. Assegna alloggiamenti, terminali, materiali dei fili e componenti di protezione. Controlla i codici articolo, i produttori e i multipli d’ordine. Inserisci i rapporti di consumo delle protezioni e le lunghezze delle guaine termorestringenti. Aggiungi gli altri materiali necessari alla fabbricazione.
3. Nelle **Impostazioni di produzione**, inserisci e conferma i dati di crimpatura e montaggio dei contatti fisici e degli alloggiamenti. Usa una fonte di fabbricazione confermata per utensili, matrici, lunghezze di spelatura, dimensioni, numero di fili e istruzioni di montaggio. Le modifiche ai componenti, ai fili o ai parametri corrispondenti possono richiedere una nuova conferma.
4. Configura le etichette dei fili e controlla l’anteprima. Specifica in millimetri le dimensioni della carta e delle etichette, i margini e gli spazi.
5. Controlla i documenti e risolvi i problemi bloccanti. Inserisci il codice articolo del cablaggio e la revisione.

Nelle **Impostazioni di produzione**, apri **Materiali dei fili**. Per i fili senza materiale assegnato, l’applicazione cerca materiali con sezione e colore corrispondenti esattamente. Se trova una sola corrispondenza, preseleziona il materiale e lo mostra in grigio. Se ne trova più di una, mostra i materiali corrispondenti in cima all’elenco. Puoi anche scegliere un materiale manualmente. Spunta i fili da aggiornare e fai clic su **Assegna materiale**. La scelta viene confermata nella bozza della finestra, il tipo dei fili selezionati viene aggiornato in base al materiale e l’assegnazione viene mostrata nel colore normale del testo. Fai clic su **Applica** per registrare le modifiche nel cablaggio. Puoi scartare la bozza annullando la finestra di dialogo oppure annullare le modifiche dopo averle applicate.

## Documenti

| Documento                      | Contenuto                                                                                                                                                                                                       |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Distinta materiali (BOM)       | Lunghezze di taglio dei fili, alloggiamenti, terminali, protezioni e altri materiali. Il consumo, i subtotali noti e le quantità da acquistare tengono conto dell’unità e del multiplo d’ordine dei componenti. |
| Scheda di crimpatura           | Una riga per ogni estremità del filo, raggruppata per contatto fisico, con terminale, metodo, spelatura, utensili, dimensioni, capacità e fonte.                                                                |
| Etichette dei fili             | Due etichette per filo fisico con campi identificativi e impaginazione configurabili.                                                                                                                           |
| Scheda di continuità           | Reti elettriche, verifiche di continuità e isolamento attese, con campi per risultati e note. I fili in parallelo indistinguibili nella verifica comune di continuità sono segnalati.                           |
| Scheda di montaggio connettori | Una scheda per alloggiamento con geometria salvata, orientamenti, posizioni delle cavità, fili, terminali, guarnizioni, tappi, blocco secondario e istruzioni di montaggio.                                     |

L’applicazione desktop esporta in PDF, Excel (.xlsx) e CSV. Il CSV contiene dati tabellari. Le pagine delle etichette possono essere esportate anche in SVG. Le esportazioni comprendenti più pagine SVG sono raccolte in un archivio ZIP. Le pagine delle etichette in bozza in SVG e PDF riportano in modo visibile la filigrana Bozza nella lingua selezionata. I PDF in bozza includono anche una pagina informativa con lo stato e gli eventuali problemi. Le stesse informazioni sono conservate nei metadati degli SVG. Le dimensioni della carta e delle etichette rimangono invariate. Stampale nelle dimensioni originali.

## Pubblica una revisione

Nell’applicazione desktop, scegli **Pubblica revisione**, inserisci il numero di revisione e l’autore, quindi seleziona la cartella del progetto. Il numero ammette 1–64 caratteri ASCII. Inizia con una lettera o cifra, poi usa lettere, cifre, punti, trattini bassi o trattini. Il numero non può terminare con un punto né coincidere con la revisione precedente. Per pubblicare, occorre risolvere tutti i problemi bloccanti.

L’applicazione crea una revisione completa nella cartella del progetto selezionata:

```text
revisions/
  Rev-<numero>/
    harness.json
    … documenti di produzione in PDF, XLSX e CSV
    … pagine delle etichette in SVG
```

Ogni revisione contiene il JSON completo del cablaggio, con i dati salvati dei componenti, l’identificativo del progetto, il riferimento alla revisione precedente (se presente), l’autore, la data di approvazione e il checksum SHA-256. Se un documento contiene più tabelle, i rispettivi CSV vengono salvati separatamente nella cartella della revisione.

La pubblicazione prepara l’intero pacchetto prima di rendere disponibile la revisione. Una revisione approvata esistente non può essere sovrascritta. In caso di errore, l’applicazione lo segnala e conserva le revisioni pubblicate in precedenza. Se il pacchetto completo della revisione esiste già quando un’operazione finale non riesce, l’avviso riporta il percorso e l’errore. Dopo una pubblicazione riuscita, il documento di lavoro registra la revisione pubblicata nella propria cronologia delle revisioni. L’aggiornamento di questi metadati è indipendente dai comandi Annulla e Ripristina delle modifiche al disegno. Se il documento di lavoro cambia durante la preparazione, la pubblicazione viene annullata. Ripeti il comando. Se cambia dopo l’avvio della pubblicazione vera e propria, questa può riuscire e l’applicazione conserva la cronologia delle revisioni del documento di lavoro, segnalando la situazione.

## Lavora con le revisioni approvate

Usa **Revisioni** per consultare la cartella del progetto selezionata e aprire una revisione pubblicata. L’applicazione ne verifica l’integrità e la apre in sola lettura. Per effettuare modifiche, crea una nuova bozza a partire dalla revisione approvata. La bozza conserva l’identificativo del progetto e il riferimento alla revisione precedente. Inserisci un nuovo numero di revisione e, quando richiesto, salva la copia di lavoro in un file JSON separato.

Seleziona una revisione pubblicata e confrontala con un’altra revisione dello stesso progetto o con il documento corrente. Il confronto usa identificativi stabili per individuare aggiunte, rimozioni e campi modificati, compresi fili fisici, contatti, elementi del disegno, componenti e parametri di produzione. Esporta il confronto per conservare un registro delle modifiche. Quando esiste una revisione precedente, il pacchetto pubblicato include il confronto con questa.

I file JSON dei cablaggi delle versioni precedenti si aprono come documenti di lavoro. Completa i dati dei collegamenti fisici e di fabbricazione richiesti prima di pubblicarli come revisioni approvate.
