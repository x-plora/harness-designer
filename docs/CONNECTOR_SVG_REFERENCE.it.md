# Riferimenti per disegnare i connettori in SVG

[English](CONNECTOR_SVG_REFERENCE.md) · [Русский](CONNECTOR_SVG_REFERENCE.ru.md)

Il [catalogo dell’editor](../libs/x-components/connectors/) include i corpi elencati qui. Le sigle riportate seguono l’orientamento degli SVG. Per gli altri componenti, consulta la [distinta iniziale](HARNESS_COMPONENT_NOMENCLATURE.it.md).

## TE Connectivity / AMP 282191-1

- **Corpo.** Corpo femmina nero Junior Power Timer con tre posizioni in una fila e passo di 5 mm. [Scheda TE con foto, DXF 2D e STEP 3D](https://www.te.com/en/product-282191-1.html) · [Disegno TE 282191, due fogli](https://www.corsa-technic.com/item_dwg/C-282191_P4.pdf)
- **Sigle degli SVG da sinistra a destra.** Vista posteriore `3, 2, 1`; vista dall’alto `1, 2, 3`.
- **СЦНК.434438.045.** La distinta di acquisto associa questo corpo ad AMP 282191. Per un SVG dedicato, controllare sul corpo Atlant l’orientamento della linguetta e i numeri stampati. [Pagina del catalogo Atlant per СЦНК.434438.045](https://static.chipdip.ru/lib/529/DOC059529862.pdf#page=7)

## Delphi / Aptiv 15300027

- **Corpo.** Corpo femmina sigillato Metri-Pack 280 a due posizioni. Le dimensioni a catalogo sono 29,9 × 25,0 × 25,2 mm in ordine lunghezza × altezza × larghezza. [Scheda Aptiv con 15300027_ENV_CONN.stp](https://cs.aptivco.cn/web/product/detail?productnumber=15300027) · [Voce 15300027 del catalogo Delphi](https://www.tti.com/content/dam/tti-commons/supplier/aptiv/doc/aptiv-metri-pack-connection-system-catalog.pdf#page=89)
- **Sigle degli SVG da sinistra a destra.** Vista posteriore con la linguetta in alto `A, B`; vista dall’alto con ingresso dei fili in alto `B, A`. [Disegno Delphi 12129929](https://www.corsa-technic.com/item_dwg/12129929_04.pdf)

## Delphi / Aptiv 12162279

- **Corpo.** Corpo femmina grigio sigillato Metri-Pack 150.2 a tre posizioni. Le dimensioni a catalogo sono 27,1 × 17,4 × 19,5 mm in ordine lunghezza × altezza × larghezza. Nella sezione documenti di Aptiv sono elencati il disegno `12162279.tiff` e il modello `12162279-ENV10_01-CONN.stp`. [Scheda Aptiv](https://cs.aptivco.cn/web/product/detail?productnumber=12162279) · [Disegno di catalogo Delphi, posizione C](https://device.report/m/20eb45b7e70fe1b86466a272823e352a7fefb4672c2e9b0f31e119ce005f2347.pdf#page=22) · [Foto del corpo](https://www.delphiconnectors.com.au/delphi-12162279-3-way-gray-metri-pack-150-2-sealed-female-connector.html)
- **Sigle degli SVG da sinistra a destra.** Vista posteriore con la linguetta in alto `A, B, C`; vista dall’alto `C, B, A`. Le lettere indicano la posizione delle cavità. La geometria è schematica. [Disegno del sensore accoppiato GS1012](https://www.mouser.com/catalog/specsheets/gs1012.pdf)
- **СЦНК.434438.118.** Atlant elenca Packard 12162279 accanto a questo corpo a tre posizioni. Verificare separatamente il corpo e le marcature per il relativo SVG. [Pagina del catalogo Atlant per СЦНК.434438.118](https://static.chipdip.ru/lib/529/DOC059529862.pdf#page=7)

## Coppia DC SM 2,54 mm a quattro posizioni

- **Corpo.** Il fornitore indica la coppia come DC SM 2,54 mm. La documentazione JST della serie SM con passo 2,50 mm offre come riferimento i modelli `SMR-04V-B` e `SMP-04V-BC`, con disegni e file STEP. [Catalogo del fornitore](https://klemma505.ru/category/connectors/razyomy-4-h-kontaktnye/?orderby=popularity) · [File CAD JST](https://www.jst-mfg.com/product/index.php?lang=2&series=238) · [Viste quotate JST, pagina 3](https://www.jst-mfg.com/product/pdf/eng/eSM.pdf#page=3)
- **Voci di catalogo.** DC SM 4P con linguetta e DC SM 4P da pannello. Il corpo con linguetta riporta `1, 2, 3, 4` da sinistra a destra nella vista posteriore e `4, 3, 2, 1` dall’alto. Il corpo da pannello presenta l’ordine inverso in entrambe le viste.

## DIN 43650-C 8 mm e SB202-L

- **DIN 43650-C 8 mm e SB202-L.** Entrambi hanno una vista dei morsetti e una delle prese. Nella vista dei morsetti, `1` è a sinistra e `2` a destra. Nella vista delle prese l’ordine è inverso. Entrambe mostrano `PE`.
- **SB202-L con diodo.** È una voce distinta del catalogo, con gli stessi identificatori `1`, `2` e `PE`. Gli SVG mostrano il diodo e indicano la polarità con `1+` e `2−`.

## File per l’editor

Usa `_rear.svg` e `_top.svg` per le viste dal lato fili e dall’alto, oppure `_terminals.svg` e `_socket.svg` per le viste dei morsetti e delle prese. La variante SB202-L con diodo usa `_terminals_diode.svg` e `_socket_diode.svg`. Mantieni contorni e sigle come elementi vettoriali.

L’editor incorpora le viste SVG di [connectors/](../libs/x-components/connectors/) nelle anteprime, nei disegni e negli elaborati grafici. Il file del disegno conserva contorni semplificati e coordinate dei contatti in un quadrato 0–100 come parte delle descrizioni dei componenti. Consulta il [formato della libreria dei componenti](COMPONENT_LIBRARY.it.md).
