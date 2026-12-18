# Connector references for SVG drawings

[Italiano](CONNECTOR_SVG_REFERENCE.it.md) · [Русский](CONNECTOR_SVG_REFERENCE.ru.md)

The [editor catalogue](../libs/x-components/connectors/) includes the housings below. The labels describe the supplied SVGs in their displayed orientation. For the other components, see the [starter component list](HARNESS_COMPONENT_NOMENCLATURE.md).

## TE Connectivity / AMP 282191-1

- **Housing.** Black Junior Power Timer receptacle housing with three positions in one row on 5 mm centres. [TE product page with photos, 2D DXF and 3D STEP](https://www.te.com/en/product-282191-1.html) · [TE drawing 282191, two sheets](https://www.corsa-technic.com/item_dwg/C-282191_P4.pdf)
- **SVG labels from left to right.** Rear `3, 2, 1`; top `1, 2, 3`.
- **СЦНК.434438.045.** The procurement list associates this housing with AMP 282191. For a separate SVG, check the latch orientation and moulded numbers on the Atlant housing. [Atlant catalogue page for СЦНК.434438.045](https://static.chipdip.ru/lib/529/DOC059529862.pdf#page=7)

## Delphi / Aptiv 15300027

- **Housing.** Sealed two-position Metri-Pack 280 receptacle housing. Catalogue dimensions are 29.9 × 25.0 × 25.2 mm in length × height × width order. [Aptiv page with 15300027_ENV_CONN.stp](https://cs.aptivco.cn/web/product/detail?productnumber=15300027) · [Delphi catalogue entry for 15300027](https://www.tti.com/content/dam/tti-commons/supplier/aptiv/doc/aptiv-metri-pack-connection-system-catalog.pdf#page=89)
- **SVG labels from left to right.** Rear with the latch up `A, B`; top with the wire entry at the top `B, A`. [Delphi drawing 12129929](https://www.corsa-technic.com/item_dwg/12129929_04.pdf)

## Delphi / Aptiv 12162279

- **Housing.** Grey sealed three-position Metri-Pack 150.2 receptacle housing. Catalogue dimensions are 27.1 × 17.4 × 19.5 mm in length × height × width order. The Aptiv documents tab lists the drawing `12162279.tiff` and model `12162279-ENV10_01-CONN.stp`. [Aptiv product page](https://cs.aptivco.cn/web/product/detail?productnumber=12162279) · [Delphi catalogue sketch, item C](https://device.report/m/20eb45b7e70fe1b86466a272823e352a7fefb4672c2e9b0f31e119ce005f2347.pdf#page=22) · [Housing photos](https://www.delphiconnectors.com.au/delphi-12162279-3-way-gray-metri-pack-150-2-sealed-female-connector.html)
- **SVG labels from left to right.** Rear with the latch up `A, B, C`; top `C, B, A`. The labels identify cavity positions. The geometry is schematic. [GS1012 mating sensor drawing](https://www.mouser.com/catalog/specsheets/gs1012.pdf)
- **СЦНК.434438.118.** Atlant lists Packard 12162279 alongside this three-position housing. Check its housing features and markings separately for its SVG. [Atlant catalogue page for СЦНК.434438.118](https://static.chipdip.ru/lib/529/DOC059529862.pdf#page=7)

## DC SM 2.54 mm four-position pair

- **Housing.** The supplier lists the pair as DC SM 2.54 mm. JST's documentation for its 2.50 mm pitch SM series provides comparable examples `SMR-04V-B` and `SMP-04V-BC`, with drawings and STEP files. [Supplier listing](https://klemma505.ru/category/connectors/razyomy-4-h-kontaktnye/?orderby=popularity) · [JST CAD downloads](https://www.jst-mfg.com/product/index.php?lang=2&series=238) · [JST dimensioned views, page 3](https://www.jst-mfg.com/product/pdf/eng/eSM.pdf#page=3)
- **Catalogue entries.** DC SM 4P with latch and DC SM 4P for panel mounting. The latch housing reads `1, 2, 3, 4` from left to right in the rear view and `4, 3, 2, 1` from above. The panel housing has the reverse order in each view.

## DIN 43650-C 8 mm and SB202-L

- **DIN 43650-C 8 mm and SB202-L.** Each has a terminal view and a socket view. The terminal view shows `1` on the left and `2` on the right, and the socket view reverses them. Both views show `PE`.
- **SB202-L with diode.** A separate catalogue entry with the same contact identifiers `1`, `2` and `PE`. Its SVGs show the diode and mark the polarity as `1+` and `2−`.

## Files for the editor

Use `_rear.svg` and `_top.svg` for the wire-entry and top views, or `_terminals.svg` and `_socket.svg` for the terminal and socket views. The SB202-L diode variant uses `_terminals_diode.svg` and `_socket_diode.svg`. Keep the outlines and labels as vector elements.

The editor embeds the SVG views from [connectors/](../libs/x-components/connectors/) in previews, drawings and graphical output. The drawing file stores simplified outlines and contact coordinates in a 0–100 square as part of the component descriptions. See the [component library format](COMPONENT_LIBRARY.md).
