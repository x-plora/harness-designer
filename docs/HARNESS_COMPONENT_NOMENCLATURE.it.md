# Nomenclatura iniziale dei componenti del cablaggio

[English](HARNESS_COMPONENT_NOMENCLATURE.md) · [Русский](HARNESS_COMPONENT_NOMENCLATURE.ru.md)

L’elenco registra le 35 voci scelte per il catalogo iniziale del cablaggio. Le confezioni sono quelle indicate nell’elenco fornito. Un trattino indica che la confezione non è specificata.

## Corpi dei connettori

| Codice o riferimento                        | Descrizione                                                                                                         | Confezione            |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | --------------------- |
| AMP `282191-1` / `СЦНК.434438.045`          | Corpo a tre posizioni per contatti femmina, Junior Power Timer. Nell’elenco è indicato per il sensore di velocità.  | —                     |
| Delphi/Aptiv `12162279` / `СЦНК.434438.118` | Corpo stagno a tre posizioni per contatti femmina, Metri-Pack 150.2. Nell’elenco è indicato per il sensore di fase. | —                     |
| Delphi/Aptiv `15300027`                     | Corpo stagno a due posizioni per contatti femmina, Metri-Pack 280. L’elenco indica un filo da 2,5 mm².              | —                     |
| `DC SM 2.54`                                | Coppia a quattro posizioni della serie da 2 a 12 posizioni del fornitore.                                           | 1 coppia con contatti |

Per P0.5, mostrare ogni corpo dal lato di ingresso dei fili e dall’alto, dal lato della linguetta o della chiave. Usare le stesse sigle dei contatti nelle viste e nella tabella. Il disegno Delphi `15300027` mostra `B` e poi `A` da sinistra a destra, con la linguetta in basso nella vista lato fili. Per `12162279`, la parte di accoppiamento identifica `A`, `B` e `C`. Verificarne l’ordine sul lato fili del corpo effettivo.

Verificare sul pezzo l’orientamento della chiave e la numerazione dei contatti di ciascun corpo СЦНК. Il passo della serie JST SM è 2,50 mm. Verificare a parte la geometria e le sigle delle cavità della coppia `DC SM 2.54` fornita.

[Disegno TE 282191](https://www.corsa-technic.com/item_dwg/C-282191_P4.pdf#page=1) · [Catalogo Atlant](https://cdn.promelec.ru/upload/items/2023/07/27/%D0%9A%D0%B0%D1%82%D0%B0%D0%BB%D0%BE%D0%B3_%D0%90%D1%82%D0%BB%D0%B0%D0%BD%D1%82_%D0%BC%D0%B0%D0%BB%D1%8B%D0%B9_2020_.pdf#page=7) · [Voce Delphi 12162279](https://www.verical.com/datasheet/aptiv-hand-tools-%26-accessories-12070947-14010315.pdf#page=77) · [Disegno della parte di accoppiamento GS1012](https://www.mouser.com/catalog/specsheets/gs1012.pdf#page=1) · [Disegno Delphi 12129929](https://www.corsa-technic.com/item_dwg/12129929_04.pdf) · [Disegni JST SM](https://www.jst-mfg.com/product/pdf/eng/eSM.pdf#page=3) · [Elenco DC SM del fornitore](https://klemma505.ru/category/connectors/razyomy-4-h-kontaktnye/?orderby=popularity)

## Compatibilità dei terminali con i connettori

La libreria limita la scelta dei terminali per i corpi connettore elencati di seguito. Le sezioni dei fili sono espresse in mm². Per SICMA 33504115 i terminali sono stagnati, del tipo clean body con guarnizione a matrice.

| Corpo connettore                    | Posizioni dei contatti                 | Codici articolo dei terminali e sezioni dei fili                                                                                                        |
| ----------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bosch 3334485008, con e senza diodo | Tutte                                  | 1/02505-02 (1,25–2,5), contatto femmina da 6,3 mm con linguetta di ritegno                                                                              |
| TE 282191-1                         | Tutte                                  | 929939-1, 929939-3 (0,5–1,0)<br>929937-1, 929937-3 (1,0–2,5)                                                                                            |
| Delphi 15300027                     | A, B                                   | 12084201, 12176390 (0,35–0,5)<br>12077411 (0,5–1)<br>12176389 (0,8–1)<br>12077412, 33231919 (1–2)<br>12129493, 12176388 (2–3)<br>12077413, 12176387 (3) |
| Delphi 12162279                     | A, B, C                                | 12124076 (0,35–0,5)<br>12124075, 12161184 (0,8–1)                                                                                                       |
| SICMA 33504115                      | File A, B, C, posizioni 2–7 (1,5 mm)   | 10863984 (0,35–0,70)<br>10865152 (0,75–1,30)<br>10863985 (1,35–2,0)                                                                                     |
| SICMA 33504115                      | File A, B, C, posizioni 1 e 8 (2,8 mm) | 10781041 (0,35–0,70)<br>15522621 (0,75–1,30)<br>10726549 (1,35–2,5)                                                                                     |

**Fonti per TE 282191-1** — [disegno del corpo](https://www.corsa-technic.com/item_dwg/C-282191_P4.pdf) · [929939-1](https://www.te.com/en/product-929939-1.html) · [929939-3](https://www.te.com/en/product-929939-3.html) · [929937-1](https://www.te.com/en/product-929937-1.html) · [929937-3](https://www.te.com/en/product-929937-3.html).

**Fonti per Delphi** — [disegno Aptiv 12089195, rev. 10 (15300027)](https://productdata.aptiv.com/api/assetstorage/2949_76a87363-de22-4076-ba8b-55557d6f712c#page=1) · [catalogo Aptiv (12162279)](https://www.spbnek.ru/netcat_files/1814/1826/Aptiv_Obschiy_katalog.pdf#page=12) · [catalogo Metri-Pack 150, corpo](https://www.rbracing-rsr.com/downloads/wiring_pdfs/metri_pack_series_150.pdf#page=22) · [terminali Metri-Pack 150](https://www.rbracing-rsr.com/downloads/wiring_pdfs/metri_pack_series_150.pdf#page=12) · [disegno del terminale 12161184](https://productdata.aptiv.com/api/assetstorage/2949_016e64c9-05dd-427c-9b98-dd922a04cfe2#page=1).

**Fonti per SICMA** — catalogo Aptiv, [terminali da 1,5 mm](https://downloads.aptiv.com/libraries/docs/default-source/ecat-large-files/low-voltage-catalog.pdf#page=77), [terminali da 2,8 mm](https://downloads.aptiv.com/libraries/docs/default-source/ecat-large-files/low-voltage-catalog.pdf#page=78), [configurazione del corpo](https://downloads.aptiv.com/libraries/docs/default-source/ecat-large-files/low-voltage-catalog.pdf#page=79), [tipo di guarnizione](https://downloads.aptiv.com/libraries/docs/default-source/ecat-large-files/low-voltage-catalog.pdf#page=87) · [brochure SICMA, terminale 10726549](https://productdata.aptiv.com/api/assetstorage/2949_3bd841f9-c349-43a3-8e39-538cb941f4da/Sicma%20Brochure#page=40) · [ricerca componenti SICMA Aptiv](https://www.aptiv.com/en/solutions/connection-systems/item-search?keyword=SICMA&type=child) · [disegno FCI FSC309602, rev. 07](https://www.delphi-connect.com/download/24w-492973.pdf#page=1).

Per i seguenti componenti della libreria la scelta dei terminali è libera, poiché i codici articolo compatibili non sono ancora confermati.

| Corpo connettore                                 | Informazioni da verificare                                                               |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------- |
| DC SM 2.54, versioni con linguetta e da pannello | Produttore e modello esatti. La serie JST SM ha un passo di 2,50 mm.                     |
| DIN C, 8 mm                                      | Modello esatto e tipo di collegamento ai fili.                                           |
| SB202-L, con e senza diodo                       | Versione esatta, tipo di collegamento ai fili e dimensioni dei puntalini, se pertinenti. |
| ISO 1724, spina a 7 poli                         | Modello esatto, tipo di collegamento ai fili e dimensioni dei puntalini, se pertinenti.  |

[Catalogo JST SM](https://www.jst-mfg.com/product/pdf/eng/eSM.pdf) · [Serie SB202](https://www.xyelectron.com/din-connectors/sb201-202-din43650a-connector.html) · [Campo di applicazione ISO 1724](https://www.erich-jaeger.com/en-US/products/standards/iso-1724-type-n/iso-1724-type-n-scope-and-application)

## Contatti, isolatori e puntalini

| Codice o riferimento        | Descrizione                                                                      | Confezione |
| --------------------------- | -------------------------------------------------------------------------------- | ---------- |
| G155 `DJ211-4A`             | Contatto maschio cilindrico, Ø4 mm.                                              | 10 pz      |
| G156 `DJ221-4A`             | Contatto femmina cilindrico, Ø4 mm.                                              | 10 pz      |
| G155                        | Isolatore per il contatto maschio.                                               | —          |
| G156                        | Isolatore per il contatto femmina.                                               | —          |
| `1/02497-06`                | Contatto femmina da 6,3 mm senza linguetta di ritegno, per fili da 1,25–2,5 mm². | 10 pz      |
| `1/02505-02` / `4573738008` | Contatto femmina da 6,3 mm con linguetta di ritegno, per fili da 1,25–2,5 mm².   | 10 pz      |
| `1/20608` / `Ф57.732.091`   | Contatto femmina angolato da 6,3 mm senza linguetta di ritegno.                  | 10 pz      |
| `НШВИ 1,0-8`                | Puntalino isolato singolo, 1,0 mm², tubetto da 8 mm.                             | 100 pz     |
| `НШВИ 2,5-8`                | Puntalino isolato singolo, 2,5 mm², tubetto da 8 mm.                             | 100 pz     |

[G155 e relativo isolatore](https://klemma505.ru/product/shd-4-mm/) · [G156 e relativo isolatore](https://klemma505.ru/product/d-4-mm/) · [Nomenclatura dei contatti Kopir](https://detalikabin.ru/nomenklatura-postavschika-kopir) · [Disegni quotati dei puntalini](https://storage.yandexcloud.net/electrical-images/documents/shared/tech/c2627250b122772e.pdf#page=4) · [Simboli di spina e presa, GOST 2.755-87](https://meganorm.ru/Data2/1/4294849/4294849486.htm)

## Capicorda ad anello

| Codice o riferimento | Descrizione                  | Confezione |
| -------------------- | ---------------------------- | ---------- |
| `45 7373 8539`       | Ø nominale 10 mm, 2,5–4 mm²  | 10 pz      |
| `45 7373 8538`       | Ø nominale 8 mm, 2,5–4 mm²   | 10 pz      |
| `45 7373 8529`       | Ø nominale 8 mm, 0,5–1,5 mm² | 10 pz      |
| `45 7373 8528`       | Ø nominale 6 mm, 0,5–1,5 mm² | 10 pz      |
| `45 7373 8537`       | Ø nominale 6 mm, 2,5–4 mm²   | 10 pz      |
| `45 7373 8527`       | Ø nominale 5 mm, 0,5–1,5 mm² | 10 pz      |
| `45 7373 8536`       | Ø nominale 5 mm, 2,5–4 mm²   | 10 pz      |
| `45 7373 8526`       | Ø nominale 4 mm, 0,5–1,5 mm² | 10 pz      |
| `45 7373 8535`       | Ø nominale 4 mm, 2,5–4 mm²   | 10 pz      |

Nel disegno del cablaggio usare un occhiello con il codolo di crimpatura. Per le viste quotate, verificare il diametro effettivo del foro per il codice articolo.

[Voci del fornitore Ø4–8](https://klemma505.ru/category/cleat/nakonechniki/page/2/) · [Voce del fornitore per 8539](https://www.1224.pro/catalog/klemmy_kontakty_soediniteli/klemmy_i_kontakty/koltsevye/d_10_klemma_koltsevaya_pod_provod_secheniem_2_5_4_mm_45_7373_8539_10_sht.html) · [Diametri dei fori nel catalogo KhTZ](https://xtz.ua/files/pdf/242kd.pdf#page=140)

## Cappucci, derivazioni e guaine corrugate fessurate

| Codice o riferimento                  | Descrizione                                                                                                                       | Confezione      |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| `РТИ-242-01(бол)` / `5903-3724242-01` | Cappuccio di protezione.                                                                                                          | —               |
| `РТИ-102М`                            | Cappuccio con codolo flessibile per un corpo SuperSeal 1.5 a tre posizioni. L’elenco riporta AMP 880811 come riferimento.         | —               |
| №40 / Schlemmer `9806105`             | Derivazione a T, 10 × 4,6 × 10 mm nell’elenco. Schlemmer indica NW 10–4,5–10.                                                     | —               |
| №27 / Schlemmer `9806138`             | Derivazione a T, NW 10–10–10.                                                                                                     | —               |
| Schlemmer `9806131`                   | Derivazione a T, forma D, NW 13–10–10.                                                                                            | —               |
| №50У / Schlemmer `9817050`            | Derivazione a Y, NW 4,5–4,5–4,5. Nell’elenco il riferimento è riportato come `9817050 981`.                                       | —               |
| №1                                    | Derivazione a T, 13 × 7,5 × 13 mm. Schlemmer `9806092` corrisponde alla misura nominale. Verificare il codice della voce fornita. | —               |
| №51У / Schlemmer `9817080`            | Derivazione a Y, NW 7,5–4,5–4,5.                                                                                                  | —               |
| DKC `4P904`                           | Guaina fessurata, Ø interno 4,6 mm e Ø esterno 7,1 mm.                                                                            | Bobina da 100 m |
| DKC `4P907`                           | Guaina fessurata, Ø interno 6,8 mm e Ø esterno 9,9 mm.                                                                            | Bobina da 50 m  |
| DKC `4P910`                           | Guaina fessurata, Ø interno 9,8 mm e Ø esterno 12,7 mm.                                                                           | Bobina da 50 m  |

Sul disegno del cablaggio, mostrare ogni cappuccio attorno al componente protetto, indicare le uscite delle derivazioni a T e a Y e riportare la misura della guaina lungo il ramo protetto.

Il controllo del disegno confronta la misura nominale di catalogo (NW) della guaina e dell’uscita del raccordo. Il catalogo DKC indica NW 4,5 per `4P904`, NW 7,5 per `4P907` e NW 10 per `4P910`. [Misure nominali nel catalogo DKC](https://ptukr.com/files/katalog/DKC/2019/KNS-2019.pdf#page=91) · [Uscite Schlemmer](https://118.wpcdnnode.com/idetrading.com/wp-content/uploads/2023/03/verdeelstukken-voor-schlemmer-ribbelslang-idetrading.com_.pdf#page=4)

[Cappuccio 5903-3724242-01](https://akompany.ru/soedenitel_na_avtotrubu/chehly-soediniteli-adaptery/chehol-zashchitnyy-dlya-elektroprovodki-btr-80-kamaz-5903-3724242-01-kvadro) · [Cappuccio РТИ-102М](https://1224.pro/catalog/chekhly_i_uplotniteli/chekhly_rezinovye_zashchitnye_na_razemy/rti_102m_chekhol_na_3_kh_klemmnuyu_kolodku_serii_superseal_1_5_gofrirovannyy_khvostovik.html) · [Disegni Schlemmer delle derivazioni a T](https://www.schlemmer.com/assets/downloads/schlemmer-catalog.pdf#page=18) · [Disegni Schlemmer delle derivazioni a Y](https://118.wpcdnnode.com/idetrading.com/wp-content/uploads/2023/03/verdeelstukken-voor-schlemmer-ribbelslang-idetrading.com_.pdf#page=8) · [Misure delle guaine DKC](https://klemma505.ru/product/gofro-truba-dkc-razreznaya/)

## Fusibili a lama

| Codice o riferimento  | Descrizione                                                                                         | Confezione |
| --------------------- | --------------------------------------------------------------------------------------------------- | ---------- |
| UNIVAL / Norma, 7,5 A | Fusibile automobilistico a lama, indicato come AVOLTA o MTA. Codice della confezione MTA `0600420`. | 20 pz      |
| UNIVAL / Norma, 25 A  | Fusibile automobilistico a lama, indicato come AVOLTA o MTA. Codice della confezione MTA `0600460`. | 20 pz      |

Nello schema usare il simbolo del fusibile e indicare la corrente nominale. Verificare il codice esatto AVOLTA o Norma sulla confezione. Le confezioni da 20 pezzi del fornitore e quelle del catalogo MTA hanno riferimenti d’ordine distinti.

[Confezioni del fornitore](https://klemma505.ru/product/predohranitel-evro/) · [Catalogo MTA UNIVAL](https://www.mta.it/flex/TemplatesUSR/assets/pdf/1500000115000001Cat_AM.pdf#page=8) · [Simboli dei fusibili, GOST 2.727-68](https://meganorm.ru/Data/431/43188.pdf#page=6)
