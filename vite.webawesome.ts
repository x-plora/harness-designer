import type { Plugin } from "vite";
import { icons } from "@awesome.me/webawesome/dist/components/icon/library.system.js";

export const THIRD_PARTY_NOTICES_FILE = "THIRD_PARTY_NOTICES.md";

/** WA's bundled system icons are Font Awesome Free SVGs, not extra icon downloads. */
export function webAwesomeAssets(): Plugin {
  return {
    name: "harness-wa-system-icons",
    apply: "build",
    generateBundle() {
      for (const [variant, set] of Object.entries(icons)) {
        for (const [name, source] of Object.entries(set)) {
          this.emitFile({
            type: "asset",
            fileName: `assets/wa-icons/${variant}/${name}.svg`,
            source,
          });
        }
      }
    },
  };
}

/** Vite already collects the licences of bundled JS/CSS dependencies. */
export function iconNotices(): Plugin {
  return {
    name: "harness-icon-notices",
    apply: "build",
    generateBundle: {
      order: "post",
      handler(_options, bundle) {
        const notices = bundle[THIRD_PARTY_NOTICES_FILE];
        if (notices?.type !== "asset") throw new Error("Missing bundled dependency licences");
        notices.source = `${String(notices.source)}
## Font Awesome Free (system SVG icons in Web Awesome)

Copyright Fonticons, Inc. (see individual SVG attribution).
Licensed under Creative Commons Attribution 4.0 International (CC BY 4.0).
https://fontawesome.com/license/free
https://creativecommons.org/licenses/by/4.0/

The SVGs are included unchanged from the local Web Awesome package.
`;
      },
    },
  };
}
