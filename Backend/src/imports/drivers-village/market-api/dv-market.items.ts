/**
 * One market API item: validated at the boundary, put in or out of the sync's
 * scope, and turned into the importer's ParsedRow through the SAME row parser
 * as the 1C file (parseRow) — so names, codes, units, quantities and part
 * numbers obey one set of rules. Only the price rule differs: the API's price
 * is UZS as given, never ×1000. Pure: no I/O.
 */
import { mapHeaders, parseRow } from '../drivers-village-row.parser';
import type { ImportIssue, ParsedRow } from '../drivers-village.types';
import type { ItemFitment } from './dv-market-models';

/** An API item as the sync reads it. Unknown fields are ignored. */
export interface MarketItem {
  id: string;
  /** The 1C item code ("00-00044068", "БП-01067003"): the sync's key. */
  code: string;
  /** Trimmed; '' when 1C has none. */
  article: string;
  name: string;
  unit: string;
  group: string | null;
  model: string | null;
  modelId: string | null;
  quantity: number;
  /** Null: 1C has no price for the item. */
  price: number | null;
  currency: string;
  /** When 1C last refreshed the item; null when absent or unreadable. */
  updatedAt: Date | null;
}

/**
 * Groups that are not parts: cars (new, trade-in, instalment, invest), the
 * basket and furniture. Never synced, linked or created.
 */
export const NOT_PART_GROUP = /автомобил|корзина|мебель|trade\s*-?\s*in/i;

/**
 * Groups whose stock the API's `quantity` does not count (2026-12-15: it counts
 * the main warehouse only, so VW/Skoda `sklad1` and SsangYong parts read 0).
 * The 1C file keeps these positions (owner decision 2026-12-15).
 */
export const FILE_OWNED_GROUP = /^sklad1$|ssang\s*yong/i;

/**
 * Makes the file keeps for the same reason: a stored position fitted to one of
 * them is never linked to the API, whatever group 1C files its item under.
 */
export const FILE_OWNED_MAKES: readonly string[] = [
  'Volkswagen',
  'Skoda',
  'SsangYong',
];

/** Currencies that mean UZS. 1C writes "сум"; some items have none. */
const UZS = new Set(['', 'сум', 'сўм', 'uzs']);

export type ItemScope = 'part' | 'not_a_part' | 'file_owned';

export function itemScope(item: Pick<MarketItem, 'group'>): ItemScope {
  const group = item.group ?? '';
  if (NOT_PART_GROUP.test(group)) return 'not_a_part';
  if (FILE_OWNED_GROUP.test(group)) return 'file_owned';
  return 'part';
}

export type ItemValidation =
  | { ok: true; item: MarketItem }
  | { ok: false; id: string | null; code: string | null; reason: string };

const text = (v: unknown): string | null => (typeof v === 'string' ? v : null);

/** The boundary check of one raw item. */
export function validateItem(raw: unknown): ItemValidation {
  if (!raw || typeof raw !== 'object')
    return { ok: false, id: null, code: null, reason: 'not an object' };
  const r = raw as Record<string, unknown>;
  const id = text(r.id)?.trim() || null;
  const code = text(r.code)?.trim() || null;
  const bad = (reason: string): ItemValidation => ({
    ok: false,
    id,
    code,
    reason,
  });
  if (!id) return bad('no id');
  if (!code) return bad('no 1C code');
  if (code.length > 64) return bad('1C code longer than 64 characters');
  if (typeof r.quantity !== 'number' || !Number.isFinite(r.quantity))
    return bad('quantity is not a number');
  if (
    r.price !== null &&
    r.price !== undefined &&
    (typeof r.price !== 'number' || !Number.isFinite(r.price))
  )
    return bad('price is not a number');
  const currency = (text(r.currency) ?? '').trim();
  if (!UZS.has(currency.toLowerCase()))
    return bad(`currency "${currency}" is not UZS`);
  return {
    ok: true,
    item: {
      id,
      code,
      article: (text(r.article) ?? '').trim(),
      name: text(r.name) ?? '',
      unit: text(r.unit) ?? '',
      group: text(r.group)?.trim() || null,
      model: text(r.model)?.trim() || null,
      modelId: text(r.modelId)?.trim() || null,
      quantity: r.quantity,
      price: typeof r.price === 'number' ? r.price : null,
      currency,
      updatedAt: readDate(text(r.updatedAt)),
    },
  };
}

function readDate(value: string | null): Date | null {
  if (!value) return null;
  const at = new Date(value);
  return Number.isNaN(at.getTime()) ? null : at;
}

/** The quantity the sync writes: whole units, never negative. */
export function itemQuantity(item: Pick<MarketItem, 'quantity'>): number {
  return item.quantity <= 0 ? 0 : Math.floor(round3(item.quantity));
}

/**
 * The item's price as an exact decimal string. A binary float the API sends
 * (12345.67 → 12345.670000000002) is read back to its 2-decimal value only
 * when that is what it represents; a real third decimal is kept, and refused
 * by the price rule rather than rounded.
 */
export function priceCell(price: number): string {
  const cents = Math.round(price * 100);
  if (Math.abs(price * 100 - cents) < 1e-6) return (cents / 100).toFixed(2);
  return String(price);
}

const round3 = (n: number) => Math.round(n * 1000) / 1000;

const HEADERS = mapHeaders([
  'code_1c',
  'name',
  'quantity',
  'unit',
  'price',
  'vehicle_make',
  'vehicle_model',
]);

/**
 * The item as a row of the importer, stored under `sourceCode` (the position's
 * code_1c: the article, or `_`+1C code). `fallbackPrice` stands in for an item
 * without a price — the stored price, so that only the quantity syncs.
 * `fitment` (dv-market-models) — for a create only: a mapped model becomes the
 * row's vehicle cells, resolved by the file's vehicle mapper; anything else
 * leaves the row without vehicles, reported.
 */
export function itemRow(
  item: MarketItem,
  line: number,
  sourceCode: string,
  fallbackPrice: string | null = null,
  fitment: ItemFitment = { kind: 'none' },
): { row: ParsedRow | null; issues: ImportIssue[] } {
  const issues: ImportIssue[] = [];
  const warn = (code: string, field: string, message: string) =>
    issues.push({
      line,
      code1c: sourceCode,
      kind: 'data',
      severity: 'warning',
      code,
      field,
      message,
    });
  if (item.quantity < 0)
    warn(
      'negative_quantity',
      'quantity',
      `1C reports ${item.quantity}: synced as 0`,
    );
  if (item.price === null && fallbackPrice !== null)
    warn(
      'no_price_kept',
      'price',
      'the item has no price in 1C: the stored price is kept, only the quantity syncs',
    );
  const price =
    item.price !== null ? priceCell(item.price) : (fallbackPrice ?? '');
  if (fitment.kind === 'unknown')
    warn(
      'unknown_1c_model',
      'vehicleModel',
      `1C model "${fitment.model ?? ''}" (${fitment.modelId}) is not in the 1C model table: created without vehicles`,
    );
  if (fitment.kind === 'declined')
    warn(
      'model_not_mapped',
      'vehicleModel',
      `1C model "${item.model ?? ''}" has no vehicle by decision (${fitment.reason}): created without vehicles`,
    );
  const [make, model] =
    fitment.kind === 'mapped' ? [fitment.make, fitment.model] : ['', ''];
  const quantity = item.quantity <= 0 ? '0' : round3(item.quantity).toFixed(3);
  const parsed = parseRow(
    [sourceCode, item.name, quantity, item.unit, price, make, model],
    line,
    HEADERS,
    'decimal-comma',
    'exact',
  );
  return { row: parsed.row, issues: [...issues, ...parsed.issues] };
}
