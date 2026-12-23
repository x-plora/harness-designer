# Registro delle modifiche

[English](CHANGELOG.md) · [Русский](CHANGELOG.ru.md)

Qui sono raccolte le modifiche principali del progetto. Il formato segue [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) e il progetto usa il [versionamento semantico](https://semver.org/).

## [Non pubblicato]

### Aggiunto

- I fili possono seguire un percorso manuale lungo i rami esistenti. L’editor segnala i percorsi da controllare. Per ogni segmento si può indicare la provenienza della lunghezza. L’editor dei percorsi mostra separatamente le lunghezze di taglio calcolate e approvate e segnala le misure mancanti e le approvazioni da rivedere. La distinta di taglio in CSV è contrassegnata come bozza finché tutte le lunghezze non hanno un’approvazione valida.
- Nel pannello **Fili** puoi cercare, filtrare e modificare i fili, anche in gruppo. L’importazione di CSV e TSV mostra in anteprima nuovi fili, aggiornamenti e conflitti prima di applicare il gruppo con un solo passo di annullamento.
- Un filo si rinomina dal menu contestuale nello schema. La marcatura è visibile nelle proprietà del filo e si modifica lì. Le tabelle di pinout ricevono la colonna standard Marcatura, e le intestazioni `Circuit`, `Circuito`, «цепь» e «номер цепи» vengono lette come marcatura.

### Modificato

- Nello schema il riquadro di un componente segue di nuovo il puntatore. Un ponte tra due contatti di uno stesso connettore è ammesso e un secondo filo sullo stesso morsetto del relè viene confermato. Cancellare o sostituire l'indirizzo del secondo filo non lascia più il campo nella tabella.
- Una tabella di pinout lunga viene disposta in blocchi e sta in una pagina stampata. L’intestazione si ripete sopra ogni blocco e una cavità unita continua nel blocco seguente.
- Fili e contatti ora hanno ID stabili. L’apertura di un disegno in formato precedente conserva la geometria e la disposizione. Il pannello Verifica segnala gli abbinamenti incerti e conserva le righe originali per il controllo. Con **Salva con nome…**, scegli una cartella per creare una copia con un nome libero. Da quel momento il salvataggio automatico scrive nella copia e il file originale resta intatto.
- La regola dei due capi è ora un avviso facoltativo sui colori. È disattivata per impostazione predefinita e si può attivare nel pannello Verifica.

## [1.4.0]

### Modificato

- **Splice nella regola dei due capi.** Tutti i fili dello stesso colore che arrivano a uno stesso splice formano un unico circuito e sono esclusi dalla segnalazione, indipendentemente da quanti sono. Un filo dello stesso colore che va altrove resta un errore. Il messaggio indica lo splice e i connettori esterni al circuito, e vengono evidenziate solo le loro righe. Le diverse bande di colore sui fili in uscita dallo splice, come nel disegno di esempio, sono facoltative.

### Aggiunto

- **Colori esclusi dal controllo.** Nel rapporto Verifica si possono impostare colori che la regola dei due capi ignora, come già fa con il nero della massa. Per esempio, si può escludere il rosso del +12 V. L'esclusione vale per ogni filo di quel colore. Una banda aggiuntiva distingue un altro colore. Usa _Aggiungi colore…_ oppure _Escludi {color} dal controllo_ sulla segnalazione. Per rimuovere un colore dall'elenco, cliccalo. L'elenco si salva con il disegno e le modifiche si possono annullare.

## [1.3.0]

### Aggiunto

- **Fili neri visibili nel tema scuro.** I fili neri o quasi neri hanno un bordo chiaro sul foglio e nello schema. Gli altri colori, l'esportazione e la stampa conservano la resa precedente.
- **Trova e sostituisci** (`Ctrl+F`, `Ctrl+H`) cerca nelle tabelle, nei nomi dei connettori, nelle lunghezze dei rami, nelle etichette e nel cartiglio. Le corrispondenze si evidenziano sul foglio. Si può distinguere tra maiuscole e minuscole o cercare per cella o nome intero. _Sostituisci tutto_ si annulla in un solo passo. Quando si rinomina un connettore, il nuovo nome passa alla tabella e ai riferimenti. Il nome precedente viene conservato se il titolo duplicasse quello di un'altra tabella o smettesse di iniziare con il nome del connettore, sia sul foglio sia in Sostituisci. La verifica segnala entrambi i casi nei disegni che li contengono già. Le frecce accanto al campo Trova portano alla corrispondenza precedente o successiva. Il pannello si chiama Trova finché non viene aperto Sostituisci.
- **Trascinamento dei fili nello schema.** Trascina un capo su un'altra cavità o su un altro connettore per spostarlo. Per creare un filo, trascina da una cavità libera a un'altra. La cavità sotto il puntatore viene contornata, in rosso se un collegamento è scritto a uno dei due capi. Le tabelle cavità si aggiornano a entrambe le estremità, conservando il colore e la sezione del filo. L'operazione si annulla in un solo passo. Se le due cavità hanno colori o sezioni diversi, una finestra chiede quali dati usare oppure offre di unirle con un nuovo splice, lasciando a ciascun lato i suoi dati. _Annulla_ conserva lo stato precedente.
- **Elimina filo.** Fai clic destro sul filo nello schema oppure selezionalo e premi `Canc`. La destinazione viene rimossa da entrambe le cavità. Colore, sezione, funzione e note restano nelle righe, pronti per un nuovo collegamento. L'operazione si annulla in un passo.
- **Menù contestuali nello schema.** Sullo sfondo è disponibile _Adatta vista_. Per un connettore o uno splice compaiono _Elimina connettore_ o _Elimina splice_. Dopo la conferma, il comando scollega i fili, rimuove l'elemento dal foglio e cancella l'eventuale tabella. Per uno splice la domanda riguarda solo l'elemento e i fili. L'operazione si annulla in un passo.
- **Fili da uno splice.** Nello schema si può iniziare un filo da uno splice o da qualsiasi connettore senza cavità. Passa sopra l'elemento e trascina da uno dei punti laterali fino a una cavità.
- **Colore dei fili nello schema.** Il clic destro su un filo apre lo stesso selettore di colori standard del foglio. Il colore viene scritto nelle tabelle cavità a entrambi i capi.
- **Unità della sezione**, **mm²** o **AWG**, selezionabile dalla barra. Cambiare unità converte le sezioni del disegno alla misura standard più vicina e indica l'unità nell'intestazione della colonna Sezione delle tabelle cavità e della distinta fili. L'operazione si annulla in un solo passo. Il testo che non rappresenta una sezione resta com'è e l'unità si salva con il disegno. Modificando una cella Sezione si apre un elenco di misure standard con l'equivalente nell'altra scala. _Altra sezione…_ permette di inserirne una diversa. La misura scelta o riportata all'altro capo viene scritta come previsto dalla tabella, senza unità sotto un'intestazione che la indica e in forma _1.5 mm²_ o _16 AWG_ sotto _Sezione_. La distinta e il suo CSV seguono la propria intestazione, indipendentemente da quelle delle tabelle cavità. Una sezione nell'altra unità mantiene la sua unità. Se a un capo manca la sezione, il colore o la funzione, la distinta prende il valore dall'altro. La virgola decimale, come in _1,5_, diventa un punto nella distinta, nelle sezioni predefinite inserite in nuovi fili, nelle sezioni riportate all'altro capo, nell'avviso di sezione discorde e nella domanda che compare al rilascio del filo. Avviso e domanda riportano le due sezioni con l'unità. La verifica ignora i trattini e le differenze limitate al separatore decimale, e considera anche i fili con un riferimento in una sola direzione. La cella originale conserva il testo digitato. Le scale sono diverse, quindi passare all'AWG e tornare indietro può portare a una misura vicina. Se una misura cambierebbe, una finestra elenca di quanto il filo diventerebbe più sottile o più spesso e quante occorrenze sarebbero interessate. La conversione riguarda tabelle cavità e distinta. Una tabella con unità nell'intestazione viene letta in quell'unità. Se sotto la semplice intestazione _Sezione_ ci sono valori che rappresentano già calibri AWG, come 18 o 22, si può scegliere di indicare solo l'unità. Le tabelle che dichiarano l'altra unità vengono comunque convertite e figurano nella finestra. Selezionare l'unità già in uso lascia il disegno com'è.
- **Separazione degli oggetti sovrapposti.** Una tabella o un connettore rilasciati sul foglio, o un riquadro rilasciato sullo schema, si spostano sulla posizione libera più vicina della griglia se finiscono sopra un altro oggetto. Lo spostamento fa parte dello stesso passo di annullamento. Anche le tabelle aggiunte da _Inserisci_ o dal menù contestuale cercano una posizione libera. Il comando _Separa gli oggetti sovrapposti_, nella palette e nel menù dello sfondo del foglio, sistema le sovrapposizioni già presenti. Le tabelle cedono il posto ai connettori e sullo schema si spostano solo i riquadri collocati a mano. Il comando agisce sulle viste visibili. Se la prima posizione libera dista più di 240 unità, l'oggetto rilasciato resta dov'è e compare un messaggio. Una tabella appena aggiunta evita anche i rami. Una tabella alta, come la distinta fili, viene collocata nella posizione libera più vicina anche se lontana, con un messaggio e lo spostamento della vista.
- **Salvataggio automatico su file.** Nei browser che mantengono un collegamento con il file, come Chrome ed Edge, Apri e Salva collegano il disegno al file sul disco. Ogni modifica viene scritta poco dopo. La barra mostra il nome del file oppure _Nessun file_ se si usa solo il salvataggio del browser. _Nuovo_ ed _Esempio_ scollegano il file prima di cambiare disegno. Nei browser privi dell'API Salva continua a scaricare un file e la barra omette il nome e Ricarica. Se la scrittura fallisce compare un messaggio nella lingua dell'app. Le scritture vengono eseguite una per volta e nell'ordine previsto. I controlli del file aspettano il proprio turno e distinguono cambiamenti esterni anche subito dopo una scrittura.
- **Ricarica**, accanto a Salva, rilegge il file dal disco in un solo passo annullabile e conserva la vista. Il controllo avviene ogni due secondi e quando la finestra torna attiva. Se rileva una modifica esterna, Ricarica diventa color ambra e il salvataggio automatico si mette in pausa. Salva chiede se sovrascrivere il file cambiato all'esterno. Annullando una ricarica, la copia precedente torna nell'editor e il salvataggio automatico resta sospeso anche dopo un'ulteriore modifica. Ricarica o Apri riprendono subito il salvataggio.
- **Salva con nome…** (`Ctrl+Shift+S`).
- **Tabelle degli alloggiamenti e dei terminali**, disponibili in _Inserisci_ e incluse nei nuovi disegni. L'alloggiamento è il corpo del connettore, con numero di cavità, codice parte, produttore, serie, spina o presa e descrizione. Il terminale è il contatto crimpato sul filo. Quantità e _Dove si usa_ sono calcolati dalle tabelle cavità dopo ogni modifica e si aggiornano automaticamente. I nuovi disegni includono alloggiamenti multipolari e DIN e terminali ad anello, faston, pin, socket e capo libero.
- Una tabella cavità può selezionare **un alloggiamento** e ogni riga **un terminale** dai rispettivi elenchi. La nuova colonna si chiama _Terminazione_. Nelle tabelle precedenti si aggiunge con _Aggiungi colonna terminazione_. Per una voce assente, _+ Nuovo_ la crea e la seleziona sul posto. Il simbolo del connettore viene dall'alloggiamento o, in sua assenza, dal primo terminale indicato.
- La scelta di un alloggiamento adatta la tabella al _N. di cavità_. Una cella vuota disattiva il controllo. Una tabella corta si allunga proseguendo la numerazione delle righe, mentre da una lunga vengono tolte solo le righe vuote in coda.
- La verifica segnala una tabella con più righe delle cavità dell'alloggiamento come errore, con meno righe come avviso. Segnala anche l'uso di pin e socket nello stesso alloggiamento.
- Quando un connettore diventa uno splice, la tabella cavità rimasta sul foglio ha il titolo in rosso con un simbolo di avviso, anche nello schema. La verifica la segnala come errore perché i suoi fili non hanno più un connettore. La tabella conserva il nome del connettore nel campo `spliced`. Una tabella che non è mai stata associata a un connettore continua a dare un avviso. Il contrassegno scompare quando alla tabella torna a corrispondere un connettore.
- Le versioni precedenti aprono i file con le nuove tabelle come normali tabelle. Al salvataggio mantengono il testo delle celle e perdono il tipo di tabella e i campi `housing`, `symbols` e `spliced`. La versione del formato resta la stessa.
- Prima di eliminare un alloggiamento o terminale in uso, il programma indica quanti e quali connettori o cavità perderanno il riferimento.
- Un simbolo può dichiarare `role: "housing"` o `role: "termination"` per comparire nella tabella corrispondente. Il simbolo DIN rotondo del plugin incluso è un alloggiamento.
- **Tipo filo** (GPT, GXL, HDT, SXL, TWP, TXL) si seleziona dall'elenco sotto la cella, che offre anche _Altro tipo…_ e _Cancella tipo_. Il tipo viene sincronizzato all'altro capo come il colore e la sezione. _Inserisci → Colonna Tipo filo in ogni tabella delle cavità_ aggiunge il campo ai disegni precedenti. Una tabella coperta da una più larga viene spostata a destra quanto basta. In caso di sovrapposizione con un connettore, la ricerca si ferma a 100 unità. Oltre quella distanza, la tabella resta dov'è e il messaggio la indica perché la posizione libera potrebbe trovarsi sul fascio. Vengono riconosciute le intestazioni _Tipo filo_ e _Wire type_. Il semplice _Type_ rimane disponibile per gli usi dei fogli precedenti. La verifica avvisa quando i capi riportano tipi diversi.
- **Valori predefiniti** nella barra per sezione, tipo e colore. Si applicano quando si crea un filo nello schema o si scrive una destinazione in una cella vuota. I fili esistenti o spostati conservano le celle, anche se vuote. Un nuovo splice tra due cavità crea due fili con i predefiniti, salvo l'eventuale filo spostato. Vengono compilate solo le proprietà che mancano a entrambi i capi. I valori si salvano con il disegno e la sezione segue i cambi di unità con una voce separata nella finestra degli arrotondamenti. Sotto un'intestazione con unità si scrive il solo numero. Sotto _Sezione_ si scrive _1.5 mm²_ o _16 AWG_. La verifica e la domanda al rilascio del filo leggono le sezioni nelle unità delle rispettive colonne, così _1.5_ e _1.5 mm²_ rappresentano la stessa misura in una colonna mm².

### Modificato

- Il clic destro alla fine di un ramo propone una **giunzione semplice** senza nome, uno **splice** con nome e senza tabella cavità, o un **connettore**. Il connettore prende il nome da una tabella cavità libera o appena creata. Il disegno del connettore segue alloggiamento e terminali. La scelta manuale del simbolo resta disponibile in _Disegnato come_ quando mancano le tabelle di alloggiamenti e terminali, o quando la tabella cavità non indica né alloggiamento né terminale. Si possono ancora disegnare capi ad anello o faston.
- Il plugin di esempio del connettore rotondo usa la selezione del simbolo comune ai connettori.
- Dividere un ramo con _Dividi ramo qui_ o per creare la giunzione di uno splice lascia entrambi i tratti senza lunghezza. La posizione sul foglio serve al disegno e può differire dalla posizione sul fascio reale. Il messaggio riporta la lunghezza originale per consentire di misurare e compilare i due tratti.

## [1.2.0]

### Aggiunto

- **Vista schema** dello stesso cablaggio. Ogni connettore è un riquadro con le sue cavità e il titolo completo della sua tabella sul foglio. Ogni filo della distinta diventa una linea del colore effettivo fra due cavità. La vista è ricavata dalle tabelle cavità e si aggiorna con loro.
- Il selettore nella barra e il tasto `V` alternano foglio, schema e viste affiancate. La selezione è condivisa: un connettore evidenzia il suo riquadro e i fili, un ramo i fili che lo attraversano, e un filo nello schema tutti i rami del suo percorso sul foglio.
- Lo schema dispone i connettori in colonne in base alla distanza, attraverso i collegamenti, da quello più connesso. Ordina ogni colonna per limitare gli incroci e allineare gli arrivi. I fili seguono percorsi squadrati, passano nelle corsie libere tra i riquadri e non si sovrappongono. Due masse sullo stesso capocorda ad anello si vedono come due linee distinte. Trascinando un riquadro si sposta solo quello. Il calcolo della disposizione tiene conto della sua posizione automatica e lascia fermi gli altri. Lo spostamento si salva con il disegno, si annulla e viene ripristinato all'apertura. _Rimetti a posto i riquadri dello schema_ ripristina la disposizione automatica.
- Splice e capicorda ad anello hanno nello schema una barra centrale che unisce i fili da un lato all'altro. Nove masse sullo stesso splice si vedono come un unico punto elettrico. I fili si aprono a ventaglio sui due lati, ciascuno centrato da sé. In uno splice con otto ingressi e un'uscita, gli otto fili arrivano al centro di una faccia e l'uscita parte dal centro dell'altra. L'altezza del riquadro si adatta ai fili.
- Una coppia di connettori accoppiati usa la stessa doppia freccia del foglio. Le metà sono affiancate e allineate, così si vedono sia l'accoppiamento sia il cambio di colore.
- I fili nello schema curvano con un raggio ampio. All'uscita dal connettore c'è spazio per formare la curva.

### Modificato

- **Nuovo disegno di esempio** in inglese. Al posto del kit del gancio di traino c'è il cablaggio motore di un'auto a benzina a quattro cilindri. Comprende batteria, fusibile principale e massa sulla carrozzeria, scatola fusibili e relè, alternatore, centralina con due connettori, quattro iniettori, quattro bobine sulle candele, sensori di albero motore, albero a camme, collettore, liquido di raffreddamento, ossigeno e detonazione, tre splice, due coppie accoppiate e il percorso fino a quadro strumenti e presa diagnostica. Le coppie sono il passaparete e una coppia volante per il sottocablaggio sensori. Ci sono 24 pin-out e oltre 70 fili. Ogni tabella è accanto al suo connettore e la verifica passa senza segnalazioni. Ogni filo è dichiarato una volta e da quella dichiarazione si ricavano i due capi. Il foglio e lo schema sono disposti a mano.
- Restringere la finestra o passare da una vista a due mantiene il contenuto al centro della vista. Una vista rimasta nella posizione dell'ultimo adattamento automatico viene adattata di nuovo per mostrare tutto il disegno.

### Corretto

- Una cavità collegata a un capocorda ad anello o a uno splice conta come collegata nel confronto tra le due metà di una coppia accoppiata. Prima, l'assenza del numero di cavità all'altro capo faceva segnalare questi collegamenti di massa come mancanti.

## [1.1.6]

### Aggiunto

- Copia e incolla. `Ctrl+C` copia la selezione, `Ctrl+V` posiziona l'angolo della copia sul puntatore. Il menù contestuale incolla nel punto del clic. I riferimenti interni seguono gli elementi copiati: i connettori rimangono accoppiati, i rami conservano le estremità e le tabelle cavità restano associate al connettore copiato con loro. I riferimenti a elementi rimasti nell'originale vengono rimossi. Ai connettori copiati viene assegnato un nome libero. Il cartiglio resta unico sul foglio.
- Le etichette inline accettano qualsiasi colore oltre ai sei predefiniti. Il menù indica il colore attuale.

### Modificato

- Un fascio di fili a bande si disegna in circa un quarantesimo del tempo. Le bande sono calcolate dalla geometria, raggruppate per colore e disegnate solo nella finestra e se sono visibili alla risoluzione corrente. Un tronco da 70 fili a bande è passato da 14,7 s a 40 ms per frame.

## [1.1.5]

### Aggiunto

- I fili di più colori usano il primo come fondo e i successivi come bande inclinate ripetute lungo il filo. La resa distingue anche i fili di tre o quattro colori da quelli di due.

## [1.1.4]

### Corretto

- Ogni metà di un circuito che passa per un giunto è disegnata nel colore dichiarato al proprio capo. La distinta mantiene un colore per filo, mentre il giunto separa il circuito in due fili sui quali il colore può cambiare.

## [1.1.3]

### Aggiunto

- L'orientamento di un connettore si può impostare a mano scegliendo una delle quattro direzioni. Simbolo, nome e cavo seguono la scelta.

### Modificato

- L'angolo automatico si forma a metà fra le due estremità che unisce.
- Un ramo selezionato viene evidenziato con un solo tratto.
- Il nome di un connettore accoppiato si alza per lasciare libero il giunto, che resta sullo stesso asse.

## [1.1.2]

### Aggiunto

- Un circuito può attraversare un giunto. I due connettori accoppiati portano avanti il collegamento. Le tabelle descrivono due fili, con colori e sezioni anche diversi. La verifica ammette la differenza e ogni filo ha la sua lunghezza di taglio.
- La freccia del giunto parte lungo l'asse del primo connettore e curva verso il secondo, seguendo l'accoppiamento.

## [1.1.1]

### Aggiunto

- Quando è pronta una versione più recente, un messaggio offre il pulsante Ricarica anche con altre schede aperte.

### Corretto

- La build scrive la versione del service worker e fallisce se manca la riga da aggiornare. Un nome di cache rimasto alla versione precedente impediva a chi aveva già aperto il programma di accedere alla 1.1.0.

## [1.1.0]

### Aggiunto

- I fili nel fascio si vedono quando si seleziona un elemento. I percorsi vengono ricavati dalle tabelle cavità. Ogni filo ha una corsia, ordinata per destinazione per evitare incroci nella diramazione.
- Le lunghezze di taglio sono sommate lungo il percorso. Se nessuna sequenza di rami unisce i due capi, il filo viene segnalato come non realizzabile.
- I rami possono avere punti di piega dove gira il fascio. È possibile squadrare tutto il disegno formando gli angoli automaticamente.
- Due connettori possono essere accoppiati in un giunto. I nodi selezionati con `Ctrl` possono essere uniti in uno.
- I plugin possono registrare intere lingue per l'applicazione, oltre alle proprie stringhe.

### Corretto

- Il percorso riconosce le forme di destinazione usate nei disegni oltre a `C3.7`.
- Il pannello Plugin spiega perché un URL `raw` di GitHub viene rifiutato.

## [1.0.0]

Prima versione.

### Aggiunto

- Disegno formboard con fascio a doppia linea, calze di giunzione, simboli di terminale (spina, anello, faston, pin, splice) ed etichette inline per fusibili, corrugato, guaina e nastro.
- Tabelle cavità modificabili sul foglio e legate al connettore.
- Collegamento reciproco automatico. Compilare la destinazione riempie la cavità all'altro capo, con colore e sezione.
- Verifica di coerenza per incroci non corrispondenti, cavità mancanti, riferimenti a senso unico e proprietà discordanti. Un clic sulla voce centra l'elemento interessato.
- Regola dei due capi. Lo stesso colore in almeno tre connettori viene segnalato, con il nero puro escluso perché usato per la massa.
- Distinta fili generata dalle tabelle con coppie speculari contate una volta, esportabile come CSV, SVG, PNG o stampa.
- Interfaccia in italiano e inglese, con cambio lingua senza ricaricare.
- Palette comandi (`Ctrl+K`) con azioni e scorciatoie.
- Plugin per comandi, regole di verifica, esportatori, simboli dei connettori e nomi dei colori, installabili senza ricompilare. Vedi la [guida ai plugin](docs/PLUGINS.it.md).
- Temi chiaro e scuro con foglio chiaro in entrambi, come per la stampa.
- Supporto touch, schermi ad alta densità e menù a scomparsa su tablet e telefoni.
- Avviso di spazio esaurito per il salvataggio automatico e avviso se lo stesso disegno è aperto in due schede.
- Build a file unico (`npm run build:standalone`), un HTML apribile con un doppio clic senza server.
