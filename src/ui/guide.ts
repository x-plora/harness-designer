import type { AppContext } from "@/app/context";
import { appendRichText } from "./rich-text";

/**
 * Quick guide, now that there is no sidebar to hold it.
 * It lists the gestures that replaced the old properties panel.
 */
const LINES = [
  "guide.doubleClick",
  "guide.rightClick",
  "guide.tab",
  "guide.branch",
  "guide.drag",
  "guide.rewire",
  "guide.copy",
  "guide.keys",
  "guide.views",
] as const;

export function renderGuide(app: AppContext, host: HTMLElement): void {
  const document = host.ownerDocument;
  const list = document.createElement("div");
  list.className = "guide";
  for (const key of LINES) {
    const row = document.createElement("p");
    appendRichText(row, app.t(key), document);
    list.appendChild(row);
  }
  host.appendChild(list);
}
