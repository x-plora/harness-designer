# Connector references for SVG drawings

[Italiano](CONNECTOR_SVG_REFERENCE.it.md) · [Русский](CONNECTOR_SVG_REFERENCE.ru.md)

This list covers the housings in the [starter component list](HARNESS_COMPONENT_NOMENCLATURE.md). The first two part numbers are already in the [editor catalogue](../src/core/connector-types.json). The order used in the editor is listed separately from evidence about the physical housings.

## TE Connectivity / AMP 282191-1

- **What to draw.** Black Junior Power Timer receptacle housing with three positions in one row on 5 mm centres. Show the terminal lock and the distinctive housing features from the drawing in the top view. [TE product page with photos, 2D DXF and 3D STEP](https://www.te.com/en/product-282191-1.html) · [TE drawing 282191, two sheets](https://www.corsa-technic.com/item_dwg/C-282191_P4.pdf)
- **Editor labels.** The current sketch reads `1, 2, 3` from left to right in both views. For the new wire-side view, check the rear face and the key orientation. On the top view, the numbers can sit outside the outline and align with the corresponding projected contact positions.
- **СЦНК.434438.045.** The procurement list associates this housing with AMP 282191. For a separate SVG, check the latch orientation and moulded numbers on the Atlant housing. [Atlant catalogue page for СЦНК.434438.045](https://static.chipdip.ru/lib/529/DOC059529862.pdf#page=7)

## Delphi / Aptiv 15300027

- **What to draw.** Sealed two-position Metri-Pack 280 receptacle housing. Catalogue dimensions are 29.9 × 25.0 × 25.2 mm in length × height × width order. Use the STEP model to isolate the latch and key in the top view. [Aptiv page with 15300027_ENV_CONN.stp](https://cs.aptivco.cn/web/product/detail?productnumber=15300027) · [Delphi catalogue entry for 15300027](https://www.tti.com/content/dam/tti-commons/supplier/aptiv/doc/aptiv-metri-pack-connection-system-catalog.pdf#page=89)
- **Labels.** The wire-side view with the latch at the bottom reads `B, A` from left to right. The current top sketch in the editor reads `A, B`. For the new top view, establish which edge shows the wire entry and orient the labels accordingly. [Delphi drawing 12129929](https://www.corsa-technic.com/item_dwg/12129929_04.pdf)

## Delphi / Aptiv 12162279

- **What to draw.** Grey sealed three-position Metri-Pack 150.2 receptacle housing. Catalogue dimensions are 27.1 × 17.4 × 19.5 mm in length × height × width order. The Aptiv documents tab lists the drawing `12162279.tiff` and model `12162279-ENV10_01-CONN.stp`. [Aptiv product page](https://cs.aptivco.cn/web/product/detail?productnumber=12162279) · [Delphi catalogue sketch, item C](https://device.report/m/20eb45b7e70fe1b86466a272823e352a7fefb4672c2e9b0f31e119ce005f2347.pdf#page=22) · [Housing photos](https://www.delphiconnectors.com.au/delphi-12162279-3-way-gray-metri-pack-150-2-sealed-female-connector.html)
- **Labels.** The sensor drawing identifies mating positions `A, B, C`. Check the order on the rear face of the actual housing against the 2D drawing, STEP model or a photo showing the markings. [GS1012 mating sensor drawing](https://www.mouser.com/catalog/specsheets/gs1012.pdf)
- **СЦНК.434438.118.** Atlant lists Packard 12162279 alongside this three-position housing. Check its housing features and markings separately for its SVG. [Atlant catalogue page for СЦНК.434438.118](https://static.chipdip.ru/lib/529/DOC059529862.pdf#page=7)

## DC SM 2.54 mm four-position pair

- **What to draw.** Two views each of the pin and socket housings. The supplier lists the pair as DC SM 2.54 mm. JST's documentation for its 2.50 mm pitch SM series provides comparable examples `SMR-04V-B` and `SMP-04V-BC`, with drawings and STEP files. [Supplier listing](https://klemma505.ru/category/connectors/razyomy-4-h-kontaktnye/?orderby=popularity) · [JST CAD downloads](https://www.jst-mfg.com/product/index.php?lang=2&series=238) · [JST dimensioned views, page 3](https://www.jst-mfg.com/product/pdf/eng/eSM.pdf#page=3)
- **Check on the actual parts.** Confirm the pitch, latch and key orientation, and any markings for the first contact on both halves. Take two photos of each half with a consistent orientation, from the wire side and from above.

## Files for the editor

Supply two vector files per part number, with suffixes `-wire.svg` and `-latch.svg`. The wire-side view shows the wire entries and cavity labels. The top view shows the housing from the latch or key side. Keep the two views consistently oriented and indicate the wire entry edge on the top view. Keep the outlines and labels as separate vector elements.

The editor currently stores each projection as polylines and contact centres in a 0–100 square. The SVG files can be used as source drawings for that format. [Projection definitions in the repository](../src/core/connector-types.json)
