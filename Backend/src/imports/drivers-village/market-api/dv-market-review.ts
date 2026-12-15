/**
 * Manual linking of the positions the market API sync will not guess
 * (dv-market.linker): most are one file position that 1C holds as several
 * items with the same article. A person picks the item; nothing else here
 * decides. Pure: no I/O.
 *
 *   sync dry run ──► reviewRows ──► reviewCsv (a person writes 1 in `link`)
 *     ──► readReviewCsv ──► planManualLinks ──► (item re-read from the API)
 *     ──► StockSync writes carrying only `link`
 *
 * A link changes no price, quantity or card: the next sync run writes them.
 */
import type { SourceIndexEntry } from '../drivers-village.store';
import type { ExistingPosition, StockSync } from '../drivers-village.types';
import { decodeSource, detectDelimiter, parseDelimited } from '../tsv-reader';
import type { MarketSyncReport } from './dv-market.report';
import { itemQuantity, itemScope, type MarketItem } from './dv-market.items';

/** The review file's columns, in order. A person fills in `link` only. */
export const REVIEW_COLUMNS = [
  'link',
  'stock_id',
  'source_code',
  'position_title',
  'position_price',
  'position_qty',
  'position_photos',
  'item_code',
  'item_id',
  'item_article',
  'item_name',
  'item_price',
  'item_qty',
  'item_group',
  'suggested',
  'reason',
] as const;

type Column = (typeof REVIEW_COLUMNS)[number];
export type ReviewRow = Record<Column, string>;

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * One row per (position, item it may be), grouped by position. `suggested`
 * marks the one item whose name is exactly the position's title — only when
 * exactly one item of the position has it. Never pre-filled in `link`.
 * Items with the position's article in a group the 1C file keeps (`sklad1`,
 * SsangYong) follow as context, reason `file_owned_group`: a file position
 * whose article is also such an item may well be that item, and then stays
 * with the file. Marking one is refused on apply. Cars are never listed.
 */
export function reviewRows(
  report: MarketSyncReport,
  items: Map<string, MarketItem>,
  positions: Map<string, ExistingPosition>,
): ReviewRow[] {
  const byPosition = new Map<string, { item: MarketItem; reason: string }[]>();
  for (const r of report.rows) {
    if (!r.skip || !r.candidates) continue;
    const item = items.get(r.itemCode);
    if (!item) continue;
    for (const code of r.candidates) {
      const list = byPosition.get(code) ?? [];
      list.push({ item, reason: r.skip });
      byPosition.set(code, list);
    }
  }
  const byArticle = new Map<string, MarketItem[]>();
  for (const item of items.values())
    if (item.article)
      byArticle.set(item.article, [
        ...(byArticle.get(item.article) ?? []),
        item,
      ]);
  const out: ReviewRow[] = [];
  for (const code of [...byPosition.keys()].sort()) {
    const p = positions.get(code);
    if (!p) continue;
    const list = byPosition.get(code)!;
    const named = list.filter((c) => norm(c.item.name) === norm(p.title));
    const context = (byArticle.get(code) ?? [])
      .filter(
        (item) =>
          itemScope(item) === 'file_owned' &&
          !list.some((c) => c.item === item),
      )
      .map((item) => ({ item, reason: 'file_owned_group' }));
    for (const { item, reason } of [...list, ...context])
      out.push({
        link: '',
        stock_id: String(p.stockId),
        source_code: code,
        position_title: p.title,
        position_price: p.priceUzs,
        position_qty: String(p.quantity),
        position_photos: String(p.imageCount),
        item_code: item.code,
        item_id: item.id,
        item_article: item.article,
        item_name: item.name,
        item_price: item.price === null ? '' : String(item.price),
        item_qty: String(itemQuantity(item)),
        item_group: item.group ?? '',
        suggested: named.length === 1 && named[0].item === item ? '1' : '',
        reason,
      });
  }
  return out;
}

/** `;`-separated UTF-8 with BOM: opens as columns in Excel (ru). */
export function reviewCsv(rows: ReviewRow[]): string {
  const lines = [REVIEW_COLUMNS.join(';')];
  for (const r of rows)
    lines.push(REVIEW_COLUMNS.map((c) => cell(r[c])).join(';'));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

function cell(value: string): string {
  // Neutralize spreadsheet formula injection, then quote per RFC 4180.
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return /[";\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** A pair a person marked: link `sourceCode` to 1C item `itemCode`. */
export interface ChosenLink {
  line: number;
  /** The key: Excel never mangles it (it can turn an article into 4.8E+12). */
  stockId: number;
  /** As the file shows it; for messages only. */
  sourceCode: string;
  itemCode: string;
  itemId: string;
}

export type ReadReview =
  | { ok: true; chosen: ChosenLink[]; errors: string[] }
  | { ok: false; reason: string };

const REQUIRED: Column[] = ['link', 'stock_id', 'item_code', 'item_id'];

/**
 * The marked rows of a review file, also after Excel re-saved it (";" or tab,
 * UTF-8 or Windows-1251). `link` = 1 marks a row; anything else is ignored.
 */
export function readReviewCsv(bytes: Uint8Array): ReadReview {
  let text: string;
  try {
    text = decodeSource(bytes).text;
  } catch (error) {
    return { ok: false, reason: (error as Error).message };
  }
  const isHeader = (cells: string[]) => {
    const names = cells.map((c) => c.trim().toLowerCase());
    return REQUIRED.every((c) => names.includes(c));
  };
  const delimiter = detectDelimiter(text, isHeader);
  if (!delimiter.ok)
    return {
      ok: false,
      reason: `not a review file: the header needs ${REQUIRED.join(', ')} (${delimiter.reason})`,
    };
  const [header, ...records] = parseDelimited(text, delimiter.delimiter);
  // A single delimiter is taken without the header check: check it here.
  if (!header || !isHeader(header.cells))
    return {
      ok: false,
      reason: `not a review file: the header needs ${REQUIRED.join(', ')}`,
    };
  const col = new Map(header.cells.map((c, i) => [c.trim().toLowerCase(), i]));
  const get = (cells: string[], c: Column) =>
    (cells[col.get(c)!] ?? '').trim().replace(/^'(?=[=+\-@])/, '');
  const chosen: ChosenLink[] = [];
  const errors: string[] = [];
  for (const r of records) {
    const mark = get(r.cells, 'link');
    if (mark === '') continue;
    if (mark !== '1') {
      errors.push(`line ${r.line}: link must be 1 or empty, not "${mark}"`);
      continue;
    }
    const stockId = Number(get(r.cells, 'stock_id'));
    const sourceCode = get(r.cells, 'source_code');
    const itemCode = get(r.cells, 'item_code');
    const itemId = get(r.cells, 'item_id');
    if (
      !Number.isSafeInteger(stockId) ||
      stockId <= 0 ||
      !itemCode ||
      !itemId
    ) {
      errors.push(
        `line ${r.line}: stock_id, item_code and item_id are required`,
      );
      continue;
    }
    chosen.push({ line: r.line, stockId, sourceCode, itemCode, itemId });
  }
  return { ok: true, chosen, errors };
}

export interface LinkPlan {
  /** Links to write (each a StockSync carrying only `link`). */
  writes: StockSync[];
  /** Already linked exactly so: nothing to do. */
  unchanged: ChosenLink[];
  /** Refused, with the reason; nothing of these is written. */
  refused: { link: ChosenLink; reason: string }[];
}

/**
 * Check the marked pairs against the stored positions: one item per position
 * and one position per item, the position exists and is not another item's,
 * the item is not linked elsewhere. A refused pair is never partly written.
 */
export function planManualLinks(
  chosen: ChosenLink[],
  index: SourceIndexEntry[],
): LinkPlan {
  const plan: LinkPlan = { writes: [], unchanged: [], refused: [] };
  const byStock = new Map(index.map((e) => [e.stockId, e]));
  const byItem = new Map(
    index.filter((e) => e.itemCode).map((e) => [e.itemCode!, e]),
  );
  const count = <K>(key: (c: ChosenLink) => K) => {
    const m = new Map<K, number>();
    for (const c of chosen) m.set(key(c), (m.get(key(c)) ?? 0) + 1);
    return m;
  };
  const perStock = count((c) => c.stockId);
  const perItem = count((c) => c.itemCode);
  for (const link of chosen) {
    const refuse = (reason: string) => plan.refused.push({ link, reason });
    const entry = byStock.get(link.stockId);
    const name = entry?.sourceCode ?? `stock ${link.stockId}`;
    if ((perStock.get(link.stockId) ?? 0) > 1) {
      refuse(`position ${name} is marked for more than one item`);
    } else if ((perItem.get(link.itemCode) ?? 0) > 1) {
      refuse(`1C item ${link.itemCode} is marked for more than one position`);
    } else if (!entry) {
      refuse(`no Driver's Village position with stock_id ${link.stockId}`);
    } else if (entry.itemCode === link.itemCode) {
      plan.unchanged.push(link);
    } else if (entry.itemCode !== null) {
      refuse(`position ${name} is linked to 1C item ${entry.itemCode} already`);
    } else if (byItem.has(link.itemCode)) {
      refuse(
        `1C item ${link.itemCode} is linked to position ${byItem.get(link.itemCode)!.sourceCode} already`,
      );
    } else {
      plan.writes.push({
        kind: 'sync',
        code1c: entry.sourceCode,
        stockId: entry.stockId,
        priceUzs: null,
        quantity: null,
        link: link.itemCode,
      });
    }
  }
  return plan;
}

/**
 * Why the item 1C returns for `link.itemId` may not be linked, or null: it
 * must still be that 1C code and a part the sync reads (not a car, not a
 * group the 1C file keeps).
 */
export function itemRefusal(
  link: ChosenLink,
  item: MarketItem | null,
): string | null {
  if (!item) return `1C has no item ${link.itemId} any more`;
  if (item.code !== link.itemCode)
    return `1C item ${link.itemId} now has code ${item.code}, not ${link.itemCode}`;
  const scope = itemScope(item);
  if (scope !== 'part')
    return `1C item ${link.itemCode} is in group "${item.group}", which the API sync does not read`;
  return null;
}
