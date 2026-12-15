/**
 * The write half of a Driver's Village sync, shared by the 1C file import and
 * the market API sync: batched transactional writes of planned positions, then
 * the projection of every written (or previously unprojected) stock through
 * CatalogProjectionService. Moved verbatim from DriversVillageImportService.
 */
import type { SourceFile } from '../../orders/inventory/inventory-reservation.store';
import type { StockProjector } from './drivers-village-import.service';
import type { ImportReport, RowReport } from './drivers-village.report';
import type { DriversVillageStore } from './drivers-village.store';
import type {
  BatchWrite,
  ExpectedLevels,
  ProjectionPending,
  RowPlan,
} from './drivers-village.types';
import { projectionDrift } from './drivers-village.planner';

export interface WriterDeps {
  store: Pick<
    DriversVillageStore,
    'applyBatch' | 'clearProjectionPending' | 'keepProjectionPending'
  >;
  projector: StockProjector;
  log: (message: string) => void;
}

/** The parts of a report the writer fills in. */
export type WritableReport = {
  meta: Pick<ImportReport['meta'], 'aborted' | 'abortReason'>;
  summary: Pick<ImportReport['summary'], 'written'>;
  projectionFailures: ImportReport['projectionFailures'];
};

export async function writePlans(
  deps: WriterDeps,
  report: WritableReport,
  plans: RowPlan[],
  sellerId: number,
  rows: Map<number, RowReport>,
  batchSize: number,
  source?: SourceFile,
): Promise<void> {
  const written = {
    created: 0,
    updated: 0,
    skippedUnchanged: 0,
    projected: 0,
    projectionFailures: 0,
    projectionConflicts: plans.reduce(
      (n, p) => n + (p.repair?.conflicts.length ?? 0),
      0,
    ),
  };
  report.summary.written = written;
  const toWrite = plans.filter(
    (p): p is RowPlan & { write: BatchWrite } => p.write !== null,
  );
  // code_1c → the stock and what its catalog part needs: `levels` for a
  // synced stock (only the changed price/quantity), null for a full
  // projection (a new position, or one whose part is missing).
  const toProject = new Map<
    string,
    {
      stockId: number;
      levels: { price: boolean; quantity: boolean } | null;
      /** A pending projection, repaired only where nobody changed the part. */
      expected?: ExpectedLevels | null;
      /** The stock carries a marker to settle once this has succeeded. */
      marked?: boolean;
      remaining?: ProjectionPending | null;
    }
  >();

  for (const p of plans) {
    if (p.action !== 'unchanged') continue;
    rows.get(p.row.line)!.written = 'skipped_unchanged';
    written.skippedUnchanged += 1;
    if (!p.existing) continue;
    // Resume path: a batch committed but its projection never ran, or failed
    // partway, so Stock matches the file and the catalog part does not.
    if (!p.existing.hasCatalogPart) {
      toProject.set(p.row.code1c, {
        stockId: p.existing.stockId,
        levels: null,
      });
      continue;
    }
    if (p.repair) {
      // A pure conflict has nothing to do until the part or the file changes.
      if (p.repair.expected || !p.repair.remaining)
        toProject.set(p.row.code1c, {
          stockId: p.existing.stockId,
          levels: { price: false, quantity: false },
          expected: p.repair.expected,
          marked: true,
          remaining: p.repair.remaining,
        });
      continue;
    }
    const drift = projectionDrift(p.row, p.existing);
    if (drift.price || drift.quantity)
      toProject.set(p.row.code1c, {
        stockId: p.existing.stockId,
        levels: drift,
      });
  }
  for (const p of toWrite) rows.get(p.row.line)!.written = 'not_written';

  for (let i = 0; i < toWrite.length; i += batchSize) {
    const batch = toWrite.slice(i, i + batchSize);
    try {
      const result = await deps.store.applyBatch(
        sellerId,
        batch.map((p) => p.write),
      );
      for (const w of result) {
        const plan = batch.find((p) => p.write.code1c === w.code1c)!;
        rows.get(plan.row.line)!.written = w.created ? 'created' : 'updated';
        if (w.created) written.created += 1;
        else written.updated += 1;
        // A column the file did not change may still be stale from a run
        // that failed earlier, so it is repaired along with the rest.
        const drift = plan.existing
          ? projectionDrift(plan.row, plan.existing)
          : { price: false, quantity: false };
        toProject.set(w.code1c, {
          stockId: w.stockId,
          levels:
            plan.write.kind === 'sync'
              ? {
                  price: plan.write.priceUzs !== null || drift.price,
                  quantity: plan.write.quantity !== null || drift.quantity,
                }
              : null,
          expected: plan.repair?.expected,
          marked: plan.write.kind === 'sync' && !!plan.write.pending,
          remaining: plan.repair?.remaining,
        });
      }
      deps.log(
        `batch ${i / batchSize + 1}: wrote ${result.length} position(s) (${i + batch.length}/${toWrite.length})`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      report.meta.aborted = true;
      report.meta.abortReason = `Batch starting at position ${i + 1} failed and was rolled back: ${message}. Earlier batches are committed; re-run the same file to resume.`;
      break;
    }
  }

  // Project every written (or previously unprojected) stock through the one
  // shared mapping — a synced one only in the columns it changed. A failure
  // is recorded, not fatal: supply data is committed, and re-running the
  // import re-projects anything missing.
  const lineByCode = new Map(plans.map((p) => [p.row.code1c, p.row.line]));
  // Only when there is one: every other call keeps its existing shape.
  const sourceArg: [SourceFile] | [] = source ? [source] : [];
  const settled: number[] = [];
  for (const [code1c, entry] of toProject) {
    const { stockId, levels, expected, marked, remaining } = entry;
    const worked =
      levels === null || levels.price || levels.quantity || !!expected;
    try {
      if (!levels) await deps.projector.projectStock(stockId);
      else if (levels.price || levels.quantity)
        await deps.projector.projectStockLevels(stockId, levels, ...sourceArg);
      const lost =
        !!expected &&
        !(await deps.projector.repairStockLevels(
          stockId,
          expected,
          ...sourceArg,
        ));
      if (worked) {
        written.projected += 1;
        rows.get(lineByCode.get(code1c)!)!.projected = true;
      }
      if (lost) {
        // Changed since planning: the marker stays and the next run reports it.
        written.projectionConflicts += 1;
      } else if (marked && remaining) {
        await deps.store.keepProjectionPending(stockId, remaining);
      } else if (marked) {
        settled.push(stockId);
      }
    } catch (error) {
      written.projectionFailures += 1;
      rows.get(lineByCode.get(code1c)!)!.projected = false;
      report.projectionFailures.push({
        code1c,
        stockId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  // Once, at the end. Should this fail, the next run finds the parts up to date
  // and settles them then.
  try {
    await deps.store.clearProjectionPending(settled);
  } catch (error) {
    deps.log(
      `could not clear ${settled.length} projection marker(s); the next run will: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (written.projectionConflicts > 0)
    deps.log(
      `${written.projectionConflicts} catalog value(s) changed by hand were kept; see projection_conflict in the report`,
    );
}
