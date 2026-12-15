/**
 * Manual linking end to end over in-memory fakes: the REAL file import, API
 * sync, review file and link application. No database, no network.
 */
import { CatalogProjectionService } from '../../../catalog/projection/catalog-projection.service';
import {
  driversVillageFixture,
  FakeDb,
  FakeDriversVillageStore,
} from '../../../../test/utils/drivers-village-fake-db';
import { fakeCatalogPrisma } from '../../../../test/utils/drivers-village-fake-catalog';
import { DriversVillageImportService } from '../drivers-village-import.service';
import { DriversVillageMarketLinkService } from './dv-market-link.service';
import { reviewCsv } from './dv-market-review';
import { DriversVillageMarketSyncService } from './dv-market-sync.service';

const FILE = Buffer.from(
  [
    'code_1c\tname\tquantity\tunit\tprice\tvehicle_make\tvehicle_model',
    '09025229\tФильтр масляный D3\t72\tшт.\t50000\tCHEVROLET\tCOBALT',
  ].join('\r'),
  'utf-8',
);

const apiItem = (code: string, name: string, quantity: number) => ({
  id: `id-${code}`,
  code,
  article: '09025229',
  name,
  unit: 'шт.',
  group: 'Масляные фильтры',
  quantity,
  price: 45000,
  currency: 'сум',
  updatedAt: '2026-12-15T05:14:30Z',
});

const ITEMS = [
  apiItem('00-00074303', 'Фильтр масляный D3', 5),
  apiItem('00-00081091', 'Фильтр масляный D3 AUTONEED', 100),
];
const snapshot = {
  items: ITEMS,
  total: ITEMS.length,
  pages: 1,
  fetchedAt: new Date('2026-12-15T06:00:00Z'),
};

function setup(
  lookup = (id: string): Promise<unknown> =>
    Promise.resolve(ITEMS.find((i) => i.id === id) ?? null),
) {
  const db = new FakeDb(driversVillageFixture());
  const store = new FakeDriversVillageStore(db);
  const projection = new CatalogProjectionService(fakeCatalogPrisma(db).prisma);
  const file = new DriversVillageImportService(store, projection);
  const sync = new DriversVillageMarketSyncService(store, projection);
  const links = new DriversVillageMarketLinkService(store, lookup);
  const stockOf = (code: string) =>
    db.state.stocks.find((s) => s.sourceCode === code);
  const syncRun = (dryRun: boolean) =>
    sync.run(snapshot, { dryRun, source: 'dv.example' });
  /** The review file with `link` = 1 on the row of `itemCode`. */
  const marked = async (itemCode: string) => {
    const report = await syncRun(true);
    const rows = await links.review(report, snapshot);
    for (const r of rows) if (r.item_code === itemCode) r.link = '1';
    return Buffer.from(reviewCsv(rows), 'utf-8');
  };
  return { db, store, file, links, stockOf, syncRun, marked };
}

describe('Driver’s Village market API — manual links', () => {
  it('a person links the folded position; the next sync owns it and creates the article’s other item', async () => {
    const { file, links, stockOf, syncRun, marked } = setup();
    await file.run(FILE, 'dv.txt', { dryRun: false });
    const first = await syncRun(false);
    expect(first.summary.skipped.shared_article).toBe(2);
    expect(stockOf('09025229')).toMatchObject({ quantity: 72 });

    const csv = await marked('00-00074303');
    const dry = await links.apply(csv, { dryRun: true });
    expect(dry.toLink).toEqual([
      {
        stockId: stockOf('09025229')!.id,
        sourceCode: '09025229',
        itemCode: '00-00074303',
      },
    ]);
    expect(stockOf('09025229')!.sourceItemCode).toBeUndefined();

    const applied = await links.apply(csv, { dryRun: false });
    expect(applied.written).toBe(1);
    // The link alone: price and quantity wait for the sync.
    expect(stockOf('09025229')).toMatchObject({
      sourceItemCode: '00-00074303',
      quantity: 72,
    });

    const next = await syncRun(false);
    expect(next.summary).toMatchObject({ alreadyLinked: 1, toCreate: 1 });
    expect(stockOf('09025229')).toMatchObject({
      quantity: 5,
      priceUzs: '45000',
    });
    expect(stockOf('_00-00081091')).toMatchObject({
      sourceItemCode: '00-00081091',
      quantity: 100,
    });

    // The file no longer writes the linked position.
    const again = await file.run(FILE, 'dv.txt', { dryRun: false });
    expect(again.summary.rowsOwnedByMarketApi).toBe(1);
    expect(stockOf('09025229')!.quantity).toBe(5);

    // Applying the same file again is a no-op.
    const repeat = await links.apply(csv, { dryRun: false });
    expect(repeat).toMatchObject({
      written: null,
      unchanged: [expect.anything()],
    });
  });

  it('refuses a pair whose item 1C no longer holds under that code, and writes nothing', async () => {
    const { file, links, store, stockOf, marked } = setup((id) =>
      Promise.resolve(
        id === 'id-00-00074303' ? { ...ITEMS[0], code: '00-99999999' } : null,
      ),
    );
    await file.run(FILE, 'dv.txt', { dryRun: false });
    const csv = await marked('00-00074303');
    const calls = store.applyBatchCalls;
    const report = await links.apply(csv, { dryRun: false });
    expect(report.refused.map((r) => r.reason)).toEqual([
      '1C item id-00-00074303 now has code 00-99999999, not 00-00074303',
    ]);
    expect(report.written).toBeNull();
    expect(store.applyBatchCalls).toBe(calls);
    expect(stockOf('09025229')!.sourceItemCode).toBeUndefined();
  });

  it('aborts on a file that is not a review file', async () => {
    const { links } = setup();
    const report = await links.apply(Buffer.from('a;b\n1;2\n'), {
      dryRun: false,
    });
    expect(report.aborted).toBe(true);
  });
});
