import { isCavityTable, tableColumns } from "@/core/doc";
import { colorsOf } from "@/core/colors";
import { tableHeadingLabel } from "@/core/cavity-table";
import type { ConnectorTypeDefinition, DocMeta, DocumentComponent, Table } from "@/core/types";
import type { Point, Rect } from "@/core/types";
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
/**
 * Height a table may take on a printed page of its own width: A4, 12 mm margins,
 * landscape 273 × 186 mm, scaled to the width and never pushed onto a second page.
 */
export const allowedTableHeight = (width: number): number => (width * 186) / 273;
/** Bound for the block search, so a pathological table cannot loop. */
const MAX_BLOCKS = 48;

/** One drawn row: where it sits in the block grid, and the logical row behind it. */
interface DisplayRow {
  row: number;
  block: number;
  local: number;
  cavitySpan: number;
  terminationSpan: number;
  termination?: string;
  cavity?: string;
}

/**
 * Last row of every merged group: a positive span is its length, zero continues
 * the group above and stops before the next group's first row.
 */
function groupEnds(spans: readonly number[]): number[] {
  const ends = new Array<number>(spans.length);
  let next = spans.length;
  for (let i = spans.length - 1; i >= 0; i--) {
    const span = spans[i] ?? 0;
    ends[i] = span > 0 ? Math.min(spans.length - 1, i + span - 1) : next - 1;
    if (span > 0) next = i;
  }
  return ends;
}

/**
 * The rows as drawn: each lifted into its block, with spans cut at the block
 * edge and the cavity of a continued span repeated at the top of the next one.
 */
function displayRows(
  table: Table,
  endProtection?: ConnectorEndProtectionTableLayout,
  rowsPerBlock = Infinity,
): DisplayRow[] {
  const columns = tableColumns(table);
  const cavityCol = columns.cavity;
  const base =
    endProtection?.rows ??
    table.rows.map((row, index) => ({
      row: index,
      cavitySpan: 1,
      terminationSpan: 1,
      termination: endProtection?.terminations?.get(index),
      cavity: cavityCol === undefined ? "" : (row[cavityCol] ?? ""),
    }));
  const cavitySpans = base.map((row) => row.cavitySpan);
  const terminationSpans = base.map((row) => row.terminationSpan);
  const cavityEnds = groupEnds(cavitySpans);
  const terminationEnds = groupEnds(terminationSpans);
  const cavityValue = (index: number): string =>
    base[index]?.cavity ?? (cavityCol === undefined ? "" : (table.rows[index]?.[cavityCol] ?? ""));
  const groupStart = (index: number, spans: readonly number[]): number => {
    let start = index;
    while (start > 0 && (spans[start] ?? 0) === 0) start--;
    return start;
  };

  return base.map((projected, index) => {
    const block = Math.floor(index / rowsPerBlock);
    const local = index % rowsPerBlock;
    const slotsLeft = Math.min(rowsPerBlock - local, base.length - index);
    const cavityStart = projected.cavitySpan > 0 || (local === 0 && index > 0);
    const terminationStart = projected.terminationSpan > 0 || (local === 0 && index > 0);
    return {
      row: projected.row,
      block,
      local,
      cavitySpan: cavityStart ? Math.min(cavityEnds[index]! - index + 1, slotsLeft) : 0,
      terminationSpan: terminationStart ? Math.min(terminationEnds[index]! - index + 1, slotsLeft) : 0,
      termination: base[groupStart(index, terminationSpans)]?.termination,
      cavity: cavityValue(groupStart(index, cavitySpans)),
    };
  });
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
  const naturalWidths = tableColumnWidths(table, t, endProtection);
  const naturalWidth = naturalWidths.reduce((a, b) => a + b, 0);
  const projections = connectorType ? connectorProjectionsSize(connectorType) : { w: 0, h: 0 };
  const minimumWidth = projections.w + (endProtection?.w ?? 0);
  const titleHeight = table.title ? ROW_H : 0;
  const headH = table.head?.length ? ROW_H : 0;
  const rows = table.rows.length;
  const blockable = isCavityTable(table) && rows > 0;

  let blocks = 1;
  let rowsPerBlock = rows;
  let blockW = Math.max(naturalWidth, minimumWidth);
  let headerWidth = projections.w + (endProtection?.w ?? 0);
  let headerHeight = projections.h;
  let protection = endProtection;

  const settle = (count: number) => {
    blockW = Math.max(naturalWidth, minimumWidth / count);
    protection = endProtection && fitTableEndProtection(endProtection, blockW * count - projections.w);
    headerWidth = projections.w + (protection?.w ?? 0);
    headerHeight = Math.max(projections.h, protection?.h ?? 0);
    rowsPerBlock = Math.floor(
      (allowedTableHeight(blockW * count) - titleHeight - headerHeight - headH) / ROW_H,
    );
    if (rowsPerBlock < 1) rowsPerBlock = 1;
  };

  if (blockable) {
    // Monotonic search: the first count whose blocks really fit the rows. Counting
    // up beats growing by the last answer, which can overshoot a narrow table.
    let found = false;
    for (let count = 1; count <= Math.min(rows, MAX_BLOCKS); count++) {
      settle(count);
      if (Math.ceil(rows / rowsPerBlock) <= count) {
        blocks = count;
        found = true;
        break;
      }
    }
    if (!found) blocks = Math.min(rows, MAX_BLOCKS);
  }
  settle(blocks);
  // Fill every block evenly: the width that made the height fit must not leave
  // the block list half empty just because the height allowed more rows than exist.
  // A table that is not a pin-out keeps all its rows in the single block it has.
  if (blockable) rowsPerBlock = Math.min(rowsPerBlock, Math.max(1, Math.ceil(rows / blocks)));
  else rowsPerBlock = rows;

  const widths =
    blockW > naturalWidth
      ? naturalWidths.map((width) => width + (blockW - naturalWidth) / naturalWidths.length)
      : naturalWidths;
  const w = blockW * blocks;
  const bodyY = titleHeight + headerHeight + headH;
  return {
    widths,
    w,
    // the tallest block decides the frame, so a shorter last one cannot clip it
    h: bodyY + rowsPerBlock * ROW_H,
    blocks,
    blockW,
    rowsPerBlock,
    titleHeight,
    headY: titleHeight + headerHeight,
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
  const { bodyY, blockW, rowsPerBlock } = cellLayout(table, connectorType, endProtection, t);
  const entries = displayRows(table, endProtection, rowsPerBlock);
  const positions = new Map(entries.map((entry) => [entry.row, entry]));
  const displayed = rows.map((row) => positions.get(row));
  if (displayed.some((entry) => !entry)) return null;
  const blocks = displayed.map((entry) => entry!.block);
  const locals = displayed.map((entry) => entry!.local);
  const firstBlock = Math.min(...blocks);
  const lastBlock = Math.max(...blocks);
  const first = Math.min(...locals);
  return {
    x: table.x + firstBlock * blockW,
    y: table.y + bodyY + first * ROW_H,
    w: (lastBlock - firstBlock + 1) * blockW,
    h: (Math.max(...locals) - first + 1) * ROW_H,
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
    blocks,
    blockW,
    rowsPerBlock,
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
    for (let block = 0; block < blocks; block++) {
      const blockX = block * blockW;
      el(
        "rect",
        {
          x: blockX,
          y: headY,
          width: blockW,
          height: ROW_H,
          fill: palette().tableHeadBg,
          stroke: palette().tableBorder,
          "stroke-width": 0.8,
        },
        g,
      );
      let x = blockX;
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
  }

  const cellHits: { x: number; y: number; w: number; r: number; c: number }[] = [];
  const blockBottom = new Array<number>(blocks).fill(bodyY);

  const projectedRows = displayRows(table, endProtection, rowsPerBlock);
  // All row-specific backgrounds and Find marks precede merged cell text.
  projectedRows.forEach(({ row, block, local }) => {
    const top = bodyY + local * ROW_H;
    const blockX = block * blockW;
    blockBottom[block] = Math.max(blockBottom[block]!, top + ROW_H);
    if (warningRows?.has(row))
      el("rect", { x: blockX, y: top, width: blockW, height: ROW_H, fill: palette().warningFill }, g);
    let x = blockX;
    widths.forEach((w, c) => {
      mark(`r:${row}:${c}`, x, top, w);
      x += w;
    });
  });

  projectedRows.forEach((projected) => {
    const { row: rowIndex, block, local } = projected;
    const row = table.rows[rowIndex]!;
    const top = bodyY + local * ROW_H;
    const blockX = block * blockW;
    let x = blockX;
    // same colour across more than two connectors: the row has to stand out
    const hasWarning = warningRows?.has(rowIndex) ?? false;
    for (let c = 0; c < widths.length; c++) {
      const w = widths[c] ?? MIN_COL;
      cellHits.push({ x, y: top, w, r: rowIndex, c });
      const span =
        c === cavityCol ? projected.cavitySpan : c === terminationCol ? projected.terminationSpan : 1;
      if (!span) {
        x += w;
        continue;
      }
      el(
        "line",
        { x1: x, y1: top, x2: x + w, y2: top, stroke: palette().tableLine, "stroke-width": "0.7" },
        g,
      );
      const raw = (c === terminationCol ? projected.termination : undefined) ?? row[c] ?? "";
      const value = c === cavityCol ? (projected.cavity ?? raw) : raw;
      const bands = c === colorCol ? colorsOf(value) : null;
      if (bands) {
        const x0 = x + 4;
        const y0 = top + 3.5;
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
          top + ((span + 1) * ROW_H) / 2 - 5,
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
          x: blockX + 1,
          y: top + 1,
          width: blockW - 2,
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
  });

  for (let block = 0; block < blocks; block++) {
    let x = block * blockW;
    for (let c = 0; c < widths.length - 1; c++) {
      x += widths[c] ?? MIN_COL;
      el(
        "line",
        {
          x1: x,
          y1: headY,
          x2: x,
          y2: blockBottom[block]!,
          stroke: palette().tableLine,
          "stroke-width": 0.7,
        },
        g,
      );
    }
  }
  // The blocks are separate copies of the table side by side.
  for (let block = 1; block < blocks; block++)
    el(
      "line",
      {
        x1: block * blockW,
        y1: 0,
        x2: block * blockW,
        y2: H,
        stroke: palette().tableBorder,
        "stroke-width": 1.2,
      },
      g,
    );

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
    for (let block = 0; block < blocks; block++) {
      let hx = block * blockW;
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
  const { widths, w, blocks, blockW, rowsPerBlock, titleHeight, headY, bodyY } = cellLayout(
    table,
    connectorType,
    endProtection,
    t,
  );
  const local = { x: point.x - table.x, y: point.y - table.y };
  if (local.x < 0 || local.x > w || local.y < 0) return null;

  const block = Math.min(blocks - 1, Math.floor(local.x / blockW));
  const x = local.x - block * blockW;
  let col = 0;
  let acc = 0;
  for (let c = 0; c < widths.length; c++) {
    acc += widths[c] ?? 0;
    if (x <= acc) {
      col = c;
      break;
    }
    col = c;
  }

  if (local.y < titleHeight) return { row: TITLE_ROW, col };
  if (local.y < headY) return null;
  if (local.y < bodyY) return { row: HEAD_ROW, col };
  const index = Math.floor((local.y - bodyY) / ROW_H);
  const row = displayRows(table, endProtection, rowsPerBlock).find(
    (entry) => entry.block === block && entry.local === index,
  )?.row;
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
  /** the clicked point, which decides the block of a repeated header */
  at?: Point,
): { x: number; y: number; w: number; h: number } | null {
  if (table.kind === "title") return null;
  const { widths, w, blocks, headY, bodyY, blockW, rowsPerBlock } = cellLayout(
    table,
    connectorType,
    endProtection,
    t,
  );
  const width = widths[col];
  if (width === undefined) return null;

  const columnOffset = (at: number): number => {
    let x = 0;
    for (let c = 0; c < at; c++) x += widths[c] ?? MIN_COL;
    return x;
  };

  if (row === TITLE_ROW) return { x: table.x, y: table.y, w, h: ROW_H };

  const entry = displayRows(table, endProtection, rowsPerBlock).find((projected) => projected.row === row);
  if (row === HEAD_ROW) {
    const block = at ? Math.min(blocks - 1, Math.max(0, Math.floor((at.x - table.x) / blockW))) : 0;
    return { x: table.x + block * blockW + columnOffset(col), y: table.y + headY, w: width, h: ROW_H };
  }
  return entry
    ? {
        x: table.x + entry.block * blockW + columnOffset(col),
        y: table.y + bodyY + entry.local * ROW_H,
        w: width,
        h: ROW_H,
      }
    : null;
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
