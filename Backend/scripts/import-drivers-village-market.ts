/**
 * Driver's Village price/stock sync from the 1C market API — CLI.
 *
 *   npm run import:drivers-village-market                    # dry run: read + plan + report
 *   npm run import:drivers-village-market -- --apply         # write
 *
 * Reads GET <DV_MARKET_API_URL>/autoparts (every page; one consistent snapshot
 * or nothing), links each part to its position by the 1C item code, and syncs
 * price and quantity of the positions it owns; new in-stock items are created
 * (no category, no vehicles yet). A linked position whose 1C item is gone from
 * the whole list is zeroed, unless more would go than the guard allows
 * (max(20, 2% of linked)) — then none is. Never calls a 1C write endpoint.
 * See src/imports/drivers-village/market-api/.
 *
 * Environment:
 *   DV_MARKET_API_URL   https://…/api/market (required)
 *   DV_MARKET_API_KEY   sent as X-Market-Key when set; never printed or reported
 *
 * Options:
 *   --apply             Write (default: dry run)
 *   --report-dir=<dir>  Where the JSON report and issues CSV go (default: cwd)
 *   --max-vanished=<n>  Allow this many zeroings in this run (after checking
 *                       the report's vanished rows); overrides the guard
 *
 * A real run holds the host-wide import lock (DV_IMPORT_LOCK_FILE), shared with
 * the 1C file import and the classification import.
 * Exit codes: 0 = clean, 2 = finished with rejected items or projection
 * failures, 1 = aborted (nothing or only earlier batches written), 3 = another
 * import is running; nothing was done, 4 = the vanished guard held every
 * zeroing back (the rest was applied) — someone has to look.
 */
import { PrismaClient } from '@prisma/client';
import { mkdirSync, writeFileSync } from 'fs';
import { join, resolve } from 'path';
import { CatalogProjectionService } from '../src/catalog/projection/catalog-projection.service';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  acquireLock,
  importLockPath,
  LOCK_BUSY_EXIT_CODE,
  LockBusyError,
  type LockHandle,
} from '../src/imports/drivers-village/import-lock';
import { issuesToCsv } from '../src/imports/drivers-village/drivers-village.report';
import { PrismaDriversVillageStore } from '../src/imports/drivers-village/drivers-village.store';
import {
  fetchMarketParts,
  marketBaseUrl,
} from '../src/imports/drivers-village/market-api/dv-market.client';
import {
  marketIssues,
  type MarketSyncReport,
} from '../src/imports/drivers-village/market-api/dv-market.report';
import { DriversVillageMarketSyncService } from '../src/imports/drivers-village/market-api/dv-market-sync.service';

const TAG = '[import:drivers-village-market]';

function parseArgs(argv: string[]): {
  apply: boolean;
  reportDir: string;
  maxVanished?: number;
} {
  let apply = false;
  let reportDir = process.cwd();
  let maxVanished: number | undefined;
  for (const a of argv) {
    if (a === '--apply') apply = true;
    else if (a.startsWith('--report-dir='))
      reportDir = a.slice('--report-dir='.length);
    else if (a.startsWith('--max-vanished=')) {
      maxVanished = Number(a.slice('--max-vanished='.length));
      if (!Number.isSafeInteger(maxVanished) || maxVanished < 0)
        fail('--max-vanished must be a whole number ≥ 0');
    } else fail(`Unknown option ${a}`);
  }
  return { apply, reportDir: resolve(reportDir), maxVanished };
}

/** The vanished guard held the zeroings back. */
const VANISHED_GUARD_EXIT_CODE = 4;

function fail(message: string): never {
  console.error(`${TAG} ${message}`);
  process.exit(1);
}

/** Host and database name only — never the user, password or query string. */
function describeDatabase(): string {
  try {
    const url = new URL(process.env.DATABASE_URL ?? '');
    return `${url.hostname}/${url.pathname.replace(/^\//, '')}`;
  } catch {
    return '(DATABASE_URL not set or unparseable)';
  }
}

const SHOWN = 15;

function printSummary(report: MarketSyncReport, files: string[]): void {
  const s = report.summary;
  console.log(
    `\n${TAG} ${report.meta.mode.toUpperCase()} — ${report.meta.source}, ${s.items} items on ${report.meta.pages} page(s), 1C snapshot ${report.meta.snapshotAt}`,
  );
  console.table({
    'Items read': s.items,
    'Invalid items (boundary check)': s.invalidItems,
    'Not parts (cars, basket, furniture)': s.notParts,
    'Groups the 1C file keeps (stock not in the API)': s.fileOwnedGroup,
    'Parts in scope': s.partsInScope,
    'Already linked': s.alreadyLinked,
    'To link by article': s.toLinkByArticle,
    'To link by 1C code': s.toLinkByCode,
    'To create (in stock, new)': s.toCreate,
    'To sync (price / quantity / link)': s.toUpdate,
    Unchanged: s.unchanged,
    'With a price change': s.withPriceChange,
    'With a quantity change': s.withQuantityChange,
    'Rejected by the import rules': s.rejected,
  });
  console.table(s.skipped);
  const v = s.vanished;
  console.log(
    `Gone from the 1C list (linked): ${v.gone}, in stock → 0: ${v.toZero}, guard allows ${v.allowed}${v.guardTripped ? ' — GUARD TRIPPED: nothing zeroed; check rows[].heldByGuard, then re-run with --max-vanished=' + v.toZero : ''}`,
  );
  if (report.unknownModels.length)
    console.log(
      `1C model GUIDs not in the model table (dv-market-models.ts), created without vehicles: ${report.unknownModels.map((u) => `${u.model ?? '?'} (${u.modelId}) ×${u.items}`).join('; ')}`,
    );
  const review = report.rows.filter(
    (r) => r.skip && r.skip !== 'file_owned_make',
  );
  if (review.length) {
    console.log('\nLeft alone — a person decides (rows[].skip):');
    for (const r of review.slice(0, SHOWN))
      console.log(`  ${r.itemCode} "${r.name}": ${r.skipDetail}`);
    if (review.length > SHOWN)
      console.log(`  … and ${review.length - SHOWN} more in the JSON report`);
  }
  if (report.environment.issues.length) {
    console.log('\nEnvironment (this database):');
    for (const i of report.environment.issues) console.log(`  • ${i.message}`);
  }
  if (s.written)
    console.table({
      Created: s.written.created,
      Updated: s.written.updated,
      'Skipped (unchanged)': s.written.skippedUnchanged,
      Projected: s.written.projected,
      'Projection failures': s.written.projectionFailures,
    });
  if (report.meta.aborted)
    console.error(`\nABORTED: ${report.meta.abortReason}`);
  console.log(`\nReport: ${files.join('\n        ')}`);
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const rawUrl = process.env.DV_MARKET_API_URL;
  if (!rawUrl) fail('DV_MARKET_API_URL is not set');
  let host: string;
  try {
    host = marketBaseUrl(rawUrl).host;
  } catch (error) {
    fail(`DV_MARKET_API_URL: ${(error as Error).message}`);
  }

  let lock: LockHandle | null = null;
  if (args.apply) {
    try {
      lock = acquireLock(importLockPath(), {
        label: 'import:drivers-village-market',
      });
    } catch (error) {
      if (!(error instanceof LockBusyError)) throw error;
      console.error(
        `${TAG} Another import is running — ${error.message}. Nothing was done.`,
      );
      return LOCK_BUSY_EXIT_CODE;
    }
  }

  console.log(
    `${TAG} mode=${args.apply ? 'IMPORT' : 'dry-run'} source=${host} database=${describeDatabase()}`,
  );
  const prisma = new PrismaClient();
  try {
    const snapshot = await fetchMarketParts({
      baseUrl: rawUrl,
      key: process.env.DV_MARKET_API_KEY || undefined,
      log: (m) => console.log(`${TAG} ${m}`),
    });
    const service = new DriversVillageMarketSyncService(
      new PrismaDriversVillageStore(prisma),
      new CatalogProjectionService(prisma as unknown as PrismaService),
      (m) => console.log(`${TAG} ${m}`),
    );
    const report = await service.run(snapshot, {
      dryRun: !args.apply,
      source: host,
      maxVanished: args.maxVanished,
    });

    mkdirSync(args.reportDir, { recursive: true });
    const stamp = report.meta.startedAt.replace(/[:.]/g, '-');
    const base = join(
      args.reportDir,
      `drivers-village-market-${report.meta.mode}-${stamp}`,
    );
    writeFileSync(`${base}.json`, JSON.stringify(report, null, 2));
    writeFileSync(`${base}-issues.csv`, issuesToCsv(marketIssues(report)));
    printSummary(report, [`${base}.json`, `${base}-issues.csv`]);

    if (report.meta.aborted) return 1;
    if (report.summary.vanished.guardTripped) return VANISHED_GUARD_EXIT_CODE;
    return report.summary.rejected || report.summary.written?.projectionFailures
      ? 2
      : 0;
  } finally {
    await prisma.$disconnect();
    lock?.release();
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(
      `${TAG} FAILED:`,
      error instanceof Error ? error.message : error,
    );
    process.exitCode = 1;
  });
