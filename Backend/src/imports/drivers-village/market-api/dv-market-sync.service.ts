/**
 * Driver's Village price/stock sync from the 1C market API.
 *
 *   API snapshot (dv-market.client) ──► validate + scope ──► link by 1C code
 *     ──► plan against the DB ──► (dry run: report) / (import: the same
 *     batched writes and projection as the file import — drivers-village-writer)
 *
 * The API is the owner of what it is linked to (owner decision 2026-12-15): a
 * linked position's price and quantity come from here only, and the file
 * import leaves them alone. The file keeps everything the API does not own —
 * the groups and makes whose stock the API does not count (dv-market.items).
 *
 * Guarantees, on top of the file import's (drivers-village-import.service):
 *   • The key is the 1C item code. A stored position is linked to it once
 *     (dv-market.linker); anything that is not exactly one position is left
 *     out and reported, never guessed.
 *   • A linked position gets its price and quantity only — never its name,
 *     numbers, unit, vehicles, category or photos. The price is UZS as 1C
 *     gives it (no ×1000); a fraction of a unit is rounded down, a negative
 *     count is 0. An item without a price keeps the stored price.
 *   • A new item is created only when it is in stock, unclassified, under its
 *     article or `_`+1C code, with the vehicle the 1C model table gives its
 *     model GUID (dv-market-models) — or none, reported.
 *   • Cars, the basket and furniture are never read as parts.
 *   • Dry run: every read and plan step runs; no write method is called.
 *   • A linked position whose 1C item is gone from the whole list is zeroed
 *     (dv-market-vanished.ts), unless the guard holds them all back.
 *   • Nothing is ever sent to 1C.
 */
import {
  DRIVERS_VILLAGE_CATALOG_SELLER_ID,
  IMPORT_LIMITS,
} from '../drivers-village.constants';
import { checkEnvironment } from '../drivers-village-environment';
import type { StockProjector } from '../drivers-village-import.service';
import {
  buildCreate,
  findFitsNotInReference,
  planProjectionRepair,
  planStockSync,
  vehicleLinks,
} from '../drivers-village.planner';
import type {
  DriversVillageStore,
  SourceIndexEntry,
} from '../drivers-village.store';
import type {
  ExistingPosition,
  ParsedRow,
  RowPlan,
  VehicleLinks,
} from '../drivers-village.types';
import { writePlans } from '../drivers-village-writer';
import type { MarketSnapshot } from './dv-market.client';
import {
  FILE_OWNED_MAKES,
  itemQuantity,
  itemRow,
  itemScope,
  validateItem,
  type MarketItem,
} from './dv-market.items';
import { resolveLinks, type LinkDecision } from './dv-market.linker';
import { itemFitment, unknownModels } from './dv-market-models';
import {
  goneIssue,
  listedCodes,
  vanishedAllowance,
  vanishedLinks,
  zeroRow,
} from './dv-market-vanished';
import {
  emptyMarketReport,
  type MarketRowReport,
  type MarketSkip,
  type MarketSyncReport,
} from './dv-market.report';

export interface MarketSyncOptions {
  dryRun: boolean;
  /** The API host, for the report. */
  source: string;
  /** Defaults to 'drivers-village'. Only tests pass anything else. */
  catalogSellerId?: string;
  batchSize?: number;
  /**
   * Overrides the vanished guard for this run (dv-market-vanished.ts): how
   * many linked positions may go out of stock. For after a person checked.
   */
  maxVanished?: number;
}

export class DriversVillageMarketSyncService {
  constructor(
    private readonly store: DriversVillageStore,
    private readonly projector: StockProjector,
    private readonly log: (message: string) => void = () => undefined,
  ) {}

  async run(
    snapshot: MarketSnapshot,
    options: MarketSyncOptions,
  ): Promise<MarketSyncReport> {
    const startedAt = new Date();
    const catalogSellerId =
      options.catalogSellerId ?? DRIVERS_VILLAGE_CATALOG_SELLER_ID;
    const report = emptyMarketReport(
      options.dryRun,
      options.source,
      catalogSellerId,
      startedAt,
    );
    const finish = () => {
      const finishedAt = new Date();
      report.meta.finishedAt = finishedAt.toISOString();
      report.meta.durationMs = finishedAt.getTime() - startedAt.getTime();
      return report;
    };
    report.meta.fetchedAt = snapshot.fetchedAt.toISOString();
    report.meta.pages = snapshot.pages;

    // ── 1. Validate and scope ────────────────────────────────────────────────
    const valid: { item: MarketItem; line: number }[] = [];
    snapshot.items.forEach((raw, i) => {
      const v = validateItem(raw);
      if (v.ok) valid.push({ item: v.item, line: i + 1 });
      else
        report.invalidItems.push({ id: v.id, code: v.code, reason: v.reason });
    });
    const s = report.summary;
    s.items = snapshot.items.length;
    s.invalidItems = report.invalidItems.length;
    report.groups = groupSummary(valid.map((v) => v.item));
    const inScope = valid.filter((v) => itemScope(v.item) === 'part');
    s.notParts = valid.filter((v) => itemScope(v.item) === 'not_a_part').length;
    s.fileOwnedGroup = valid.filter(
      (v) => itemScope(v.item) === 'file_owned',
    ).length;
    s.partsInScope = inScope.length;
    report.unknownModels = unknownModels(inScope.map((v) => v.item));
    // A count can only include a sale made before 1C refreshed the item.
    const snapshotAt =
      earliest(valid.map((v) => v.item.updatedAt)) ?? snapshot.fetchedAt;
    report.meta.snapshotAt = snapshotAt.toISOString();

    // ── 2. Environment and link ──────────────────────────────────────────────
    const env = await checkEnvironment(this.store, catalogSellerId);
    const { catalogSeller, linked } = env;
    report.environment = {
      catalogSeller,
      linkedSellerId: linked?.id ?? null,
      linkedSellerStatus: linked?.status ?? null,
      linkedSellerType: linked?.sellerType ?? null,
      issues: env.issues,
    };
    const index: SourceIndexEntry[] = linked
      ? await this.store.loadSourceIndex(linked.id)
      : [];
    const decisions = resolveLinks(
      inScope.map((v) => v.item),
      valid.map((v) => v.item),
      index,
    );
    const stored = linked
      ? await this.store.loadPositions(
          linked.id,
          decisions.flatMap((d) =>
            d.kind === 'link' || d.kind === 'linked' ? [d.sourceCode] : [],
          ),
        )
      : new Map<string, ExistingPosition>();

    // ── 3. Plan ──────────────────────────────────────────────────────────────
    const plans: RowPlan[] = [];
    const rows = new Map<number, MarketRowReport>();
    const creates: { row: ParsedRow; links: VehicleLinks }[] = [];
    inScope.forEach(({ item, line }, i) => {
      const planned = this.plan(item, line, decisions[i], stored);
      if (!planned) {
        s.skipped.not_in_stock += 1;
        return;
      }
      rows.set(line, planned.row);
      if (planned.plan) plans.push(planned.plan);
      if (planned.links && planned.plan)
        creates.push({ row: planned.plan.row, links: planned.links });
    });
    // Fitment is written for new positions only: check those against the
    // buyer vehicle reference, as the file import does.
    if (creates.length) {
      const fitCheck = findFitsNotInReference(
        creates,
        await this.store.loadVehicleReference(),
      );
      for (const issue of fitCheck.issues)
        rows.get(issue.line!)?.issues.push(issue);
    }
    report.rows = [...rows.values()];
    for (const r of report.rows) {
      if (r.skip) s.skipped[r.skip] += 1;
      else if (r.outcome === 'rejected') s.rejected += 1;
      else if (r.outcome === 'create') s.toCreate += 1;
      else if (r.outcome === 'update') s.toUpdate += 1;
      else s.unchanged += 1;
      if (!r.skip && r.outcome !== 'rejected') {
        if (r.link === 'linked') s.alreadyLinked += 1;
        if (r.link === 'article') s.toLinkByArticle += 1;
        if (r.link === 'code') s.toLinkByCode += 1;
      }
      if (r.changes.includes('price')) s.withPriceChange += 1;
      if (r.changes.includes('quantity')) s.withQuantityChange += 1;
    }

    // ── 3b. Gone from the list ───────────────────────────────────────────────
    const gone = vanishedLinks(index, listedCodes(snapshot.items));
    const gonePositions =
      linked && gone.length
        ? await this.store.loadPositions(
            linked.id,
            gone.map((e) => e.sourceCode),
          )
        : new Map<string, ExistingPosition>();
    const zeroing: { row: MarketRowReport; plan: RowPlan }[] = [];
    let line = snapshot.items.length;
    for (const entry of gone) {
      const prev = gonePositions.get(entry.sourceCode);
      if (!prev) continue;
      line += 1;
      const r = zeroRow(prev, line);
      const { changes, write } = planStockSync(r, prev);
      zeroing.push({
        row: {
          line,
          code1c: prev.sourceCode,
          outcome: write ? 'update' : 'unchanged',
          changes,
          issues: [],
          itemId: '',
          itemCode: entry.itemCode!,
          article: '',
          name: prev.title,
          group: null,
          model: null,
          link: 'linked',
          vanished: true,
          quantity: { from: prev.quantity, to: 0 },
        },
        plan: {
          row: r,
          action: write ? 'update' : 'unchanged',
          write,
          changes,
          existing: prev,
          repair: planProjectionRepair(r, prev, {
            price: false,
            quantity: changes.includes('quantity'),
          }),
        },
      });
    }
    const v = s.vanished;
    v.gone = gone.length;
    v.toZero = zeroing.filter((z) => z.plan.write).length;
    v.allowed = vanishedAllowance(
      index.filter((e) => e.itemCode !== null).length,
      options.maxVanished,
    );
    v.guardTripped = v.toZero > v.allowed;
    for (const z of zeroing) {
      if (z.plan.write) z.row.issues.push(goneIssue(z.row, v.guardTripped));
      if (v.guardTripped && z.plan.write) {
        z.row.outcome = 'unchanged';
        z.row.changes = [];
        z.row.heldByGuard = true;
        continue;
      }
      rows.set(z.row.line, z.row);
      plans.push(z.plan);
    }
    report.rows.push(...zeroing.map((z) => z.row));

    if (options.dryRun) return finish();

    // ── 4. Write ─────────────────────────────────────────────────────────────
    const setupErrors = env.issues.filter((i) => i.severity === 'error');
    if (!catalogSeller || !linked || setupErrors.length > 0) {
      report.meta.aborted = true;
      report.meta.abortReason = `Setup error — nothing was written: ${setupErrors.map((i) => i.message).join(' ')}`;
      return finish();
    }
    await writePlans(
      { store: this.store, projector: this.projector, log: this.log },
      report,
      plans,
      linked.id,
      rows,
      options.batchSize ?? IMPORT_LIMITS.batchSize,
      { at: snapshotAt, ref: `1C market API (${options.source})` },
    );
    return finish();
  }

  /** One item in scope; null for a new item out of stock (counted only). */
  private plan(
    item: MarketItem,
    line: number,
    decision: LinkDecision,
    stored: Map<string, ExistingPosition>,
  ): {
    row: MarketRowReport;
    plan: RowPlan | null;
    links?: VehicleLinks;
  } | null {
    const row: MarketRowReport = {
      line,
      code1c: decision.kind === 'skip' ? null : decision.sourceCode,
      outcome: 'unchanged',
      changes: [],
      issues: [],
      itemId: item.id,
      itemCode: item.code,
      article: item.article,
      name: item.name,
      group: item.group,
      model: item.model,
    };
    const skip = (reason: MarketSkip, detail: string) => {
      row.skip = reason;
      row.skipDetail = detail;
      return { row, plan: null };
    };
    if (decision.kind === 'skip') {
      if (decision.candidates.length) row.candidates = decision.candidates;
      return skip(decision.reason, decision.detail);
    }

    if (decision.kind === 'create') {
      if (itemQuantity(item) <= 0) return null;
      if (item.price === null)
        return skip('no_price', 'a new item without a price in 1C');
      row.link = 'new';
      const parsed = itemRow(
        item,
        line,
        decision.sourceCode,
        null,
        itemFitment(item),
      );
      row.issues = parsed.issues;
      if (!parsed.row) {
        row.outcome = 'rejected';
        return { row, plan: null };
      }
      const links = vehicleLinks([parsed.row]);
      row.outcome = 'create';
      row.price = trace(parsed.row, null);
      row.quantity = { from: null, to: parsed.row.quantity };
      row.partNumber = { from: null, to: parsed.row.sourcePartNumber };
      row.vehicles = [
        ...links.models.map((m) => `${m.make}|${m.model}`),
        ...links.makes.map((m) => `${m}|*`),
      ];
      return {
        row,
        links,
        plan: {
          row: parsed.row,
          action: 'create',
          write: { ...buildCreate(parsed.row, links), itemCode: item.code },
          changes: [],
          existing: null,
        },
      };
    }

    const prev = stored.get(decision.sourceCode);
    if (!prev)
      return skip(
        'ambiguous_position',
        `position ${decision.sourceCode} was not found when planning — run again`,
      );
    row.link = decision.kind === 'linked' ? 'linked' : decision.via;
    if (decision.kind === 'link') {
      const make = fileOwnedMake(prev);
      if (make)
        return skip(
          'file_owned_make',
          `position ${prev.sourceCode} is fitted to ${make}, which the 1C file keeps`,
        );
    }
    const parsed = itemRow(item, line, decision.sourceCode, prev.priceUzs);
    row.issues = parsed.issues;
    if (!parsed.row) {
      row.outcome = 'rejected';
      return { row, plan: null };
    }
    const r = parsed.row;
    row.price = trace(r, prev.priceUzs);
    row.quantity = { from: prev.quantity, to: r.quantity };
    const { changes, write } = planStockSync(r, prev);
    const repair = planProjectionRepair(r, prev, {
      price: changes.includes('price'),
      quantity: changes.includes('quantity'),
    });
    const link = decision.kind === 'link' ? item.code : undefined;
    const sync =
      write || link
        ? {
            ...(write ?? {
              kind: 'sync' as const,
              code1c: r.code1c,
              stockId: prev.stockId,
              priceUzs: null,
              quantity: null,
            }),
            ...(link ? { link } : {}),
          }
        : null;
    row.outcome = sync ? 'update' : 'unchanged';
    row.changes = changes;
    return {
      row,
      plan: {
        row: r,
        action: sync ? 'update' : 'unchanged',
        write: sync,
        changes,
        existing: prev,
        repair,
      },
    };
  }
}

const trace = (
  r: { sourcePrice: string; priceUzs: string },
  from: string | null,
) => ({
  source: r.sourcePrice,
  scaled: false,
  from,
  to: r.priceUzs,
});

function fileOwnedMake(p: ExistingPosition): string | null {
  const makes = new Set(
    [...p.makes, ...p.models.map((m) => m.split('|')[0])].map((m) =>
      m.toLowerCase(),
    ),
  );
  return FILE_OWNED_MAKES.find((m) => makes.has(m.toLowerCase())) ?? null;
}

function earliest(dates: (Date | null)[]): Date | null {
  let out: Date | null = null;
  for (const d of dates) if (d && (!out || d < out)) out = d;
  return out;
}

function groupSummary(items: MarketItem[]): MarketSyncReport['groups'] {
  const groups = new Map<string, MarketSyncReport['groups'][number]>();
  for (const item of items) {
    const key = item.group ?? '';
    const g = groups.get(key) ?? {
      group: item.group,
      scope: itemScope(item),
      items: 0,
      inStock: 0,
    };
    g.items += 1;
    if (itemQuantity(item) > 0) g.inStock += 1;
    groups.set(key, g);
  }
  return [...groups.values()].sort((a, b) => b.items - a.items);
}
