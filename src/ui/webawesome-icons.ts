import {
  registerIconLibrary,
  unregisterIconLibrary,
} from "@awesome.me/webawesome/dist/components/icon/library.js";
import systemLibrary, { icons } from "@awesome.me/webawesome/dist/components/icon/library.system.js";

// Keep Web Awesome's built-in icons offline as well. In Electron, fetch()
// must use the app's origin (connect-src 'self'), so the regular build
// publishes these same SVGs as assets. Browsers and the one-file build can
// use the baked data URIs without a server or a service-worker cache entry.
registerIconLibrary("system", {
  mutator: systemLibrary.mutator,
  resolver: (name, family, variant = "solid", autoWidth) => {
    if (location.protocol !== "harness:") {
      return systemLibrary.resolver(name, family, variant, autoWidth);
    }

    const preferred = Object.hasOwn(icons, variant) ? variant : "solid";
    const candidates = [preferred, "regular"];
    for (const candidate of candidates) {
      const set = icons[candidate];
      if (set && Object.hasOwn(set, name)) {
        return new URL(`assets/wa-icons/${candidate}/${name}.svg`, document.baseURI).href;
      }
    }
    return new URL("assets/wa-icons/regular/circle-question.svg", document.baseURI).href;
  },
});

// The app keeps its own UI icons; no component can fall back to the
// upstream default CDN library.
unregisterIconLibrary("default");
