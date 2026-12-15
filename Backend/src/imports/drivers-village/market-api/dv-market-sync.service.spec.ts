/**
 * The market API sync end to end: positions stored by the REAL 1C file import,
 * then the REAL API sync and the REAL Stock → CatalogPart projection over
 * in-memory fakes. No database, no network.
 */
import { CatalogProjectionService } from '../../../catalog/projection/catalog-projection.service';
import {
  driversVillageFixture,
  FakeDb,
  FakeDriversVillageStore,
} from '../../../../test/utils/drivers-village-fake-db';
import { fakeCatalogPrisma } from '../../../../test/utils/drivers-village-fake-catalog';
import { DriversVillageImportService } from '../drivers-village-import.service';
import { DriversVillageMarketSyncService } from './dv-market-sync.service';

const HEADER = [
  'code_1c',
  'name',
  'quantity',
  'unit',
  'price',
  'vehicle_make',
  'vehicle_model',
];

/** A tab-delimited 1C export: [code, name, qty, price, make?, model?]. */
function exportFile(rows: string[][]): Buffer {
  const lines = rows.map(([code, name, qty, price, make, model]) =>
    [
      code,
      name,
      qty,
      'шт.',
      price,
      make ?? 'CHEVROLET',
      model ?? 'COBALT',
    ].join('\t'),
  );
  return Buffer.from([HEADER.join('\t'), ...lines].join('\r'), 'utf-8');
}

let seq = 0;
function item(fields: Record<string, unknown>) {
  seq += 1;
  return {
    id: `guid-${seq}`,
    code: `00-${String(seq).padStart(8, '0')}`,
    name: 'Деталь',
    fullName: 'Деталь',
    article: '',
    unit: 'шт.',
    group: 'Запчасти',
    groupId: 'g-parts',
    modelId: null,
    model: null,
    quantity: 1,
    price: 50000,
    currency: 'сум',
    updatedAt: '2026-12-15T05:14:30Z',
    ...fields,
  };
}

const snapshot = (items: unknown[]) => ({
  items,
  total: items.length,
  pages: 1,
  fetchedAt: new Date('2026-12-15T06:00:00Z'),
});

function setup() {
  const db = new FakeDb(driversVillageFixture());
  const store = new FakeDriversVillageStore(db);
  const projection = new CatalogProjectionService(fakeCatalogPrisma(db).prisma);
  const file = new DriversVillageImportService(store, projection);
  const market = new DriversVillageMarketSyncService(store, projection);
  const importFile = (rows: string[][]) =>
    file.run(exportFile(rows), 'dv.txt', { dryRun: false });
  const sync = (items: unknown[], dryRun = false) =>
    market.run(snapshot(items), { dryRun, source: 'dv.example' });
  const stockOf = (code: string) =>
    db.state.stocks.find((s) => s.sourceCode === code)!;
  const partOf = (code: string) =>
    db.state.catalogParts.find(
      (c) => c.id === `part_stock_${stockOf(code).id}`,
    )!;
  return { db, store, importFile, sync, stockOf, partOf };
}

describe('Driver’s Village market API sync', () => {
  it('links a file position by its article and syncs the exact API price and the whole quantity', async () => {
    const { importFile, sync, stockOf, partOf } = setup();
    await importFile([['96611630', 'Амортизатор', '115', '690']]);
    expect(stockOf('96611630')).toMatchObject({
      priceUzs: '690000',
      quantity: 115,
    });

    const report = await sync([
      item({
        code: 'БП-01067003',
        article: '96611630',
        price: 650000,
        quantity: 4.7,
      }),
    ]);

    expect(report.summary).toMatchObject({ toLinkByArticle: 1, toUpdate: 1 });
    expect(stockOf('96611630')).toMatchObject({
      priceUzs: '650000',
      quantity: 4,
      sourceItemCode: 'БП-01067003',
    });
    expect(partOf('96611630')).toMatchObject({
      priceUzs: '650000',
      stockQty: 4,
      inStock: true,
    });
  });

  it('links a position the file stored as `_`+1C code, and never scales an API price below 1000', async () => {
    const { importFile, sync, stockOf } = setup();
    await importFile([['_00-00044068', 'Фреон', '3', '70']]);
    const report = await sync([
      item({ code: '00-00044068', article: '', price: 70, quantity: 2 }),
    ]);
    expect(report.summary.toLinkByCode).toBe(1);
    expect(stockOf('_00-00044068')).toMatchObject({
      priceUzs: '70',
      quantity: 2,
      sourceItemCode: '00-00044068',
    });
    expect(report.rows[0].issues.map((i) => i.code)).toContain(
      'price_below_1000_uzs',
    );
  });

  it('creates a new in-stock item under its article, unclassified and without vehicles; a new item out of stock is not created', async () => {
    const { db, sync, stockOf } = setup();
    const report = await sync([
      item({
        code: '00-00081989',
        article: 'A00000333B',
        name: 'Герметик',
        quantity: 6,
        price: 80000,
      }),
      item({ code: '00-00081990', article: 'ZERO-1', quantity: 0 }),
      item({
        code: '00-00082826',
        article: '',
        name: 'Брызговики',
        quantity: 140,
        price: 30000,
      }),
    ]);
    expect(report.summary).toMatchObject({ toCreate: 2 });
    expect(report.summary.skipped.not_in_stock).toBe(1);
    expect(stockOf('A00000333B')).toMatchObject({
      sourceItemCode: '00-00081989',
      priceUzs: '80000',
      quantity: 6,
    });
    expect(stockOf('_00-00082826').sourceItemCode).toBe('00-00082826');
    expect(db.state.stocks.some((s) => s.sourceCode === 'ZERO-1')).toBe(false);
    const product = db.state.products.find(
      (p) => p.id === stockOf('A00000333B').productId,
    )!;
    expect(product).toMatchObject({ title: 'Герметик', categoryId: null });
    expect(db.state.partModels.filter((m) => m.partId === product.id)).toEqual(
      [],
    );
  });

  it('never reads cars, the basket or the groups the file keeps — even when an article matches a position', async () => {
    const { importFile, sync, stockOf } = setup();
    await importFile([
      ['CAR-1', 'Шумоизоляция', '5', '100000'],
      ['VW-1', 'Колодки', '73', '300000'],
    ]);
    const report = await sync([
      item({
        article: 'CAR-1',
        group: 'Автомобили (UzAuto Motors)',
        quantity: 1,
      }),
      item({ article: 'VW-1', group: 'sklad1', quantity: 0 }),
      item({ article: 'NEW-CAR', group: 'TRADE IN автомобили', quantity: 1 }),
      item({ article: 'BASKET', group: 'Корзина', quantity: 1 }),
    ]);
    expect(report.summary).toMatchObject({
      notParts: 3,
      fileOwnedGroup: 1,
      partsInScope: 0,
    });
    expect(stockOf('CAR-1')).toMatchObject({ quantity: 5, priceUzs: '100000' });
    expect(stockOf('VW-1')).toMatchObject({ quantity: 73 });
    expect(stockOf('VW-1').sourceItemCode).toBeUndefined();
  });

  it('leaves a position fitted to a make the file keeps', async () => {
    const { importFile, sync, stockOf } = setup();
    await importFile([['5Q0698151', 'Колодки', '73', '300000', 'SKODA', '']]);
    const report = await sync([item({ article: '5Q0698151', quantity: 0 })]);
    expect(report.summary.skipped.file_owned_make).toBe(1);
    expect(stockOf('5Q0698151')).toMatchObject({ quantity: 73 });
    expect(stockOf('5Q0698151').sourceItemCode).toBeUndefined();
  });

  it('never picks one of several items sharing an article the file stored once', async () => {
    const { importFile, sync, stockOf } = setup();
    await importFile([['12345', 'Заглушка', '9', '10000']]);
    const report = await sync([
      item({ article: '12345', quantity: 1 }),
      item({ article: '12345', quantity: 3 }),
    ]);
    expect(report.summary.skipped.shared_article).toBe(2);
    expect(stockOf('12345')).toMatchObject({ quantity: 9 });
    expect(stockOf('12345').sourceItemCode).toBeUndefined();
  });

  it('a dry run plans everything and writes nothing', async () => {
    const { db, store, importFile, sync } = setup();
    await importFile([['96611630', 'Амортизатор', '115', '690']]);
    const before = structuredClone(db.state);
    const calls = store.applyBatchCalls;
    const report = await sync(
      [
        item({ article: '96611630', quantity: 4 }),
        item({ article: 'NEW-1', quantity: 2 }),
      ],
      true,
    );
    expect(report.meta.mode).toBe('dry-run');
    expect(report.summary).toMatchObject({ toUpdate: 1, toCreate: 1 });
    expect(store.applyBatchCalls).toBe(calls);
    expect(db.state).toEqual(before);
  });

  it('is idempotent: the same snapshot again writes nothing', async () => {
    const { store, importFile, sync } = setup();
    await importFile([['96611630', 'Амортизатор', '115', '690']]);
    const items = [
      item({ article: '96611630', quantity: 4 }),
      item({ article: 'NEW-1', quantity: 2 }),
    ];
    await sync(items);
    const calls = store.applyBatchCalls;
    const again = await sync(items);
    expect(again.summary).toMatchObject({
      alreadyLinked: 2,
      unchanged: 2,
      toUpdate: 0,
      toCreate: 0,
    });
    expect(store.applyBatchCalls).toBe(calls);
  });

  it('owns what it linked: the file import no longer writes its price or quantity, and still syncs the rest', async () => {
    const { importFile, sync, stockOf, partOf } = setup();
    await importFile([
      ['96611630', 'Амортизатор', '115', '690'],
      ['96350526', 'Стойка', '7', '520'],
    ]);
    await sync([item({ article: '96611630', quantity: 4, price: 650000 })]);

    const report = await importFile([
      ['96611630', 'Амортизатор', '999', '700'],
      ['96350526', 'Стойка', '6', '530'],
    ]);
    expect(report.summary.rowsOwnedByMarketApi).toBe(1);
    expect(stockOf('96611630')).toMatchObject({
      priceUzs: '650000',
      quantity: 4,
    });
    expect(partOf('96611630')).toMatchObject({ stockQty: 4 });
    expect(stockOf('96350526')).toMatchObject({
      priceUzs: '530000',
      quantity: 6,
    });
  });

  it('syncs a stated zero and a negative count as 0; an item without a price keeps the stored price', async () => {
    const { importFile, sync, stockOf, partOf } = setup();
    await importFile([
      ['A-1', 'Деталь 1', '5', '100000'],
      ['A-2', 'Деталь 2', '5', '100000'],
    ]);
    const report = await sync([
      item({ article: 'A-1', quantity: -2 }),
      item({ article: 'A-2', quantity: 3, price: null }),
    ]);
    expect(stockOf('A-1').quantity).toBe(0);
    expect(partOf('A-1')).toMatchObject({ stockQty: 0, inStock: false });
    expect(stockOf('A-2')).toMatchObject({ priceUzs: '100000', quantity: 3 });
    const codes = report.rows.flatMap((r) => r.issues.map((i) => i.code));
    expect(codes).toEqual(
      expect.arrayContaining(['negative_quantity', 'no_price_kept']),
    );
  });

  it('reports items that fail the boundary check and items the import rules reject, writing neither', async () => {
    const { db, sync } = setup();
    const report = await sync([
      { id: 'x', code: '', quantity: 1, price: 1, currency: 'сум' },
      item({ article: 'USD-1', currency: 'USD' }),
      item({ article: 'U-1', unit: '1', quantity: 2 }),
    ]);
    expect(report.summary).toMatchObject({ invalidItems: 2, rejected: 1 });
    expect(db.state.stocks).toEqual([]);
  });

  it('refuses to write without the linked BUSINESS seller', async () => {
    const db = new FakeDb({ ...driversVillageFixture(), sellers: [] });
    const store = new FakeDriversVillageStore(db);
    const projection = new CatalogProjectionService(
      fakeCatalogPrisma(db).prisma,
    );
    const report = await new DriversVillageMarketSyncService(
      store,
      projection,
    ).run(snapshot([item({ article: 'N-1', quantity: 1 })]), {
      dryRun: false,
      source: 'dv.example',
    });
    expect(report.meta.aborted).toBe(true);
    expect(store.applyBatchCalls).toBe(0);
  });
});
