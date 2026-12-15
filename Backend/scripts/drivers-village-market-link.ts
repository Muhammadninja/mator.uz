/**
 * Driver's Village — manual links to the 1C market API (CLI).
 *
 *   npm run drivers-village-market:link -- --review            # write the review CSV
 *   npm run drivers-village-market:link -- <review.csv>        # dry run: check the marked pairs
 *   npm run drivers-village-market:link -- <review.csv> --apply
 *
 * The review CSV lists every stored position the API sync will not link by
 * itself (mostly one file position that 1C holds as several items with the
 * same article) next to each 1C item it may be. Put 1 in `link` on the right
 * row (`suggested` = the item named exactly like the position; a hint only),
 * at most one per position, and pass the file back. Applying writes the link
 * only; run `npm run import:drivers-village-market` afterwards for prices
 * and quantities.
 *
 * Environment: DV_MARKET_API_URL (required), DV_MARKET_API_KEY (optional).
 * Options: --report-dir=<dir> (review output; default: cwd).
 * A real run holds the host-wide import lock (DV_IMPORT_LOCK_FILE).
 * Exit codes: 0 = clean, 2 = some rows refused (the rest applied),
 * 1 = aborted, 3 = another import is running.
 */
import { PrismaClient } from '@prisma/client';
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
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
import { PrismaDriversVillageStore } from '../src/imports/drivers-village/drivers-village.store';
import {
  fetchMarketItem,
  fetchMarketParts,
  marketBaseUrl,
  type MarketClientOptions,
} from '../src/imports/drivers-village/market-api/dv-market.client';
import { DriversVillageMarketLinkService } from '../src/imports/drivers-village/market-api/dv-market-link.service';
import { reviewCsv } from '../src/imports/drivers-village/market-api/dv-market-review';
import { DriversVillageMarketSyncService } from '../src/imports/drivers-village/market-api/dv-market-sync.service';

const TAG = '[drivers-village-market:link]';

interface Args {
  review: boolean;
  file: string | null;
  apply: boolean;
  reportDir: string;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    review: false,
    file: null,
    apply: false,
    reportDir: process.cwd(),
  };
  for (const a of argv) {
    if (a === '--review') args.review = true;
    else if (a === '--apply') args.apply = true;
    else if (a.startsWith('--report-dir='))
      args.reportDir = a.slice('--report-dir='.length);
    else if (a.startsWith('--')) fail(`Unknown option ${a}`);
    else if (args.file) fail('Only one review file at a time');
    else args.file = resolve(a);
  }
  if (args.review === !!args.file)
    fail(
      'Usage: drivers-village-market:link -- --review | <review.csv> [--apply]',
    );
  if (args.review && args.apply) fail('--apply goes with a review file');
  return { ...args, reportDir: resolve(args.reportDir) };
}

function fail(message: string): never {
  console.error(`${TAG} ${message}`);
  process.exit(1);
}

function describeDatabase(): string {
  try {
    const url = new URL(process.env.DATABASE_URL ?? '');
    return `${url.hostname}/${url.pathname.replace(/^\//, '')}`;
  } catch {
    return '(DATABASE_URL not set or unparseable)';
  }
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  const baseUrl = process.env.DV_MARKET_API_URL;
  if (!baseUrl) fail('DV_MARKET_API_URL is not set');
  let host: string;
  try {
    host = marketBaseUrl(baseUrl).host;
  } catch (error) {
    fail(`DV_MARKET_API_URL: ${(error as Error).message}`);
  }
  const client: MarketClientOptions = {
    baseUrl,
    key: process.env.DV_MARKET_API_KEY || undefined,
    log: (m) => console.log(`${TAG} ${m}`),
  };

  let lock: LockHandle | null = null;
  if (args.apply) {
    try {
      lock = acquireLock(importLockPath(), {
        label: 'drivers-village-market:link',
      });
    } catch (error) {
      if (!(error instanceof LockBusyError)) throw error;
      console.error(`${TAG} Another import is running — ${error.message}.`);
      return LOCK_BUSY_EXIT_CODE;
    }
  }
  console.log(
    `${TAG} mode=${args.review ? 'review' : args.apply ? 'IMPORT' : 'dry-run'} source=${host} database=${describeDatabase()}`,
  );
  const prisma = new PrismaClient();
  try {
    const store = new PrismaDriversVillageStore(prisma);
    const links = new DriversVillageMarketLinkService(
      store,
      (id) => fetchMarketItem(client, id),
      (m) => console.log(`${TAG} ${m}`),
    );

    if (args.review) {
      const snapshot = await fetchMarketParts(client);
      const sync = new DriversVillageMarketSyncService(
        store,
        new CatalogProjectionService(prisma as unknown as PrismaService),
      );
      const report = await sync.run(snapshot, { dryRun: true, source: host });
      if (report.meta.aborted) fail(report.meta.abortReason ?? 'aborted');
      const rows = await links.review(report, snapshot);
      mkdirSync(args.reportDir, { recursive: true });
      const stamp = report.meta.startedAt.replace(/[:.]/g, '-');
      const path = join(
        args.reportDir,
        `drivers-village-market-review-${stamp}.csv`,
      );
      writeFileSync(path, reviewCsv(rows));
      const positions = new Set(rows.map((r) => r.stock_id)).size;
      const suggested = rows.filter((r) => r.suggested === '1').length;
      console.log(
        `${TAG} ${positions} position(s) to decide, ${rows.length} candidate row(s), ${suggested} with a suggested item.\nReview: ${path}`,
      );
      return 0;
    }

    const report = await links.apply(readFileSync(args.file!), {
      dryRun: !args.apply,
    });
    console.log(
      `\n${TAG} ${report.mode.toUpperCase()} — marked ${report.marked}, to link ${report.toLink.length}, already linked ${report.unchanged.length}, refused ${report.refused.length}`,
    );
    for (const l of report.toLink)
      console.log(
        `  link ${l.sourceCode} (stock ${l.stockId}) → 1C ${l.itemCode}`,
      );
    for (const r of report.refused)
      console.log(`  REFUSED line ${r.link.line}: ${r.reason}`);
    for (const e of report.fileErrors) console.log(`  FILE ${e}`);
    for (const i of report.environment) console.log(`  • ${i.message}`);
    if (report.written !== null)
      console.log(
        `${TAG} linked ${report.written}. Run npm run import:drivers-village-market for their prices and quantities.`,
      );
    if (report.aborted) {
      console.error(`\nABORTED: ${report.abortReason}`);
      return 1;
    }
    return report.refused.length || report.fileErrors.length ? 2 : 0;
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
