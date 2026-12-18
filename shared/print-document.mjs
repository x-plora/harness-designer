function escapeHtml(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Lay out the self-contained drawing on paper, independently of the editor view. */
export function printDocument(svg, title, locale, landscape) {
  return `<!doctype html><html lang="${escapeHtml(locale)}"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title>
<style>
@page { size: A4 ${landscape ? "landscape" : "portrait"}; margin: 12mm; }
html, body { margin: 0; padding: 0; background: #fff; }
svg { display: block; width: 100%; height: auto; max-width: 100%; }
</style></head><body>${svg}</body></html>`;
}
