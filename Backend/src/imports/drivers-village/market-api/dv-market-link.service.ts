/**
 * Manual links to the market API (see dv-market-review.ts): the review file of
 * the positions the sync leaves to a person, and the application of the pairs
 * a person marked in it.
 *
 * Applying writes stocks.source_item_code only, in ONE transaction: every
 * accepted pair or none. Each pair is checked against the database (one item
 * per position and back, nothing linked twice) and its item is read again
 * from the API by id, so a stale file or a typo is refused, never written.
 * Dry run by default; no price, quantity or card changes — the next sync run
 * writes them.
 */
import { DRIVERS_VILLAGE_CATALOG_SELLER_ID } from '../drivers-village.constants';
import { checkEnvironment } from '../drivers-village-environment';
import type { DriversVillageStore } from '../drivers-village.store';
import type { ImportIssue, StockSync } from '../drivers-village.types';
import type { MarketSnapshot } from './dv-market.client';
import { validateItem, type MarketItem } from './dv-market.items';
import type { MarketSyncReport } from './dv-market.report';
import {
  itemRefusal,
  planManualLinks,
  readReviewCsv,
  reviewRows,
  type ChosenLink,
  type ReviewRow,
} from './dv-market-review';

export interface LinkReport {
  mode: 'dry-run' | 'import';
  environment: ImportIssue[];
  /** Marked rows read from the file. */
  marked: number;
  /** Rows of the file that could not be read (nothing of them is used). */
  fileErrors: string[];
  toLink: { stockId: number; sourceCode: string; itemCode: string }[];
  unchanged: ChosenLink[];
  refused: { link: ChosenLink; reason: string }[];
  written: number | null;
  aborted: boolean;
  abortReason: string | null;
}

export class DriversVillageMarketLinkService {
  constructor(
    private readonly store: DriversVillageStore,
    /** GET /autoparts/{id}: the raw item, or null when 1C has none. */
    private readonly lookup: (itemId: string) => Promise<unknown>,
    private readonly log: (message: string) => void = () => undefined,
  ) {}

  /** The review rows of a sync dry run over `snapshot`. Read-only. */
  async review(
    report: MarketSyncReport,
    snapshot: MarketSnapshot,
  ): Promise<ReviewRow[]> {
    const sellerId = report.environment.linkedSellerId;
    if (sellerId === null) return [];
    const codes = [
      ...new Set(report.rows.flatMap((r) => (r.skip && r.candidates) || [])),
    ];
    const items = new Map<string, MarketItem>();
    for (const raw of snapshot.items) {
      const v = validateItem(raw);
      if (v.ok) items.set(v.item.code, v.item);
    }
    const positions = await this.store.loadPositions(sellerId, codes);
    return reviewRows(report, items, positions);
  }

  async apply(
    bytes: Uint8Array,
    options: { dryRun: boolean; catalogSellerId?: string },
  ): Promise<LinkReport> {
    const report: LinkReport = {
      mode: options.dryRun ? 'dry-run' : 'import',
      environment: [],
      marked: 0,
      fileErrors: [],
      toLink: [],
      unchanged: [],
      refused: [],
      written: null,
      aborted: false,
      abortReason: null,
    };
    const abort = (reason: string) => {
      report.aborted = true;
      report.abortReason = reason;
      return report;
    };
    const read = readReviewCsv(bytes);
    if (!read.ok) return abort(read.reason);
    report.marked = read.chosen.length;
    report.fileErrors = read.errors;

    const env = await checkEnvironment(
      this.store,
      options.catalogSellerId ?? DRIVERS_VILLAGE_CATALOG_SELLER_ID,
    );
    report.environment = env.issues;
    if (!env.linked || env.issues.some((i) => i.severity === 'error'))
      return abort(
        `Setup error — nothing was written: ${env.issues.map((i) => i.message).join(' ')}`,
      );
    const plan = planManualLinks(
      read.chosen,
      await this.store.loadSourceIndex(env.linked.id),
    );
    report.unchanged = plan.unchanged;
    report.refused = plan.refused;

    // Every item is read again: still that code, still a part the sync reads.
    const byStock = new Map(read.chosen.map((c) => [c.stockId, c]));
    const writes: StockSync[] = [];
    for (const w of plan.writes) {
      const link = byStock.get(w.stockId)!;
      const raw = await this.lookup(link.itemId);
      const v = raw === null ? null : validateItem(raw);
      if (v && !v.ok) {
        report.refused.push({ link, reason: `1C item: ${v.reason}` });
        continue;
      }
      const reason = itemRefusal(link, v ? v.item : null);
      if (reason) report.refused.push({ link, reason });
      else writes.push(w);
    }
    report.toLink = writes.map((w) => ({
      stockId: w.stockId,
      sourceCode: w.code1c,
      itemCode: w.link!,
    }));
    if (options.dryRun || writes.length === 0) return report;

    const written = await this.store.applyBatch(env.linked.id, writes);
    report.written = written.length;
    this.log(`linked ${written.length} position(s)`);
    return report;
  }
}
