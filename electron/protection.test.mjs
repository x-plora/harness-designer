import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { protectContents } from "./protection.mjs";

test("editor contents reject every navigation and frame navigation, including about:blank and about:srcdoc", () => {
  const contents = new EventEmitter();
  let openHandler;
  contents.setWindowOpenHandler = (handler) => {
    openHandler = handler;
  };
  protectContents(contents);

  assert.deepEqual(openHandler(), { action: "deny" });
  for (const eventName of ["will-navigate", "will-redirect", "will-attach-webview"]) {
    const event = {
      preventDefault() {
        this.prevented = true;
      },
    };
    contents.emit(eventName, event);
    assert.equal(event.prevented, true, eventName);
  }
  for (const payload of [
    { isMainFrame: true, url: "https://example.invalid/" },
    { isMainFrame: false, url: "about:blank" },
    { isMainFrame: false, url: "about:srcdoc" },
    { isMainFrame: false, url: "https://example.invalid/frame" },
  ]) {
    const event = {
      ...payload,
      preventDefault() {
        this.prevented = true;
      },
    };
    contents.emit("will-frame-navigate", event);
    assert.equal(event.prevented, true, payload.url);
  }
});
