/**
 * Positions the market API owns whose 1C item is gone from the list: they are
 * zeroed (owner decision 2026-12-15). Pure: no I/O.
 *
 * Only after a complete, consistent read (dv-market.client refuses anything
 * else), only positions linked to the API (stocks.source_item_code), and only
 * when the 1C code is absent from the WHOLE list — an item that is still there
 * but fails the boundary check or moved to another group is not "gone".
 * Zeroing writes the quantity alone (0); price, card and link stay, so the
 * position comes back by itself when 1C lists the item again.
 *
 * A guard holds every zeroing back when more positions would go out of stock
 * than VANISHED_GUARD allows: a list missing that much is more likely a 1C
 * problem than a sell-out. A person checks and raises the limit for one run.
 */
import type { SourceIndexEntry } from '../drivers-village.store';
import type {
  ExistingPosition,
  ImportIssue,
  ParsedRow,
  StockUnit,
} from '../drivers-village.types';

/** At most max(minimum, share × linked positions) zeroings per run. */
export const VANISHED_GUARD = { minimum: 20, share: 0.02 } as const;

/** How many positions one run may take out of stock. */
export function vanishedAllowance(linked: number, override?: number): number {
  if (override !== undefined) return override;
  return Math.max(
    VANISHED_GUARD.minimum,
    Math.floor(linked * VANISHED_GUARD.share),
  );
}

/** The 1C code of every raw item of the list, valid or not. */
export function listedCodes(rawItems: unknown[]): Set<string> {
  const codes = new Set<string>();
  for (const raw of rawItems) {
    const code =
      raw && typeof raw === 'object' ? (raw as { code?: unknown }).code : null;
    if (typeof code === 'string' && code.trim()) codes.add(code.trim());
  }
  return codes;
}

/** Linked positions whose 1C code the list no longer holds. */
export function vanishedLinks(
  index: SourceIndexEntry[],
  listed: Set<string>,
): SourceIndexEntry[] {
  return index.filter((e) => e.itemCode !== null && !listed.has(e.itemCode));
}

/**
 * The row the sync plans for a vanished position: its stored price (no price
 * change) and a quantity of 0. Everything else is never written by a sync.
 */
export function zeroRow(p: ExistingPosition, line: number): ParsedRow {
  return {
    line,
    code1c: p.sourceCode,
    name: p.title,
    priceUzs: p.priceUzs,
    sourcePrice: p.priceUzs,
    priceScaled: false,
    quantity: 0,
    unit: (p.unit === 'L' ? 'L' : 'PCS') satisfies StockUnit,
    sourceUnit: p.unit ?? '',
    gmNumber: null,
    sourcePartNumber: p.sourcePartNumber ?? p.sourceCode,
    oemNumbers: [],
    vehicle: { kind: 'none' },
    vehicleMappings: [],
  };
}

/** The issue a vanished row that changes stock carries. */
export function goneIssue(
  row: {
    line: number;
    itemCode: string;
    code1c: string | null;
    quantity?: { from: number | null; to: number | null };
  },
  held: boolean,
): ImportIssue {
  return {
    line: row.line,
    code1c: row.itemCode,
    kind: 'data',
    severity: 'warning',
    code: held ? 'item_gone_held_by_guard' : 'item_gone_zeroed',
    field: 'quantity',
    message: held
      ? `1C item ${row.itemCode} is gone from the list; position ${row.code1c} keeps ${row.quantity?.from} — the vanished guard held all zeroings back`
      : `1C item ${row.itemCode} is gone from the list; position ${row.code1c} goes from ${row.quantity?.from} to 0`,
  };
}
