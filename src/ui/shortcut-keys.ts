/** Alternative names accepted in declarations and produced by keyboards. */
const KEY_ALIASES: Record<string, string> = {
  esc: "escape",
  del: "delete",
  canc: "delete",
  ins: "insert",
  return: "enter",
  spacebar: "space",
  plus: "+",
  add: "+",
  "=": "+",
  minus: "-",
  subtract: "-",
  up: "arrowup",
  down: "arrowdown",
  left: "arrowleft",
  right: "arrowright",
};

const ZOOM_CODES: Record<string, string> = {
  Equal: "+",
  Minus: "-",
  NumpadAdd: "+",
  NumpadSubtract: "-",
};

export function normalizeKey(raw: string): string {
  if (raw === " ") return "space";
  const key = raw.trim().toLowerCase();
  return KEY_ALIASES[key] ?? key;
}

/** Latin letter shortcuts use their physical QWERTY positions across layouts. */
export function matchesShortcutKey(key: string, event: KeyboardEvent): boolean {
  if (/^[a-z]$/.test(key) && event.code && event.code !== "Unidentified") {
    return event.code === `Key${key.toUpperCase()}`;
  }
  const pressed = normalizeKey(event.key);
  if (key === "+" || key === "-") {
    // Keep actual zoom symbols usable wherever the layout places them, as
    // well as the physical zoom keys when those produce other characters.
    return (pressed === "+" || pressed === "-" ? pressed : ZOOM_CODES[event.code]) === key;
  }
  return pressed === key;
}
