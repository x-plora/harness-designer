# Initial harness component nomenclature

[Italiano](HARNESS_COMPONENT_NOMENCLATURE.it.md) · [Русский](HARNESS_COMPONENT_NOMENCLATURE.ru.md)

This list records the 35 positions selected for the initial harness catalogue. Pack sizes come from the supplied list. A dash means that the list gives no pack size.

## Connector housings

| Part number or reference                    | Description                                                                                                                   | Pack                 |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------- |
| AMP `282191-1` / `СЦНК.434438.045`          | Three-position housing for socket contacts, Junior Power Timer. Speed sensor connector in the supplied list.                  | —                    |
| Delphi/Aptiv `12162279` / `СЦНК.434438.118` | Three-position sealed housing for socket contacts, Metri-Pack 150.2. Camshaft position sensor connector in the supplied list. | —                    |
| Delphi/Aptiv `15300027`                     | Two-position sealed housing for socket contacts, Metri-Pack 280. The supplied list specifies 2.5 mm² wire.                    | —                    |
| `DC SM 2.54`                                | Four-position mating pair from the supplier’s range of 2–12 positions.                                                        | 1 pair with contacts |

For P0.5, show each housing from the wire-entry side and from above on the latch or key side. Use the same contact markings in the views and the contact table. The Delphi `15300027` drawing shows `B`, then `A` from left to right with the latch down in the wire-side view. For `12162279`, the mating part identifies `A`, `B` and `C`. Confirm their order on the wire side of the actual housing.

Check the key orientation and contact numbering of each СЦНК housing on the actual part. JST SM has a 2.50 mm pitch. Confirm the geometry and cavity markings of the supplied `DC SM 2.54` pair separately.

[TE drawing 282191](https://www.corsa-technic.com/item_dwg/C-282191_P4.pdf#page=1) · [Atlant catalogue](https://cdn.promelec.ru/upload/items/2023/07/27/%D0%9A%D0%B0%D1%82%D0%B0%D0%BB%D0%BE%D0%B3_%D0%90%D1%82%D0%BB%D0%B0%D0%BD%D1%82_%D0%BC%D0%B0%D0%BB%D1%8B%D0%B9_2020_.pdf#page=7) · [Delphi 12162279 catalogue entry](https://www.verical.com/datasheet/aptiv-hand-tools-%26-accessories-12070947-14010315.pdf#page=77) · [GS1012 mating part drawing](https://www.mouser.com/catalog/specsheets/gs1012.pdf#page=1) · [Delphi drawing 12129929](https://www.corsa-technic.com/item_dwg/12129929_04.pdf) · [JST SM drawings](https://www.jst-mfg.com/product/pdf/eng/eSM.pdf#page=3) · [Supplier’s DC SM listing](https://klemma505.ru/category/connectors/razyomy-4-h-kontaktnye/?orderby=popularity)

## Connector terminal compatibility

The library restricts terminal selection for the housings listed below. Wire cross-sections are in mm². For SICMA 33504115, the contacts have tin plating and use clean-body terminals with a mat seal.

| Housing                                  | Contact positions                        | Terminal part numbers and wire cross-sections                                                                                                           |
| ---------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bosch 3334485008, with and without diode | All                                      | 1/02505-02 (1.25–2.5), 6.3 mm socket terminal with locking tab                                                                                          |
| TE 282191-1                              | All                                      | 929939-1, 929939-3 (0.5–1.0)<br>929937-1, 929937-3 (1.0–2.5)                                                                                            |
| Delphi 15300027                          | A, B                                     | 12084201, 12176390 (0.35–0.5)<br>12077411 (0.5–1)<br>12176389 (0.8–1)<br>12077412, 33231919 (1–2)<br>12129493, 12176388 (2–3)<br>12077413, 12176387 (3) |
| Delphi 12162279                          | A, B, C                                  | 12124076 (0.35–0.5)<br>12124075, 12161184 (0.8–1)                                                                                                       |
| SICMA 33504115                           | Rows A, B, C, positions 2–7 (1.5 mm)     | 10863984 (0.35–0.70)<br>10865152 (0.75–1.30)<br>10863985 (1.35–2.0)                                                                                     |
| SICMA 33504115                           | Rows A, B, C, positions 1 and 8 (2.8 mm) | 10781041 (0.35–0.70)<br>15522621 (0.75–1.30)<br>10726549 (1.35–2.5)                                                                                     |

**Sources for TE 282191-1** — [housing drawing](https://www.corsa-technic.com/item_dwg/C-282191_P4.pdf) · [929939-1](https://www.te.com/en/product-929939-1.html) · [929939-3](https://www.te.com/en/product-929939-3.html) · [929937-1](https://www.te.com/en/product-929937-1.html) · [929937-3](https://www.te.com/en/product-929937-3.html).

**Sources for Delphi** — [Aptiv drawing 12089195, rev. 10 (15300027)](https://productdata.aptiv.com/api/assetstorage/2949_76a87363-de22-4076-ba8b-55557d6f712c#page=1) · [Aptiv catalogue (12162279)](https://www.spbnek.ru/netcat_files/1814/1826/Aptiv_Obschiy_katalog.pdf#page=12) · [Metri-Pack 150 catalogue, housing](https://www.rbracing-rsr.com/downloads/wiring_pdfs/metri_pack_series_150.pdf#page=22) · [Metri-Pack 150 terminals](https://www.rbracing-rsr.com/downloads/wiring_pdfs/metri_pack_series_150.pdf#page=12) · [Terminal 12161184 drawing](https://productdata.aptiv.com/api/assetstorage/2949_016e64c9-05dd-427c-9b98-dd922a04cfe2#page=1).

**Sources for SICMA** — Aptiv catalogue, [1.5 mm terminals](https://downloads.aptiv.com/libraries/docs/default-source/ecat-large-files/low-voltage-catalog.pdf#page=77), [2.8 mm terminals](https://downloads.aptiv.com/libraries/docs/default-source/ecat-large-files/low-voltage-catalog.pdf#page=78), [housing configuration](https://downloads.aptiv.com/libraries/docs/default-source/ecat-large-files/low-voltage-catalog.pdf#page=79), [seal type](https://downloads.aptiv.com/libraries/docs/default-source/ecat-large-files/low-voltage-catalog.pdf#page=87) · [SICMA brochure, terminal 10726549](https://productdata.aptiv.com/api/assetstorage/2949_3bd841f9-c349-43a3-8e39-538cb941f4da/Sicma%20Brochure#page=40) · [Aptiv SICMA part search](https://www.aptiv.com/en/solutions/connection-systems/item-search?keyword=SICMA&type=child) · [FCI drawing FSC309602, rev. 07](https://www.delphi-connect.com/download/24w-492973.pdf#page=1).

The following library entries allow free terminal selection because their compatible terminal part numbers are unconfirmed.

| Housing                              | Information still needed                                                   |
| ------------------------------------ | -------------------------------------------------------------------------- |
| DC SM 2.54, latch and panel versions | Exact manufacturer and model. The JST SM series has a pitch of 2.50 mm.    |
| DIN C, 8 mm                          | Exact model and termination method.                                        |
| SB202-L, with and without diode      | Exact version, termination method and ferrule dimensions where applicable. |
| ISO 1724, 7-pin plug                 | Exact model, termination method and ferrule dimensions where applicable.   |

[JST SM catalogue](https://www.jst-mfg.com/product/pdf/eng/eSM.pdf) · [SB202 series](https://www.xyelectron.com/din-connectors/sb201-202-din43650a-connector.html) · [ISO 1724 scope](https://www.erich-jaeger.com/en-US/products/standards/iso-1724-type-n/iso-1724-type-n-scope-and-application)

## Contacts, insulators and ferrules

| Part number or reference    | Description                                                          | Pack    |
| --------------------------- | -------------------------------------------------------------------- | ------- |
| G155 `DJ211-4A`             | Round pin contact, Ø4 mm.                                            | 10 pcs  |
| G156 `DJ221-4A`             | Round socket contact, Ø4 mm.                                         | 10 pcs  |
| G155                        | Insulator for the pin contact.                                       | —       |
| G156                        | Insulator for the socket contact.                                    | —       |
| `1/02497-06`                | 6.3 mm socket terminal without a locking tab, for 1.25–2.5 mm² wire. | 10 pcs  |
| `1/02505-02` / `4573738008` | 6.3 mm socket terminal with a retaining tang, for 1.25–2.5 mm² wire. | 10 pcs  |
| `1/20608` / `Ф57.732.091`   | Right-angle 6.3 mm socket terminal without a locking tab.            | 10 pcs  |
| `НШВИ 1,0-8`                | Insulated single-wire ferrule, 1.0 mm², 8 mm sleeve.                 | 100 pcs |
| `НШВИ 2,5-8`                | Insulated single-wire ferrule, 2.5 mm², 8 mm sleeve.                 | 100 pcs |

[G155 and matching insulator](https://klemma505.ru/product/shd-4-mm/) · [G156 and matching insulator](https://klemma505.ru/product/d-4-mm/) · [Kopir terminal nomenclature](https://detalikabin.ru/nomenklatura-postavschika-kopir) · [Ferrule dimension drawings](https://storage.yandexcloud.net/electrical-images/documents/shared/tech/c2627250b122772e.pdf#page=4) · [Plug and socket symbols, GOST 2.755-87](https://meganorm.ru/Data2/1/4294849/4294849486.htm)

## Ring terminals

| Part number or reference | Description                | Pack   |
| ------------------------ | -------------------------- | ------ |
| `45 7373 8539`           | Ø10 mm nominal, 2.5–4 mm²  | 10 pcs |
| `45 7373 8538`           | Ø8 mm nominal, 2.5–4 mm²   | 10 pcs |
| `45 7373 8529`           | Ø8 mm nominal, 0.5–1.5 mm² | 10 pcs |
| `45 7373 8528`           | Ø6 mm nominal, 0.5–1.5 mm² | 10 pcs |
| `45 7373 8537`           | Ø6 mm nominal, 2.5–4 mm²   | 10 pcs |
| `45 7373 8527`           | Ø5 mm nominal, 0.5–1.5 mm² | 10 pcs |
| `45 7373 8536`           | Ø5 mm nominal, 2.5–4 mm²   | 10 pcs |
| `45 7373 8526`           | Ø4 mm nominal, 0.5–1.5 mm² | 10 pcs |
| `45 7373 8535`           | Ø4 mm nominal, 2.5–4 mm²   | 10 pcs |

Use an eyelet and crimp barrel on the harness drawing. For dimensioned views, consult the actual hole diameter for the part number.

[Supplier entries Ø4–8](https://klemma505.ru/category/cleat/nakonechniki/page/2/) · [Supplier entry for 8539](https://www.1224.pro/catalog/klemmy_kontakty_soediniteli/klemmy_i_kontakty/koltsevye/d_10_klemma_koltsevaya_pod_provod_secheniem_2_5_4_mm_45_7373_8539_10_sht.html) · [Hole diameters in the KhTZ catalogue](https://xtz.ua/files/pdf/242kd.pdf#page=140)

## Boots, manifolds and split conduit

| Part number or reference              | Description                                                                                                                | Pack       |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ---------- |
| `РТИ-242-01(бол)` / `5903-3724242-01` | Protective boot.                                                                                                           | —          |
| `РТИ-102М`                            | Boot with a flexible tail for a three-position SuperSeal 1.5 housing. The supplied list references AMP 880811.             | —          |
| №40 / Schlemmer `9806105`             | T-manifold, 10 × 4.6 × 10 mm in the supplied list. Schlemmer lists NW 10–4.5–10.                                           | —          |
| №27 / Schlemmer `9806138`             | T-manifold, NW 10–10–10.                                                                                                   | —          |
| Schlemmer `9806131`                   | Form D T-manifold, NW 13–10–10.                                                                                            | —          |
| №50У / Schlemmer `9817050`            | Y-manifold, NW 4.5–4.5–4.5. The supplied list records the reference as `9817050 981`.                                      | —          |
| №1                                    | T-manifold, 13 × 7.5 × 13 mm. Schlemmer `9806092` matches the nominal size. Confirm the part number for the supplied item. | —          |
| №51У / Schlemmer `9817080`            | Y-manifold, NW 7.5–4.5–4.5.                                                                                                | —          |
| DKC `4P904`                           | Split conduit, Ø4.6 mm inside and Ø7.1 mm outside.                                                                         | 100 m reel |
| DKC `4P907`                           | Split conduit, Ø6.8 mm inside and Ø9.9 mm outside.                                                                         | 50 m reel  |
| DKC `4P910`                           | Split conduit, Ø9.8 mm inside and Ø12.7 mm outside.                                                                        | 50 m reel  |

On the harness drawing, show each boot around the part it protects, label the outlets of each T- or Y-manifold, and identify the conduit size along the protected branch.

The drawing check compares the catalogue nominal width (NW) of the conduit and manifold outlet. The DKC catalogue gives NW 4.5 for `4P904`, NW 7.5 for `4P907`, and NW 10 for `4P910`. [DKC catalogue, nominal widths](https://ptukr.com/files/katalog/DKC/2019/KNS-2019.pdf#page=91) · [Schlemmer outlet sizes](https://118.wpcdnnode.com/idetrading.com/wp-content/uploads/2023/03/verdeelstukken-voor-schlemmer-ribbelslang-idetrading.com_.pdf#page=4)

[Boot 5903-3724242-01](https://akompany.ru/soedenitel_na_avtotrubu/chehly-soediniteli-adaptery/chehol-zashchitnyy-dlya-elektroprovodki-btr-80-kamaz-5903-3724242-01-kvadro) · [Boot РТИ-102М](https://1224.pro/catalog/chekhly_i_uplotniteli/chekhly_rezinovye_zashchitnye_na_razemy/rti_102m_chekhol_na_3_kh_klemmnuyu_kolodku_serii_superseal_1_5_gofrirovannyy_khvostovik.html) · [Schlemmer T-manifold drawings](https://www.schlemmer.com/assets/downloads/schlemmer-catalog.pdf#page=18) · [Schlemmer Y-manifold drawings](https://118.wpcdnnode.com/idetrading.com/wp-content/uploads/2023/03/verdeelstukken-voor-schlemmer-ribbelslang-idetrading.com_.pdf#page=8) · [DKC conduit sizes](https://klemma505.ru/product/gofro-truba-dkc-razreznaya/)

## Blade fuses

| Part number or reference | Description                                                                      | Pack   |
| ------------------------ | -------------------------------------------------------------------------------- | ------ |
| UNIVAL / Norma, 7.5 A    | Automotive blade fuse, listed as AVOLTA or MTA. MTA boxed part number `0600420`. | 20 pcs |
| UNIVAL / Norma, 25 A     | Automotive blade fuse, listed as AVOLTA or MTA. MTA boxed part number `0600460`. | 20 pcs |

Show the fuse symbol and current rating on the schematic. Check the packaging to identify the exact AVOLTA or Norma part number. The supplier’s 20-piece packs and the MTA boxed catalogue entries are separate ordering references.

[Supplier pack sizes](https://klemma505.ru/product/predohranitel-evro/) · [MTA UNIVAL catalogue](https://www.mta.it/flex/TemplatesUSR/assets/pdf/1500000115000001Cat_AM.pdf#page=8) · [Fuse symbols, GOST 2.727-68](https://meganorm.ru/Data/431/43188.pdf#page=6)
