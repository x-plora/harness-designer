import { tableColumns } from "@/core/doc";
import { colorsOf } from "@/core/colors";
import { tableHeadingLabel } from "@/core/cavity-table";
import type { ConnectorTypeDefinition, DocMeta, DocumentComponent, Table } from "@/core/types";
import type { Rect } from "@/core/types";
import { t as translate } from "@/i18n";
import type { Translate } from "@/i18n";
import { connectorProjectionsSize } from "@/core/schematic";
import { drawConnectorProjections } from "./connector-projections";
import { drawTableEndProtection, fitTableEndProtection } from "./connector-end-protection";
import type { ConnectorEndProtectionTableLayout } from "./connector-end-protection";
import { el, ellipsize, text, textWidth } from "./svg";
import { palette } from "./palette";

/** Row height and text size of the tables. */
export const ROW_H = 17;
export const FONT = 11;
const MIN_COL = 30;
const MAX_COL = 360;

function displayRows(table: Table, endProtection?: ConnectorEndProtectionTableLayout) {
  return (
    endProtection?.rows ??
    table.rows.map((_, row) => ({
      row,
      cavitySpan: 1,
      terminationSpan: 1,
      termination: endProtection?.terminations?.get(row),
    }))
  );
}

/**
 * Index of the column holding wire colours. Swatches are drawn only there: a
 * cell reading "rosso" in a prose column stays prose.
 */
function colorColumn(t: Table): number | undefined {
  return tableColumns(t).color;
}

export function tableColumnWidths(
  table: Table,
  t: Translate = translate,
  endProtection?: ConnectorEndProtectionTableLayout,
): number[] {
  const columns = Math.max(table.head?.length ?? 0, ...table.rows.map((r) => r.length), 1);
  const colorCol = colorColumn(table);
  const terminationCol = tableColumns(table).termination;
  const widths: number[] = [];

  for (let c = 0; c < columns; c++) {
    const heading = tableHeadingLabel(table, c, t);
    let width = heading ? textWidth(heading, FONT, true) + 14 : MIN_COL;
    for (const projected of displayRows(table, endProtection)) {
      const row = table.rows[projected.row]!;
      const value = (c === terminationCol ? projected.termination : undefined) ?? row[c] ?? "";
      const bands = c === colorCol ? colorsOf(value) : null;
      width = Math.max(width, bands ? Math.max(34, bands.length * 13 + 8) : textWidth(value, FONT) + 14);
    }
    widths.push(Math.max(MIN_COL, Math.min(MAX_COL, width)));
  }
  return widths;
}

export function titleBlockLayout(
  meta: DocMeta,
  t: Translate,
): { X1: number; X2: number; W: number; H: number } {
  const X1 = Math.max(
    250,
    textWidth(meta.title || "-", 13, true) + 18,
    textWidth(meta.description, 10.5) + 18,
    textWidth(t("meta.description"), 7.5) + 18,
  );
  const middle = Math.max(
    130,
    textWidth(meta.partNumber || "-", 11, true) + 16,
    textWidth(meta.revision, 11, true) + 16,
    textWidth(`${meta.drawnBy}  ${meta.date}`, 10) + 16,
    textWidth(t("meta.drawnByDate"), 7.5) + 16,
  );
  const right = Math.max(120, textWidth(meta.company, 13, true) + 28);
  return { X1, X2: X1 + middle, W: X1 + middle + right, H: ROW_H * 4 };
}

function cellLayout(
  table: Table,
  connectorType?: ConnectorTypeDefinition,
  endProtection?: ConnectorEndProtectionTableLayout,
  t: Translate = translate,
) {
  let widths = tableColumnWidths(table, t, endProtection);
  let w = widths.reduce((a, b) => a + b, 0);
  const projections = connectorType ? connectorProjectionsSize(connectorType) : { w: 0, h: 0 };
  const minimumWidth = projections.w + (endProtection?.w ?? 0);
  if (w < minimumWidth) {
    const extra = (minimumWidth - w) / widths.length;
    widths = widths.map((width) => width + extra);
    w = minimumWidth;
  }
  const protection = endProtection && fitTableEndProtection(endProtection, w - projections.w);
  const headerWidth = projections.w + (protection?.w ?? 0);
  const headerHeight = Math.max(projections.h, protection?.h ?? 0);
  const titleHeight = table.title ? ROW_H : 0;
  const headY = titleHeight + headerHeight;
  const bodyY = headY + (table.head?.length ? ROW_H : 0);
  return {
    widths,
    w,
    h: bodyY + table.rows.length * ROW_H,
    titleHeight,
    headY,
    bodyY,
    headerWidth,
    projections,
    protection,
  };
}

export function tableSize(
  table: Table,
  meta: DocMeta,
  t: Translate,
  connectorType?: ConnectorTypeDefinition,
  endProtection?: ConnectorEndProtectionTableLayout,
): { w: number; h: number } {
  if (table.kind === "title") {
    const layout = titleBlockLayout(meta, t);
    return { w: layout.W, h: layout.H };
  }
  const { w, h } = cellLayout(table, connectorType, endProtection, t);
  return { w, h };
}

/**
 * What Find has turned up, for the sheet to mark.
 *
 * Keys are the ones `cellKey` gives (`t` for the title, `h:2` for a heading,
 * `r:3:1` for a cell). `current` is the one match the person is looking at, in
 * the form `tableId|key`, drawn stronger than the rest.
 */
export interface FoundMarks {
  tables: ReadonlyMap<string, ReadonlySet<string>>;
  current: string | null;
}

/** Use the same body offset as painting and hit-testing, including both projection headers. */
export function tableRowsBounds(
  table: Table,
  rows: readonly number[],
  connectorType?: ConnectorTypeDefinition,
  endProtection?: ConnectorEndProtectionTableLayout,
  t: Translate = translate,
): Rect | null {
  if (
    table.kind === "title" ||
    !rows.length ||
    rows.some((row) => !Number.isInteger(row) || row < 0 || row >= table.rows.length)
  )
    return null;
  const { w, bodyY } = cellLayout(table, connectorType, endProtection, t);
  const positions = displayRows(table, endProtection).map(({ row }) => row);
  const displayed = rows.map((row) => positions.indexOf(row));
  const first = Math.min(...displayed);
  return {
    x: table.x,
    y: table.y + bodyY + first * ROW_H,
    w,
    h: (Math.max(...displayed) - first + 1) * ROW_H,
  };
}

export function drawTable(
  table: Table,
  meta: DocMeta,
  t: Translate,
  parent: Element,
  /** rows flagged by the optional wire-ends convention */
  warningRows?: ReadonlySet<number>,
  /** cells Find matched in this table, and which of them is the current one */
  found?: ReadonlySet<string>,
  currentKey?: string,
  /** no connector on the sheet answers to this table */
  orphan = false,
  connectorType?: ConnectorTypeDefinition,
  endProtection?: ConnectorEndProtectionTableLayout,
  components?: readonly DocumentComponent[],
  componentAssignments = false,
  reportRows?: ReadonlySet<number>,
): void {
  const g = el(
    "g",
    {
      transform: `translate(${table.x},${table.y})`,
      "data-ent": "table",
      "data-id": table.id,
      style: "cursor:move",
    },
    parent,
  );
  if (table.kind === "title") {
    drawTitleBlock(meta, t, g);
    return;
  }

  const {
    widths,
    w: W,
    h: H,
    titleHeight,
    headY,
    bodyY,
    headerWidth,
    projections,
    protection,
  } = cellLayout(table, connectorType, endProtection, t);
  const colorCol = colorColumn(table);
  const { termination: terminationCol, cavity: cavityCol } = tableColumns(table);

  /** Marks one cell Find matched; behind the text, so the text stays readable. */
  const mark = (key: string, x: number, top: number, w: number): void => {
    if (!found?.has(key)) return;
    const current = key === currentKey;
    el(
      "rect",
      {
        x,
        y: top,
        width: w,
        height: ROW_H,
        fill: palette().foundFill,
        "fill-opacity": current ? 0.75 : 0.35,
        stroke: current ? palette().foundEdge : "none",
        "stroke-width": current ? 1.5 : 0,
        "pointer-events": "none",
      },
      g,
    );
  };

  el(
    "rect",
    {
      x: 0,
      y: 0,
      width: W,
      height: H,
      fill: palette().bundleInner,
      stroke: palette().tableBorder,
      "stroke-width": 1.2,
    },
    g,
  );

  if (table.title) {
    el(
      "rect",
      {
        x: 0,
        y: 0,
        width: W,
        height: ROW_H,
        fill: palette().tableTitleBg,
        stroke: palette().tableBorder,
        "stroke-width": 1,
      },
      g,
    );
    mark("t", 0, 0, W);
    // an isolated table takes no part in automatic linking, and the sheet should say so
    const isolated = table.autoLink === false;
    text(
      W / 2,
      ROW_H - 5,
      ellipsize(
        // a connector's housing is read off its table, where the pin-out is
        table.housing ? `${table.title}  ·  ${table.housing}` : table.title,
        FONT + 1,
        W - 10 - (isolated ? 16 : 0) - (orphan ? 16 : 0),
        true,
      ),
      {
        "font-size": FONT + 1,
        "font-weight": 700,
        "text-anchor": "middle",
        fill: orphan ? palette().errorStroke : palette().text,
      },
      g,
    );
    if (orphan) {
      text(6, ROW_H - 5, "⚠", { "font-size": FONT + 1, fill: palette().errorStroke }, g).setAttribute(
        "data-tip",
        t("table.noConnector"),
      );
    }
    if (isolated) {
      text(
        W - 6,
        ROW_H - 5,
        "⊘",
        {
          "font-size": FONT + 1,
          "text-anchor": "end",
          fill: palette().textDim,
        },
        g,
      ).setAttribute("title", t("props.table.autoLinkOff"));
    }
  }

  const headerX = (W - headerWidth) / 2;
  if (connectorType) {
    drawConnectorProjections(g, connectorType, t, {
      x: headerX,
      y: titleHeight,
      components,
      componentAssignments,
    });
  }
  if (protection?.items.length) {
    drawTableEndProtection(g, protection, headerX + projections.w, titleHeight);
  }

  if (table.head?.length) {
    el(
      "rect",
      {
        x: 0,
        y: headY,
        width: W,
        height: ROW_H,
        fill: palette().tableHeadBg,
        stroke: palette().tableBorder,
        "stroke-width": 0.8,
      },
      g,
    );
    let x = 0;
    table.head.forEach((_heading, c) => {
      const w = widths[c] ?? MIN_COL;
      mark(`h:${c}`, x, headY, w);
      text(
        x + 5,
        headY + ROW_H - 5,
        ellipsize(tableHeadingLabel(table, c, t), FONT, w - 9, true),
        {
          "font-size": FONT,
          "font-weight": 600,
          fill: palette().text,
        },
        g,
      );
      x += w;
    });
  }

  const cellHits: { x: number; y: number; w: number; r: number; c: number }[] = [];
  let y = bodyY;

  const projectedRows = displayRows(table, endProtection);
  // All row-specific backgrounds and Find marks precede merged cell text.
  projectedRows.forEach(({ row }, index) => {
    const top = bodyY + index * ROW_H;
    if (warningRows?.has(row))
      el("rect", { x: 0, y: top, width: W, height: ROW_H, fill: palette().warningFill }, g);
    let x = 0;
    widths.forEach((w, c) => {
      mark(`r:${row}:${c}`, x, top, w);
      x += w;
    });
  });

  projectedRows.forEach((projected) => {
    const rowIndex = projected.row;
    const row = table.rows[rowIndex]!;
    let x = 0;
    // same colour across more than two connectors: the row has to stand out
    const hasWarning = warningRows?.has(rowIndex) ?? false;
    for (let c = 0; c < widths.length; c++) {
      cellHits.push({ x, y, w: widths[c] ?? MIN_COL, r: rowIndex, c });
      const w = widths[c] ?? MIN_COL;
      const span =
        c === cavityCol ? projected.cavitySpan : c === terminationCol ? projected.terminationSpan : 1;
      if (!span) {
        x += w;
        continue;
      }
      el("line", { x1: x, y1: y, x2: x + w, y2: y, stroke: palette().tableLine, "stroke-width": "0.7" }, g);
      const value = (c === terminationCol ? projected.termination : undefined) ?? row[c] ?? "";
      const bands = c === colorCol ? colorsOf(value) : null;
      if (bands) {
        const x0 = x + 4;
        const y0 = y + 3.5;
        const w0 = w - 8;
        const h0 = ROW_H - 7;
        bands.forEach((color, i) => {
          el(
            "rect",
            { x: x0 + (w0 * i) / bands.length, y: y0, width: w0 / bands.length, height: h0, fill: color },
            g,
          );
        });
        el(
          "rect",
          {
            x: x0,
            y: y0,
            width: w0,
            height: h0,
            fill: "none",
            stroke: hasWarning ? palette().warningStroke : palette().swatchBorder,
            "stroke-width": hasWarning ? 1.6 : 0.8,
          },
          g,
        );
        // No name over the swatch. It only ever fitted on single colours, so
        // the column came out half labelled and half not, and the eye read the
        // difference as meaning something it did not.
      } else if (value !== "") {
        text(
          x + 5,
          y + ((span + 1) * ROW_H) / 2 - 5,
          ellipsize(value, FONT, w - 9),
          { "font-size": FONT, fill: palette().text },
          g,
        );
      }
      x += w;
    }
    if (reportRows?.has(rowIndex)) {
      el(
        "rect",
        {
          x: 1,
          y: y + 1,
          width: W - 2,
          height: ROW_H - 2,
          fill: "none",
          stroke: palette().selection,
          "stroke-width": 2,
          "pointer-events": "none",
          "data-report-row": rowIndex,
        },
        g,
      );
    }
    y += ROW_H;
  });

  let x = 0;
  for (let c = 0; c < widths.length - 1; c++) {
    x += widths[c] ?? MIN_COL;
    el("line", { x1: x, y1: headY, x2: x, y2: y, stroke: palette().tableLine, "stroke-width": 0.7 }, g);
  }

  // Per-cell hit areas, on top of everything else: they are what lets a cell be
  // edited directly on the sheet. They stay invisible and do not steal the
  // table drag, which still starts from the group.
  for (const hit of cellHits) {
    el(
      "rect",
      {
        x: hit.x,
        y: hit.y,
        width: hit.w,
        height: ROW_H,
        fill: "transparent",
        "data-ent": "table",
        "data-id": table.id,
        "data-row": hit.r,
        "data-col": hit.c,
        style: "cursor:text",
      },
      g,
    );
  }
  // headers: same thing, with row -1 to tell them apart
  if (table.head?.length) {
    let hx = 0;
    table.head.forEach((_h, c) => {
      const w = widths[c] ?? MIN_COL;
      el(
        "rect",
        {
          x: hx,
          y: headY,
          width: w,
          height: ROW_H,
          fill: "transparent",
          "data-ent": "table",
          "data-id": table.id,
          "data-row": -1,
          "data-col": c,
          style: "cursor:text",
        },
        g,
      );
      hx += w;
    });
  }
  // title: row -2
  if (table.title) {
    el(
      "rect",
      {
        x: 0,
        y: 0,
        width: W,
        height: ROW_H,
        fill: "transparent",
        "data-ent": "table",
        "data-id": table.id,
        "data-row": -2,
        "data-col": 0,
        style: "cursor:text",
      },
      g,
    );
  }
}

/** Conventional row indices used by the hit areas: title and headers. */
export const TITLE_ROW = -2;
export const HEAD_ROW = -1;

/**
 * The cell sitting under a point of the document.
 *
 * Needed because the sheet is redrawn between the two clicks of a double click:
 * the SVG elements are new objects by then and the event lands on the group
 * instead of the cell. Resolving by geometry does not care about DOM state.
 */
export function cellAt(
  table: Table,
  point: { x: number; y: number },
  connectorType?: ConnectorTypeDefinition,
  endProtection?: ConnectorEndProtectionTableLayout,
  t: Translate = translate,
): { row: number; col: number } | null {
  if (table.kind === "title") return null;
  const { widths, w, titleHeight, headY, bodyY } = cellLayout(table, connectorType, endProtection, t);
  const local = { x: point.x - table.x, y: point.y - table.y };
  if (local.x < 0 || local.x > w || local.y < 0) return null;

  let col = 0;
  let acc = 0;
  for (let c = 0; c < widths.length; c++) {
    acc += widths[c] ?? 0;
    if (local.x <= acc) {
      col = c;
      break;
    }
    col = c;
  }

  if (local.y < titleHeight) return { row: TITLE_ROW, col };
  if (local.y < headY) return null;
  if (local.y < bodyY) return { row: HEAD_ROW, col };
  const index = Math.floor((local.y - bodyY) / ROW_H);
  const row = displayRows(table, endProtection)[index]?.row;
  return row === undefined ? null : { row, col };
}

/**
 * Box of a cell in document coordinates, used to place the in-place editor
 * exactly over it.
 */
export function cellRect(
  table: Table,
  row: number,
  col: number,
  connectorType?: ConnectorTypeDefinition,
  endProtection?: ConnectorEndProtectionTableLayout,
  t: Translate = translate,
): { x: number; y: number; w: number; h: number } | null {
  if (table.kind === "title") return null;
  const { widths, w, headY, bodyY } = cellLayout(table, connectorType, endProtection, t);
  const width = widths[col];
  if (width === undefined) return null;

  let x = 0;
  for (let c = 0; c < col; c++) x += widths[c] ?? MIN_COL;

  if (row === TITLE_ROW) return { x: table.x, y: table.y, w, h: ROW_H };
  if (row === HEAD_ROW) return { x: table.x + x, y: table.y + headY, w: width, h: ROW_H };

  const index = displayRows(table, endProtection).findIndex((projected) => projected.row === row);
  return index < 0 ? null : { x: table.x + x, y: table.y + bodyY + index * ROW_H, w: width, h: ROW_H };
}

export function drawTitleBlock(meta: DocMeta, t: Translate, g: Element): void {
  const { X1, X2, W, H } = titleBlockLayout(meta, t);
  el(
    "rect",
    {
      x: 0,
      y: 0,
      width: W,
      height: H,
      fill: palette().bundleInner,
      stroke: palette().tableBorder,
      "stroke-width": 1.3,
    },
    g,
  );

  // left column: title and description
  el(
    "line",
    { x1: 0, y1: ROW_H * 2, x2: X1, y2: ROW_H * 2, stroke: palette().tableBorder, "stroke-width": 0.8 },
    g,
  );
  el("line", { x1: X1, y1: 0, x2: X1, y2: H, stroke: palette().tableBorder, "stroke-width": 1 }, g);
  text(5, 9, t("meta.title"), { "font-size": 7.5, fill: palette().textDim }, g);
  text(
    8,
    ROW_H * 2 - 7,
    ellipsize(meta.title || "-", 13, X1 - 14, true),
    {
      "font-size": 13,
      "font-weight": 700,
      fill: palette().text,
    },
    g,
  );
  text(5, ROW_H * 2 + 9, t("meta.description"), { "font-size": 7.5, fill: palette().textDim }, g);
  text(
    8,
    ROW_H * 4 - 8,
    ellipsize(meta.description, 10.5, X1 - 14),
    { "font-size": 10.5, fill: palette().text },
    g,
  );

  // middle column: part number, revision, author and date
  const cell = H / 3;
  el("line", { x1: X1, y1: cell, x2: X2, y2: cell, stroke: palette().tableBorder, "stroke-width": 0.8 }, g);
  el(
    "line",
    { x1: X1, y1: cell * 2, x2: X2, y2: cell * 2, stroke: palette().tableBorder, "stroke-width": 0.8 },
    g,
  );
  el("line", { x1: X2, y1: 0, x2: X2, y2: H, stroke: palette().tableBorder, "stroke-width": 1 }, g);
  text(X1 + 4, 8, t("meta.partNumber"), { "font-size": 7.5, fill: palette().textDim }, g);
  text(
    X1 + 7,
    cell - 4,
    meta.partNumber || "-",
    { "font-size": 11, "font-weight": 600, fill: palette().text },
    g,
  );
  text(X1 + 4, cell + 8, t("meta.revision"), { "font-size": 7.5, fill: palette().textDim }, g);
  text(X1 + 7, cell * 2 - 4, meta.revision, { "font-size": 11, "font-weight": 600, fill: palette().text }, g);
  text(X1 + 4, cell * 2 + 8, t("meta.drawnByDate"), { "font-size": 7.5, fill: palette().textDim }, g);
  text(X1 + 7, cell * 3 - 5, `${meta.drawnBy}  ${meta.date}`, { "font-size": 10, fill: palette().text }, g);

  // right column: company
  text(
    (X2 + W) / 2,
    H / 2 + 5,
    meta.company,
    {
      "font-size": 13,
      "font-weight": 800,
      "text-anchor": "middle",
      fill: palette().company,
    },
    g,
  );
}
