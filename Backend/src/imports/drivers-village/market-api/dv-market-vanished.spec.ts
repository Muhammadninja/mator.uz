/**
 * Zeroing the positions the API owns whose 1C item is gone from the list, and
 * the guard that holds a suspicious mass zeroing back. The pure rules, then
 * end to end over the REAL file import, API sync and projection (in-memory
 * fakes; no database, no network).
 */
import { CatalogProjectionService } from '../../../catalog/projection/catalog-projection.service';
import {
  driversVillageFixture,
  FakeDb,
  FakeDriversVillageStore,
} from '../../../../test/utils/drivers-village-fake-db';
import { fakeCatalogPrisma } from '../../../../test/utils/drivers-village-fake-catalog';
import { DriversVillageImportService } from '../drivers-village-import.service';
import { marketIssues } from './dv-market.report';
import { DriversVillageMarketSyncService } from './dv-market-sync.service';
import {
  listedCodes,
  vanishedAllowance,
  vanishedLinks,
} from './dv-market-vanished';

describe('vanished rules', () => {
  it('allows max(20, 2% of linked positions) per run, or exactly the override', () => {
    expect(vanishedAllowance(0)).toBe(20);
    expect(vanishedAllowance(999)).toBe(20);
    expect(vanishedAllowance(2600)).toBe(52);
    expect(vanishedAllowance(2600, 0)).toBe(0);
    expect(vanishedAllowance(10, 700)).toBe(700);
  });

  it('lists the code of every raw item, valid or not, and ignores items without one', () => {
    expect(
      listedCodes([
        { code: ' 00-1 ' },
        { code: '00-2', currency: 'USD' },
        { code: '' },
        { code: 5 },
        null,
        'x',
      ]),
    ).toEqual(new Set(['00-1', '00-2']));
  });

  it('only a linked position can vanish', () => {
    const index = [
      { stockId: 's1', sourceCode: 'A', itemCode: '00-1' },
      { stockId: 's2', sourceCode: 'B', itemCode: '00-2' },
      { stockId: 's3', sourceCode: 'C', itemCode: null },
    ];
    expect(vanishedLinks(index, new Set(['00-1']))).toEqual([index[1]]);
  });
});

const HEADER =
  'code_1c\tname\tquantity\tunit\tprice\tvehicle_make\tvehicle_model';

/** A tab-delimited 1C export: [code, qty]. */
const exportFile = (rows: [string, number][]) =>
  Buffer.from(
    [
      HEADER,
      ...rows.map(([code, qty]) =>
        [code, `Деталь ${code}`, qty, 'шт.', '100', 'CHEVROLET', 'COBALT'].join(
          '\t',
        ),
      ),
    ].join('\r'),
    'utf-8',
  );

/** A market item for article `A-<n>`, 1C code `00-<n>`. */
const item = (n: number, fields: Record<string, unknown> = {}) => ({
  id: `guid-${n}`,
  code: `00-${n}`,
  name: `Деталь A-${n}`,
  fullName: `Деталь A-${n}`,
  article: `A-${n}`,
  unit: 'шт.',
  group: 'Запчасти',
  groupId: 'g-parts',
  modelId: null,
  model: null,
  quantity: 3,
  price: 120000,
  currency: 'сум',
  updatedAt: '2026-12-15T05:14:30Z',
  ...fields,
});

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);

function setup() {
  const db = new FakeDb(driversVillageFixture());
  const store = new FakeDriversVillageStore(db);
  const projection = new CatalogProjectionService(fakeCatalogPrisma(db).prisma);
  const file = new DriversVillageImportService(store, projection);
  const market = new DriversVillageMarketSyncService(store, projection);
  const importFile = (rows: [string, number][]) =>
    file.run(exportFile(rows), 'dv.txt', { dryRun: false });
  const sync = (
    items: unknown[],
    opts: { dryRun?: boolean; maxVanished?: number } = {},
  ) =>
    market.run(
      {
        items,
        total: items.length,
        pages: 1,
        fetchedAt: new Date('2026-12-15T06:00:00Z'),
      },
      { dryRun: opts.dryRun ?? false, source: 'dv.example', ...opts },
    );
  const stockOf = (code: string) =>
    db.state.stocks.find((s) => s.sourceCode === code)!;
  const partOf = (code: string) =>
    db.state.catalogParts.find(
      (c) => c.id === `part_stock_${stockOf(code).id}`,
    )!;
  /** File positions A-1…A-n, all linked to the API by their article. */
  const linkAll = async (n: number) => {
    await importFile(range(1, n).map((i) => [`A-${i}`, 5]));
    await sync(range(1, n).map((i) => item(i)));
  };
  return { db, store, importFile, sync, stockOf, partOf, linkAll };
}

describe('Driver’s Village market API: items gone from the 1C list', () => {
  it('zeroes a linked position whose 1C code is gone, keeping its price and link, and says so in the issues', async () => {
    const { sync, stockOf, partOf, linkAll } = setup();
    await linkAll(2);
    expect(stockOf('A-2')).toMatchObject({ quantity: 3, priceUzs: '120000' });

    const report = await sync([item(1)]);

    expect(report.summary.vanished).toEqual({
      gone: 1,
      toZero: 1,
      allowed: 20,
      guardTripped: false,
    });
    expect(stockOf('A-2')).toMatchObject({
      quantity: 0,
      priceUzs: '120000',
      sourceItemCode: '00-2',
    });
    expect(partOf('A-2')).toMatchObject({ stockQty: 0, inStock: false });
    expect(stockOf('A-1').quantity).toBe(3);
    const row = report.rows.find((r) => r.vanished)!;
    expect(row).toMatchObject({
      code1c: 'A-2',
      itemCode: '00-2',
      outcome: 'update',
      changes: ['quantity'],
      quantity: { from: 3, to: 0 },
    });
    expect(row.heldByGuard).toBeUndefined();
    const csvRow = marketIssues(report).rows.find((r) =>
      r.issues.some((i) => i.code === 'item_gone_zeroed'),
    );
    expect(csvRow?.outcome).toBe('update');
  });

  it('does not zero an item still listed but invalid, moved to a group the file keeps, or read as a car', async () => {
    const { sync, stockOf, linkAll } = setup();
    await linkAll(3);
    const report = await sync([
      item(1, { currency: 'USD' }),
      item(2, { group: 'sklad1' }),
      item(3, { group: 'Автомобили (UzAuto Motors)' }),
    ]);
    expect(report.summary.vanished.gone).toBe(0);
    expect(['A-1', 'A-2', 'A-3'].map((c) => stockOf(c).quantity)).toEqual([
      3, 3, 3,
    ]);
  });

  it('never zeroes a file position the API never linked', async () => {
    const { importFile, sync, stockOf } = setup();
    await importFile([['FILE-ONLY', 7]]);
    const report = await sync([item(1)]);
    expect(report.summary.vanished.gone).toBe(0);
    expect(stockOf('FILE-ONLY').quantity).toBe(7);
  });

  it('a position already at 0 is gone but unchanged, and does not count against the guard', async () => {
    const { store, sync, linkAll } = setup();
    await linkAll(2);
    await sync([item(1), item(2, { quantity: 0 })]);
    const calls = store.applyBatchCalls;
    const report = await sync([item(1)]);
    expect(report.summary.vanished).toMatchObject({ gone: 1, toZero: 0 });
    expect(report.rows.find((r) => r.vanished)).toMatchObject({
      outcome: 'unchanged',
      issues: [],
    });
    expect(store.applyBatchCalls).toBe(calls);
  });

  it('a zeroed position comes back by itself when 1C lists the item again', async () => {
    const { sync, stockOf, partOf, linkAll } = setup();
    await linkAll(2);
    await sync([item(1)]);
    expect(stockOf('A-2').quantity).toBe(0);
    const report = await sync([item(1), item(2, { quantity: 4 })]);
    expect(report.summary.vanished.gone).toBe(0);
    expect(stockOf('A-2')).toMatchObject({ quantity: 4 });
    expect(partOf('A-2')).toMatchObject({ stockQty: 4, inStock: true });
  });

  it('the guard holds every zeroing back when more would go than allowed, and still syncs the rest', async () => {
    const { sync, stockOf, linkAll } = setup();
    await linkAll(24);
    const report = await sync([item(1, { quantity: 9 }), item(2), item(3)]);

    expect(report.summary.vanished).toEqual({
      gone: 21,
      toZero: 21,
      allowed: 20,
      guardTripped: true,
    });
    expect(stockOf('A-1').quantity).toBe(9);
    expect(range(4, 24).every((i) => stockOf(`A-${i}`).quantity === 3)).toBe(
      true,
    );
    const held = report.rows.filter((r) => r.vanished);
    expect(held).toHaveLength(21);
    expect(
      held.every(
        (r) =>
          r.heldByGuard &&
          r.outcome === 'unchanged' &&
          r.changes.length === 0 &&
          r.issues[0].code === 'item_gone_held_by_guard',
      ),
    ).toBe(true);
  });

  it('after a person checked, --max-vanished lets that run zero them', async () => {
    const { sync, stockOf, linkAll } = setup();
    await linkAll(24);
    const report = await sync([item(1), item(2), item(3)], {
      maxVanished: 21,
    });
    expect(report.summary.vanished).toMatchObject({
      toZero: 21,
      allowed: 21,
      guardTripped: false,
    });
    expect(range(4, 24).every((i) => stockOf(`A-${i}`).quantity === 0)).toBe(
      true,
    );
  });

  it('a dry run reports the zeroing and writes nothing', async () => {
    const { db, sync, linkAll } = setup();
    await linkAll(2);
    const before = structuredClone(db.state);
    const report = await sync([item(1)], { dryRun: true });
    expect(report.summary.vanished.toZero).toBe(1);
    expect(db.state).toEqual(before);
  });
});
