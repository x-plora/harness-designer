# Icone dell’applicazione desktop

[English](DESKTOP_ICON_PLAN.md) · [Русский](DESKTOP_ICON_PLAN.ru.md)

- [x] In `scripts/package-desktop.mjs`, passare a Electron Packager le icone esistenti `icon/HarnessDesigner.ico` per Windows x64 e `icon/macOS/HarnessDesigner.icns` per macOS arm64. Includere entrambe le risorse nella modifica.
- [x] In `scripts/package-mac-zip.py`, sostituire l’icona dell’applicazione indicata da `Info.plist` durante la creazione dello ZIP per macOS su Windows. Verificare la sostituzione e mantenere i controlli esistenti sul resto del runtime e sui file dell’applicazione.
- [x] Eseguire `npm run package:win` e `npm run package:mac`. Verificare l’icona dell’eseguibile Windows e quella indicata dal plist del bundle macOS. Eseguire i test esistenti e aggiornare il grafo del codice.

La creazione del pacchetto Windows è riuscita in una copia di prova locale dopo che Packager ha restituito `EPERM` durante la ridenominazione di una cartella temporanea nel progetto. Il pacchetto verificato è stato copiato in `dist-desktop/` e tutti gli hash dei file sono stati controllati. Gli otto fotogrammi dell’icona Windows e l’ICNS nello ZIP per macOS corrispondono alle risorse fornite. Sono stati superati tutti i 1001 test dell’editor e i 37 test desktop. L’avvio nativo su macOS non è stato verificato.
