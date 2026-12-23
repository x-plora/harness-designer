# Ricerca utenti sugli scenari chiave

[English](USER_RESEARCH.md) · [Русский](USER_RESEARCH.ru.md)

Questo documento è il modello di lavoro per l’attività U1 del [piano di ottimizzazione](PROJECT_OPTIMIZATION_PLAN.it.md): una breve ricerca di usabilità sugli scenari chiave di Harness Designer. Le sessioni non sono ancora state svolte; qui sono descritti la procedura, le tabelle di osservazione e le regole di priorità, mentre i risultati si registrano solo dopo sessioni reali. Non compilare il documento con risultati attesi o inventati.

## Obiettivo e criteri di riuscita

- Svolgere 3–5 sessioni brevi di 30–45 minuti con utenti reali per verificare gli scenari chiave: inserimento dei componenti, disposizione dei rami e collegamento dei fili, terminazione e guaina termorestringente, documenti, pubblicazione della revisione, salvataggio e recupero.
- Trovare passaggi inutili, punti poco chiari, errori e messaggi fuorvianti nelle azioni tipiche; non addestrare il partecipante e non mostrare la soluzione durante il compito.
- Uno scenario è completato quando il partecipante arriva al risultato atteso senza aiuto del moderatore e senza perdita di dati. Registrare ogni suggerimento, ripetizione, annullamento e deviazione, anche se lo scenario viene poi completato.
- La ricerca è completa quando sono registrate 3–5 sessioni, ogni scenario chiave ha osservazioni, ogni risultato ha una gravità e una citazione, e i risultati principali rimandano a modifiche in U1, [U2 e U3](PROJECT_OPTIMIZATION_PLAN.it.md), [README](../README.it.md) o nelle guide utente.

## Partecipanti

Invitare 3–5 persone, almeno un principiante e un utente esperto, su due o tre ruoli. Una sessione per partecipante. Usare solo copie di prova dei disegni.

| Ruolo                                 | Esperienza da registrare       | Perché includerlo                                                           |
| ------------------------------------- | ------------------------------ | --------------------------------------------------------------------------- |
| Ingegnere progettista/tecnologo       | prime settimane o uso regolare | autore principale del disegno, dello schema e delle revisioni               |
| Addetto al montaggio cablaggi/tecnico | prime settimane o uso regolare | lavora con il foglio di montaggio, la terminazione, la guaina e i documenti |
| Controllore qualità/capo officina     | prime settimane o uso regolare | verifica i documenti, le revisioni pubblicate e la sola lettura             |

Per ogni partecipante registrare: identificativo (`P1`, `P2`, …), ruolo, livello di esperienza, lingua dell’interfaccia (`ru`, `en`, `it`) e piattaforma (Windows o macOS).

## Scenari

Per ogni scenario registrare il tempo dalla lettura del compito al risultato dichiarato, gli errori e i risultati errati, i suggerimenti e l’aiuto usati, i passaggi inutili e i ritorni indietro. Il moderatore legge solo il compito, non indica dove cliccare e annota il primo punto in cui il partecipante esita.

### S1. Inserire un connettore e un’apparecchiatura elettrica

Compito: posizionare sul foglio di montaggio/disegno un connettore e una posizione di apparecchiatura elettrica, compreso il blocco fusibili BP-2-01.

Passaggi osservati: aprire la libreria di componenti, cercare il connettore e BP-2-01, posizionarli nel disegno, controllare le viste `body` e `front`, i pin e gli slot dei fusibili, installare un fusibile in uno slot, verificare la posizione nella distinta materiali (BOM).

Registrare: tempo, errori, suggerimenti, passaggi inutili, se il partecipante capisce il collegamento diretto dei fili e gli slot dei fusibili, e se l’immagine e i conteggi corrispondono alle attese.

### S2. Disporre i rami e collegare i fili nello schema

Compito: disporre un ramo tra due giunzioni, aggiungere un connettore o uno splice, collegare i fili nello schema e compilare la tabella cavità.

Passaggi osservati: creare o selezionare una giunzione, disporre un ramo (tasto `B`), posizionare il connettore, passare allo schema, collegare i contatti, compilare o verificare la tabella cavità, controllare la distinta fili.

Registrare: tempo, collegamenti errati e annullamenti, suggerimenti, passaggi inutili, e se il partecipante trova i comandi di ramo, contatto e cavità senza cercare.

### S3. Terminazione e guaina termorestringente

Compito: assegnare un terminale e una guaina termorestringente a un’estremità del filo e controllare il risultato nel disegno e nella BOM.

Passaggi osservati: aprire **Terminazione…**, scegliere un terminale e una guaina termorestringente, controllare compatibilità e intervallo di sezione del filo, applicare la scelta, controllare la protezione dell’estremità nel foglio di montaggio e la posizione nella BOM.

Registrare: tempo, errori, suggerimenti, passaggi inutili, e se il partecipante capisce gli elenchi di compatibilità e la differenza tra terminale e guaina termorestringente.

### S4. Verificare i documenti

Compito: generare la distinta fili, la distinta materiali (BOM) e il documento di crimpatura, aprire il documento di convalida ed esportare un documento in CSV.

Passaggi osservati: aprire la sezione di produzione, scegliere ogni documento, confrontare i valori con il disegno, leggere i messaggi di convalida, esportare e trovare il file.

Registrare: tempo, errori, suggerimenti, passaggi inutili, se il partecipante trova il documento necessario e se le colonne, i totali e i messaggi sono chiari.

### S5. Pubblicare una revisione e aprire la precedente in sola lettura

Compito: pubblicare una revisione con l’autore, confermare lo stato, poi aprire la revisione precedente in sola lettura e verificare che la scrittura sia bloccata.

Passaggi osservati: aprire la pubblicazione della revisione, inserire l’autore, pubblicare, controllare l’elenco e lo stato delle revisioni, aprire la revisione precedente, verificare lo stato di sola lettura e le azioni successive disponibili.

Registrare: tempo, errori, suggerimenti, passaggi inutili, e se il partecipante capisce cosa è stato salvato, quale revisione è aperta e perché la scrittura è bloccata.

### S6. Salvare e riaprire `.hdraw`; recuperare dopo un guasto

Compito: salvare il disegno come `.hdraw`, chiuderlo e riaprirlo, poi simulare un guasto su una copia di prova e recuperare il lavoro dopo il riavvio dell’applicazione.

Passaggi osservati: salvare il file, controllare la conferma e il nome del file, chiuderlo e riaprirlo, modificarlo, chiudere l’applicazione senza salvare, riavviarla, trovare la copia di recupero, confrontare il documento recuperato con lo stato non salvato.

Registrare: tempo, errori, suggerimenti, passaggi inutili, perdita di dati, e se il partecipante capisce se il lavoro è stato salvato o recuperato.

## Domande dopo il compito

Porre le domande dopo lo scenario o alla fine della sessione. Usare domande aperte senza suggerire cause o soluzioni; chiedere esempi e non difendere il progetto.

- Descriva passo per passo cosa ha fatto.
- Cosa le è risultato poco chiaro in questo compito?
- Cosa si aspettava che accadesse in questo punto?
- Cosa la infastidiva o rallentava il lavoro?
- Dove ha cercato aiuto o documentazione?
- Se ripetesse questo compito domani, cosa farebbe in modo diverso?

Registrare le risposte come brevi citazioni letterali con partecipante e scenario.

## Registrazione dei risultati

Compilare una riga per partecipante e scenario; assegnare a ogni risultato un identificativo (`F-1`, `F-2`, …). Gravità: **bloccante** (scenario non completato o rischio di perdita di dati), **grave** (completato con aiuto, con risultato errato o con lunga deviazione), **minore** (passaggio inutile o incomprensione senza risultato errato), **estetico** (formulazione o dettaglio visivo).

| Partecipante / scenario | Tempo | Errori                    | Citazioni                          | Gravità | Risultato                   |
| ----------------------- | ----- | ------------------------- | ---------------------------------- | ------- | --------------------------- |
| `P1` / `S1`             |       | `F-1` (grave): segnaposto | «citazione di esempio — eliminare» | grave   | riga di esempio — eliminare |

## Priorità

Ordinare i risultati per «frequenza × impatto × costo». La frequenza è il numero di partecipanti o scenari coinvolti; l’impatto è 3 per un bloccante, 2 per grave, 1 per minore e 0,5 per estetico; il costo è 1 per una piccola modifica, 2 per la revisione di un dialogo o comando e 3 per un nuovo flusso o una modifica del modello. Punteggio = frequenza × impatto ÷ costo. Ordinare per punteggio decrescente; i bloccanti e i risultati con perdita di dati restano in cima indipendentemente dal punteggio. L’elenco prioritario contiene solo risultati registrati con una citazione o un’osservazione.

## Risultato e passi successivi

Il risultato della ricerca è un elenco prioritario di modifiche. Per ogni risultato indicare scenario, modifica proposta, punteggio e destinazione:

| Risultato | Scenario | Modifica proposta | Priorità | Destinazione                      |
| --------- | -------- | ----------------- | -------- | --------------------------------- |
| `F-1`     | `S1`     | segnaposto        | alta     | codice U1, U2, U3, README o guida |

Destinazioni: U2 per terminologia e testi RU/EN/IT, U3 per i messaggi di salvataggio, recupero e revisioni, [README](../README.it.md), [guida alla produzione](PRODUCTION.it.md), [guida alla libreria di componenti](COMPONENT_LIBRARY.it.md) e [guida all’aggiunta di un componente](COMPONENT_ADDITION.it.md). Completare il documento con i risultati effettivamente raccolti dopo le sessioni; fino ad allora resta un modello.

## Limiti

- La sessione verifica solo gli scenari elencati e la loro usabilità. Prestazioni (T4, T5, P3) e sicurezza (T9) non sono comprese.
- Installazione, pacchettizzazione e controlli di rilascio (P2) non sono compresi.
- Usare copie di prova; non aprire e non sovrascrivere i file di lavoro reali del partecipante. Non modificare codice, disegni e dati della libreria durante la sessione.
