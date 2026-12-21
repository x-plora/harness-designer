/**
 * Command palette (Ctrl+K): a filterable list of everything that can be done.
 *
 * It is the one interface that does not require knowing where a button lives,
 * which is why it also shows each command's shortcut: anyone using it picks up
 * the combinations without looking them up elsewhere.
 */
import type { AppContext, Command } from "@/app/context";
import { createCatalogueSearch } from "./catalog";
import { openDialog } from "./dialogs";
import { focusWhenReady, textValue } from "./form-controls";
import { isComposingKey } from "./focus";

/** The palette currently open; there is at most one. */
let openInstance: { close: () => void; focus: () => void } | null = null;

export function openCommandPalette(app: AppContext): void {
  if (openInstance) {
    openInstance.focus();
    return;
  }

  const t = app.t;
  // A disabled command cannot run, so listing it in the palette would only
  // produce entries that ignore the click.
  const available = app.commands.all().filter((c) => c.palette !== false && (c.enabled?.(app) ?? true));

  let matches: Command[] = [];
  let active = 0;
  let input: HTMLElement | null = null;
  let cancelDialog: (() => void) | undefined;
  let closing = false;
  const instance = {
    close: (): void => {
      closing = true;
      cancelDialog?.();
    },
    focus: (): void => {
      void focusWhenReady(input, { preventScroll: true }, () => !closing);
    },
  };
  openInstance = instance;

  void openDialog<string | null>({
    title: t("topbar.commands"),
    width: 680,
    height: 560,
    confirmLabel: t("dialog.confirm"),
    bodyOnly: true,
    canConfirm: () => matches.length > 0,
    confirmValue: () => matches[active]?.id ?? null,
    cancelValue: () => null,
    fillBody: (body, submit, cancel) => {
      const doc = body.ownerDocument;
      cancelDialog = cancel;
      const panel = doc.createElement("div");
      panel.className = "palette";

      const list = doc.createElement("div");
      list.className = "palette__list";
      list.id = "palette-list";
      list.setAttribute("role", "listbox");
      list.setAttribute("aria-label", t("topbar.commands"));

      const { search, updateSelection } = createCatalogueSearch(t("palette.placeholder"), list);
      search.classList.add("palette__input");
      search.spellcheck = false;
      input = search;
      panel.append(search, list);
      body.append(panel);

      const choose = (index: number): void => {
        if (closing || !matches[index]) return;
        active = index;
        closing = true;
        submit();
      };

      const highlight = (index: number): void => {
        if (closing || !matches[index]) return;
        active = index;
        Array.from(list.children).forEach((item, row) => {
          item.classList.toggle("is-active", row === active);
          item.setAttribute("aria-selected", String(row === active));
        });
        updateSelection();
      };

      const render = (): void => {
        if (closing) return;
        const query = textValue(search).trim().toLowerCase();
        const terms = query ? query.split(/\s+/) : [];
        matches = available.filter((c) => {
          const label = t(c.titleKey).toLowerCase();
          return terms.every((term) => label.includes(term));
        });
        active = 0;
        list.replaceChildren();

        if (!matches.length) {
          const empty = doc.createElement("div");
          empty.className = "palette__hint";
          empty.textContent = t("palette.empty");
          list.append(empty);
          updateSelection();
          return;
        }

        matches.forEach((command, index) => {
          const item = doc.createElement("div");
          item.className = "palette__item";
          item.id = `palette-item-${index}`;
          item.setAttribute("role", "option");

          const label = doc.createElement("span");
          label.textContent = t(command.titleKey);
          item.append(label);

          if (command.shortcut) {
            const kbd = doc.createElement("kbd");
            kbd.textContent = command.shortcut;
            item.append(kbd);
          }

          item.addEventListener("pointerdown", (ev) => {
            if (ev.button !== 0) return;
            ev.preventDefault(); // Keep focus on the combobox.
            choose(index);
          });
          item.addEventListener("click", () => choose(index));
          item.addEventListener("pointermove", () => {
            if (active !== index) highlight(index);
          });
          list.append(item);
        });
        highlight(active);
      };

      const move = (delta: number): void => {
        if (matches.length) highlight((active + delta + matches.length) % matches.length);
      };

      search.addEventListener("input", render);
      panel.addEventListener("keydown", (ev) => {
        if (closing || isComposingKey(ev) || ev.defaultPrevented) return;
        if (ev.key === "Escape") instance.close();
        else if (ev.key === "ArrowDown" || (ev.key === "Tab" && !ev.shiftKey)) move(1);
        else if (ev.key === "ArrowUp" || (ev.key === "Tab" && ev.shiftKey)) move(-1);
        else if (ev.key === "Home") highlight(0);
        else if (ev.key === "End") highlight(matches.length - 1);
        else if (ev.key === "Enter") choose(active);
        else return;
        ev.preventDefault();
        ev.stopPropagation();
      });

      render();
      if (closing) cancel();
      return search;
    },
  }).then(
    (commandId) => {
      if (openInstance === instance) openInstance = null;
      // The shared dialog restores focus before settling. Accepted commands
      // run once, even when the desktop waits for a dialog already hiding.
      if (commandId !== null) app.commands.run(commandId);
    },
    (err: unknown) => {
      if (openInstance === instance) openInstance = null;
      console.error("[harness] command palette failed", err);
    },
  );
}

/** Closes the palette if open; used when the interface is rebuilt. */
export function closeCommandPalette(): void {
  openInstance?.close();
}
