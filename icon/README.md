# Harness Designer — Icon assets

## Windows

Use `HarnessDesigner.ico` for the application. It contains 32-bit RGBA frames:
16, 24, 32, 48, 64, 96, 128 and 256 px.

## macOS

Use `macOS/HarnessDesigner.icns` as the application icon. A conventional
`macOS/HarnessDesigner.iconset` is included with 1x and Retina 2x PNG variants,
up to 1024 px. It can be recompiled on macOS using:

```sh
iconutil -c icns HarnessDesigner.iconset
```

## Individual PNG and SVG assets

- `png/`: exact-size transparent PNGs from 16 to 1024 px.
- `svg/`: independently drawn, optically simplified sources for 16, 24, 32 and 48 px.
- `Icon-original.png`: unchanged original image supplied by the user.
- `Preview.png`: enlarged pixel-grid comparison and actual-size previews.

The four small sizes have independent geometry. The versions greater than 48 px
are downscaled from the original 1254 × 1254 PNG, without redrawing or changes
to the icon composition.

All container entries and PNG dimensions were verified programmatically. ICO
decoding and the ICNS image data were verified on Windows; the ICNS has not
been opened in Finder on a Mac.
