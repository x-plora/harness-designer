[Italiano](DEPLOY.it.md) · [Русский](DEPLOY.ru.md)

Harness Designer is a **static site**: HTML, CSS, JavaScript and nothing else. No PHP, no database, no server-side configuration. Any shared host works (Hostinger, Altervista, Aruba, Netsons…), as does GitHub Pages or even a folder on a local network.

## 1. Build

From the project folder:

```bash
npm install
npm run build
```

`npm run build` first runs the type check (`tsc --noEmit`) and then the bundler: if the types do not check out, the build stops and no half-finished files are produced.

The result is the **`dist/`** folder. Everything you need is in there: the project folder itself (`src/`, `node_modules/`, the configuration files) **must not be uploaded**.

## 2. Upload over FTP

1. Open your FTP client (FileZilla, WinSCP, the control panel's file manager…).
2. Enter the host's public folder. Its name depends on the provider:

   | Host           | Public folder                    |
   | -------------- | -------------------------------- |
   | Hostinger      | `public_html/`                   |
   | Altervista     | the root folder of the FTP space |
   | Aruba          | `httpdocs/` (or `www/`)          |
   | Generic cPanel | `public_html/`                   |

3. Upload **the contents** of `dist/` (not the `dist` folder itself): `index.html` must end up directly in the public folder, with `assets/` next to it.
4. Upload in **binary** (or "auto") mode: that is FileZilla's default and it is fine as is.
5. Visit your address: the application opens with the sample drawing.

### Publishing in a subfolder

Works unchanged. The build uses `base: "./"` (see `vite.config.ts`), so every reference to JS, CSS and icons is **relative** to `index.html`: the very same `dist/` folder works identically at

- `https://yoursite.com/`
- `https://yoursite.com/harness/`
- `https://yoursite.com/customers/workshop/wiring/`

Nothing to change, and no rewrite rules (`.htaccess`) are needed: the application is a single page with no client-side routing.

## 3. Produced files

| File                      | What it is for                                                 | Required |
| ------------------------- | -------------------------------------------------------------- | -------- |
| `index.html`              | The application page, the entry point                          | Yes      |
| `assets/index-<hash>.js`  | All the compiled code                                          | Yes      |
| `assets/index-<hash>.css` | All the styles                                                 | Yes      |
| `assets/*.map`            | Source maps, only useful when debugging an error               | No       |
| `manifest.webmanifest`    | Name, icon and colours when the app is "installed" on a device | No       |
| `sw.js`                   | Service worker: caches the app so it also works offline        | No       |
| `plugins/`                | Plugins shipped with the application, if any                   | No       |

File names inside `assets/` contain a **content hash**: it changes on every build where the code changed. That is what stops browsers from serving a stale version of the program. Anything you put in the project's `public/` folder is copied verbatim into `dist/`.

> If you do not care about shipping source maps, simply do not upload the `.map` files: the application works all the same. Alternatively set `sourcemap: false` in `vite.config.ts`.

## 4. HTTPS and offline use

The service worker, the piece that lets the application open without a network connection and be installed as an app, is registered by the browser **only over HTTPS** (the single exception being `http://localhost`, for development). Over a plain `http://` address it is not registered at all: the application still works normally, but loses offline mode and installability.

In practice:

- turn on the **free SSL/TLS certificate** your host provides (on Hostinger and Altervista it is a switch in the panel) and force the redirect from `http://` to `https://`;
- check that the address bar shows the padlock;
- `sw.js` must sit **next to `index.html`**: a service worker can only control files in its own folder and subfolders. If you publish under `/harness/`, then `sw.js` goes to `/harness/sw.js`, which is already the case if you uploaded the contents of `dist/` without moving anything around.

On the first successful load a message confirms that offline use is available.

## 5. Updating and clearing the cache

To update: rebuild (`npm run build`) and upload the contents of `dist/` over the old ones. It is worth **deleting the old `assets/` folder first**, otherwise files from previous builds pile up.

The code in `assets/` never causes cache trouble because its name changes with every version. `index.html` and `sw.js`, on the other hand, keep the same name, and they are precisely the ones that can lag behind. If you still see the old version after updating:

1. **Hard reload**: `Ctrl+F5` (Windows) or `Cmd+Shift+R` (macOS).
2. **Close every tab** of the application and open it again: a new service worker only takes control once no page controlled by the old one is left open.
3. If that is not enough, clear it by hand: in the browser open the developer tools → _Application_ / _Storage_ → _Clear site data_, or _Service workers_ → _Unregister_.
4. If your host has a **CDN or a server-side cache** (Hostinger and Cloudflare do), purge it from the control panel after every upload.

> Careful: "Clear site data" also wipes the **autosaved** drawing in progress, which lives in the browser's `localStorage`. Save your work with **Save** (a `.json` file) before doing it.

## 6. The "single file" variant (offline, no hosting)

If all you need is to open the program with a double click (from a USB stick, on a workshop PC with no network, as an e-mail attachment):

```bash
npm run build:standalone
```

This produces **`dist-standalone/index.html`**: one single file with CSS and JavaScript inlined and no supporting files at all. It opens with a double click over the `file://` protocol.

Differences from the published version:

- **works**: drawing, tables, checking, saving and opening `.json` files, SVG/PNG/CSV export, printing, autosave;
- **does not work**: the service worker (irrelevant: the file is already local) and installing plugins from a URL, because browsers refuse to load external modules over `file://`. Plugins bundled into the build remain available.

## 7. Post-publication checks

- [ ] The address opens and shows the sample drawing, not a blank page.
- [ ] The address bar shows `https://` and the padlock.
- [ ] The browser console (`F12`) reports no 404 errors: if it does, you uploaded `dist` as a folder instead of its contents, or you forgot `assets/`.
- [ ] Right-clicking the sheet opens the action menu.
- [ ] Draw a branch (`B`), reload the page: the drawing is still there (autosave works).
- [ ] **Save** downloads a `.json` file; **Open** loads it back correctly.
- [ ] **Export → PNG** and **→ SVG** produce a correct file.
- [ ] **Export → Print** opens the print preview with a legible drawing.
- [ ] The language selector actually changes the interface text.
- [ ] On a phone or tablet: pinch to zoom, one-finger drag, long press for the menu.
- [ ] Reopen the address with the network turned off: the application still loads (service worker active).
- [ ] A previously saved `.json` file opens without errors.

## 8. Common problems

| Symptom                                             | Cause and fix                                                                                                                                   |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Blank page, console full of 404s on `/assets/…`     | You uploaded the `dist` folder instead of its contents. Move `index.html` and `assets/` one level up                                            |
| "Failed to load module script… MIME type"           | The server returns `.js` files with the wrong MIME type. Rare on shared panels; if it happens, add `AddType text/javascript .js` to `.htaccess` |
| The app icon and name do not show up on install     | The server does not know the `.webmanifest` extension: `AddType application/manifest+json .webmanifest`                                         |
| I still see the old version                         | See section 5: hard reload, close the tabs, purge the cache/CDN                                                                                 |
| The drawing disappears on another browser or device | That is expected: autosave is local to the browser. Use `.json` files to move your work around                                                  |
| A plugin from a URL will not load                   | The address must be `https://` and served with CORS headers that allow importing it as a module                                                 |
