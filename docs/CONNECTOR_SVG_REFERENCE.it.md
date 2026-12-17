# Riferimenti per disegnare i connettori in SVG

[English](CONNECTOR_SVG_REFERENCE.md) · [Русский](CONNECTOR_SVG_REFERENCE.ru.md)

L’elenco riguarda i corpi della [distinta iniziale dei componenti](HARNESS_COMPONENT_NOMENCLATURE.it.md). I primi due codici sono già nel [catalogo dell’editor](../src/core/connector-types.json). L’ordine delle cavità nell’editor è indicato separatamente dai dati sui corpi fisici.

## TE Connectivity / AMP 282191-1

- **Corpo da disegnare.** Corpo femmina nero Junior Power Timer con tre posizioni in una fila e passo di 5 mm. Nella vista dall’alto evidenziare il fermo dei terminali e i dettagli distintivi del corpo riportati nel disegno. [Scheda TE con foto, DXF 2D e STEP 3D](https://www.te.com/en/product-282191-1.html) · [Disegno TE 282191, due fogli](https://www.corsa-technic.com/item_dwg/C-282191_P4.pdf)
- **Sigle nell’editor.** Nello schema attuale le due viste riportano `1, 2, 3` da sinistra a destra. Per la nuova vista lato cavi, verificare la faccia posteriore e l’orientamento della chiave. Sulla vista dall’alto si possono mettere i numeri fuori dal contorno, allineati alle posizioni proiettate dei contatti.
- **СЦНК.434438.045.** La distinta di acquisto associa questo corpo ad AMP 282191. Per un SVG dedicato, controllare sul corpo Atlant l’orientamento della linguetta e i numeri stampati. [Pagina del catalogo Atlant per СЦНК.434438.045](https://static.chipdip.ru/lib/529/DOC059529862.pdf#page=7)

## Delphi / Aptiv 15300027

- **Corpo da disegnare.** Corpo femmina sigillato Metri-Pack 280 a due posizioni. Le dimensioni a catalogo sono 29,9 × 25,0 × 25,2 mm in ordine lunghezza × altezza × larghezza. Il modello STEP permette di isolare la linguetta e la chiave nella vista dall’alto. [Scheda Aptiv con 15300027_ENV_CONN.stp](https://cs.aptivco.cn/web/product/detail?productnumber=15300027) · [Voce 15300027 del catalogo Delphi](https://www.tti.com/content/dam/tti-commons/supplier/aptiv/doc/aptiv-metri-pack-connection-system-catalog.pdf#page=89)
- **Sigle.** Nella vista lato cavi con la linguetta in basso, l’ordine da sinistra a destra è `B, A`. Nella vista dall’alto attuale dell’editor è `A, B`. Per la nuova vista dall’alto, individuare il lato d’ingresso dei cavi e orientare le sigle di conseguenza. [Disegno Delphi 12129929](https://www.corsa-technic.com/item_dwg/12129929_04.pdf)

## Delphi / Aptiv 12162279

- **Corpo da disegnare.** Corpo femmina grigio sigillato Metri-Pack 150.2 a tre posizioni. Le dimensioni a catalogo sono 27,1 × 17,4 × 19,5 mm in ordine lunghezza × altezza × larghezza. Nella sezione documenti di Aptiv sono elencati il disegno `12162279.tiff` e il modello `12162279-ENV10_01-CONN.stp`. [Scheda Aptiv](https://cs.aptivco.cn/web/product/detail?productnumber=12162279) · [Disegno di catalogo Delphi, posizione C](https://device.report/m/20eb45b7e70fe1b86466a272823e352a7fefb4672c2e9b0f31e119ce005f2347.pdf#page=22) · [Foto del corpo](https://www.delphiconnectors.com.au/delphi-12162279-3-way-gray-metri-pack-150-2-sealed-female-connector.html)
- **Sigle.** Il disegno del sensore indica `A, B, C` sul connettore accoppiato. Verificare l’ordine sulla faccia posteriore del corpo con il disegno 2D, il modello STEP o una foto delle marcature. [Disegno del sensore accoppiato GS1012](https://www.mouser.com/catalog/specsheets/gs1012.pdf)
- **СЦНК.434438.118.** Atlant elenca Packard 12162279 accanto a questo corpo a tre posizioni. Verificare separatamente il corpo e le marcature per il relativo SVG. [Pagina del catalogo Atlant per СЦНК.434438.118](https://static.chipdip.ru/lib/529/DOC059529862.pdf#page=7)

## Coppia DC SM 2,54 mm a quattro posizioni

- **Corpi da disegnare.** Due viste ciascuno per il corpo maschio e quello femmina. Il fornitore indica la coppia come DC SM 2,54 mm. La documentazione JST della serie SM con passo 2,50 mm offre come riferimento i modelli `SMR-04V-B` e `SMP-04V-BC`, con disegni e file STEP. [Catalogo del fornitore](https://klemma505.ru/category/connectors/razyomy-4-h-kontaktnye/?orderby=popularity) · [File CAD JST](https://www.jst-mfg.com/product/index.php?lang=2&series=238) · [Viste quotate JST, pagina 3](https://www.jst-mfg.com/product/pdf/eng/eSM.pdf#page=3)
- **Verifiche sui pezzi.** Controllare il passo, l’orientamento della linguetta e della chiave, e le marcature della prima posizione su entrambe le metà. Fotografare ciascuna metà dal lato cavi e dall’alto, mantenendo lo stesso orientamento.

## File per l’editor

Preparare due file vettoriali per codice, con i suffissi `-wire.svg` e `-latch.svg`. La vista lato cavi mostra gli ingressi dei cavi e le sigle delle cavità. La vista dall’alto mostra il corpo dal lato della linguetta o della chiave. Mantenere un orientamento coerente tra le due viste e indicare sulla vista dall’alto il lato d’ingresso dei cavi. Lasciare contorni e sigle come elementi vettoriali separati.

L’editor salva ogni proiezione come insieme di polilinee e centri dei contatti in un quadrato con coordinate da 0 a 100. Gli SVG possono servire come disegni di partenza per quel formato. [Definizioni delle proiezioni nel progetto](../src/core/connector-types.json)
