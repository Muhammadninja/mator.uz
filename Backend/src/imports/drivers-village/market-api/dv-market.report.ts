/**
 * The machine-readable report of a market API sync. Holds no key, connection
 * string or environment value: the API host, counts and per-item outcomes only.
 */
import { DRIVERS_VILLAGE_SOURCE_SYSTEM } from '../drivers-village.constants';
import type { ImportReport, RowReport } from '../drivers-village.report';
import type { ImportIssue } from '../drivers-village.types';
import type { LinkSkip } from './dv-market.linker';

/** Why an item in scope was left alone. */
export type MarketSkip =
  | LinkSkip
  /** New in the API but not in stock: no position is created for it. */
  | 'not_in_stock'
  /** No price in 1C and no stored position to keep a price from. */
  | 'no_price'
  /** The stored position is fitted to a make the 1C file keeps. */
  | 'file_owned_make';

export interface MarketRowReport extends RowReport {
  itemId: string;
  /** The 1C item code — the key. `code1c` is the position's stored code. */
  itemCode: string;
  article: string;
  name: string;
  group: string | null;
  /** 1C's model name, as the API gives it. */
  model: string | null;
  /**
   * A new position only: the vehicles it is created with, 'Make|Model' or
   * 'Make|*' (dv-market-models; empty when none).
   */
  vehicles?: string[];
  /** How the item found its position. */
  link?: 'linked' | 'article' | 'code' | 'new';
  skip?: MarketSkip;
  skipDetail?: string;
  /** Skipped only: code_1c of the positions a person may link it to. */
  candidates?: string[];
  /** A linked position whose 1C item is gone from the list: zeroed. */
  vanished?: true;
  /** …but the guard held the zeroing back (summary.vanished.guardTripped). */
  heldByGuard?: true;
}

export interface MarketSyncReport {
  meta: {
    mode: 'dry-run' | 'import';
    /** The API host, never a key. */
    source: string;
    catalogSellerId: string;
    sourceSystem: string;
    currency: 'UZS';
    fetchedAt: string;
    /** The earliest item refresh 1C reports: no sale after it is in the counts. */
    snapshotAt: string;
    pages: number;
    startedAt: string;
    finishedAt: string;
    durationMs: number;
    aborted: boolean;
    abortReason: string | null;
  };
  environment: ImportReport['environment'];
  summary: {
    items: number;
    /** Items that failed the boundary check (no code, bad numbers, currency). */
    invalidItems: number;
    notParts: number;
    /** Parts of groups the API does not count stock for: the file keeps them. */
    fileOwnedGroup: number;
    partsInScope: number;
    alreadyLinked: number;
    toLinkByArticle: number;
    toLinkByCode: number;
    toCreate: number;
    toUpdate: number;
    unchanged: number;
    withPriceChange: number;
    withQuantityChange: number;
    /** Items whose row failed the importer's rules (see rows[].issues). */
    rejected: number;
    skipped: Record<MarketSkip, number>;
    /** Linked positions whose 1C item is gone from the list. */
    vanished: {
      gone: number;
      /** …of them still in stock: what the run zeroes. */
      toZero: number;
      /** The guard's limit for this run. */
      allowed: number;
      /** toZero > allowed: nothing was zeroed. */
      guardTripped: boolean;
    };
    written: ImportReport['summary']['written'];
  };
  /** Per 1C group: items read and how the sync treats them. */
  groups: {
    group: string | null;
    scope: 'part' | 'not_a_part' | 'file_owned';
    items: number;
    inStock: number;
  }[];
  invalidItems: { id: string | null; code: string | null; reason: string }[];
  /**
   * 1C model GUIDs no entry of the 1C model table covers (dv-market-models),
   * over every part in scope: add them to the table.
   */
  unknownModels: { modelId: string; model: string | null; items: number }[];
  projectionFailures: ImportReport['projectionFailures'];
  /**
   * Every part in scope, in API order — except new items out of stock, which
   * are only counted (summary.skipped.not_in_stock): they are most of 1C.
   */
  rows: MarketRowReport[];
}

export function emptyMarketReport(
  dryRun: boolean,
  source: string,
  catalogSellerId: string,
  startedAt: Date,
): MarketSyncReport {
  return {
    meta: {
      mode: dryRun ? 'dry-run' : 'import',
      source,
      catalogSellerId,
      sourceSystem: DRIVERS_VILLAGE_SOURCE_SYSTEM,
      currency: 'UZS',
      fetchedAt: '',
      snapshotAt: '',
      pages: 0,
      startedAt: startedAt.toISOString(),
      finishedAt: '',
      durationMs: 0,
      aborted: false,
      abortReason: null,
    },
    environment: {
      catalogSeller: null,
      linkedSellerId: null,
      linkedSellerStatus: null,
      linkedSellerType: null,
      issues: [],
    },
    summary: {
      items: 0,
      invalidItems: 0,
      notParts: 0,
      fileOwnedGroup: 0,
      partsInScope: 0,
      alreadyLinked: 0,
      toLinkByArticle: 0,
      toLinkByCode: 0,
      toCreate: 0,
      toUpdate: 0,
      unchanged: 0,
      withPriceChange: 0,
      withQuantityChange: 0,
      rejected: 0,
      skipped: {
        duplicate_item_code: 0,
        ambiguous_position: 0,
        linked_to_other_item: 0,
        position_claimed_twice: 0,
        shared_article: 0,
        not_in_stock: 0,
        no_price: 0,
        file_owned_make: 0,
      },
      vanished: { gone: 0, toZero: 0, allowed: 0, guardTripped: false },
      written: null,
    },
    groups: [],
    invalidItems: [],
    unknownModels: [],
    projectionFailures: [],
    rows: [],
  };
}

/** Every issue of the report, flattened — for the CSV (issuesToCsv). */
export function marketIssues(report: MarketSyncReport): {
  environment: { issues: ImportIssue[] };
  rows: { outcome: string; issues: ImportIssue[] }[];
} {
  return {
    environment: report.environment,
    rows: report.rows.map((r) => ({
      outcome: r.skip ? `skipped:${r.skip}` : r.outcome,
      issues: r.skip
        ? [
            ...r.issues,
            {
              line: r.line,
              code1c: r.itemCode,
              kind: 'data',
              severity: 'warning',
              code: r.skip,
              field: null,
              message: r.skipDetail ?? r.skip,
            },
          ]
        : r.issues,
    })),
  };
}
