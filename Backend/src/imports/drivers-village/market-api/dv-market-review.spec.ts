import type { ExistingPosition } from '../drivers-village.types';
import type { MarketItem } from './dv-market.items';
import { emptyMarketReport, type MarketRowReport } from './dv-market.report';
import {
  itemRefusal,
  planManualLinks,
  readReviewCsv,
  REVIEW_COLUMNS,
  reviewCsv,
  reviewRows,
  type ChosenLink,
} from './dv-market-review';

const item = (code: string, fields: Partial<MarketItem> = {}): MarketItem => ({
  id: `id-${code}`,
  code,
  article: '09025229',
  name: 'Фильтр масляный D3',
  unit: 'шт.',
  group: 'Масляные фильтры',
  model: null,
  modelId: null,
  quantity: 0,
  price: 50000,
  currency: 'сум',
  updatedAt: null,
  ...fields,
});

const position = (
  stockId: number,
  sourceCode: string,
  title: string,
): ExistingPosition => ({
  stockId,
  productId: stockId + 1000,
  sourceCode,
  itemCode: null,
  priceUzs: '50000.00',
  quantity: 72,
  unit: 'PCS',
  title,
  gmNumbers: [],
  sourcePartNumber: sourceCode,
  oemNumbers: [],
  categoryId: null,
  isUniversal: false,
  models: [],
  makes: [],
  imageCount: 2,
  hasCatalogPart: true,
  catalogPart: null,
  projectionPending: null,
});

function skipped(itemCode: string, candidates: string[]): MarketRowReport {
  return {
    line: 1,
    code1c: null,
    outcome: 'unchanged',
    changes: [],
    issues: [],
    itemId: `id-${itemCode}`,
    itemCode,
    article: '09025229',
    name: '',
    group: null,
    model: null,
    skip: 'shared_article',
    candidates,
  };
}

function setup() {
  const items = [
    item('00-00074303'),
    item('00-00081091', { name: 'Фильтр масляный D3 AUTONEED', quantity: 100 }),
    item('БП-01074142', { group: 'sklad1' }),
    item('00-00061546', { group: 'TRADE IN автомобили', name: 'Damas VIN' }),
  ];
  const report = emptyMarketReport(
    true,
    'dv.example',
    'drivers-village',
    new Date(),
  );
  report.rows = [
    skipped('00-00074303', ['09025229']),
    skipped('00-00081091', ['09025229']),
  ];
  const positions = new Map([
    ['09025229', position(5, '09025229', 'Фильтр  масляный d3')],
  ]);
  return {
    rows: reviewRows(report, new Map(items.map((i) => [i.code, i])), positions),
  };
}

describe('market API review', () => {
  it('lists each candidate next to its position, suggests the one exact name, and adds file-owned twins — never cars', () => {
    const { rows } = setup();
    expect(
      rows.map((r) => [r.stock_id, r.item_code, r.suggested, r.reason, r.link]),
    ).toEqual([
      ['5', '00-00074303', '1', 'shared_article', ''],
      ['5', '00-00081091', '', 'shared_article', ''],
      ['5', 'БП-01074142', '', 'file_owned_group', ''],
    ]);
    expect(rows[0]).toMatchObject({
      position_qty: '72',
      position_photos: '2',
      item_qty: '0',
    });
  });

  it('round-trips through the CSV a person edits, also as Excel saves it again', () => {
    const { rows } = setup();
    rows[1].link = '1';
    const read = readReviewCsv(Buffer.from(reviewCsv(rows), 'utf-8'));
    expect(read).toEqual({
      ok: true,
      errors: [],
      chosen: [
        {
          line: 3,
          stockId: 5,
          sourceCode: '09025229',
          itemCode: '00-00081091',
          itemId: 'id-00-00081091',
        },
      ],
    });

    // Excel: tab-delimited, the article turned into a number — stock_id still holds.
    const tsv = [
      REVIEW_COLUMNS.join('\t'),
      REVIEW_COLUMNS.map((c) =>
        c === 'link' ? '1' : c === 'source_code' ? '9,03E+06' : rows[0][c],
      ).join('\t'),
    ].join('\r\n');
    const again = readReviewCsv(Buffer.from(tsv, 'utf-8'));
    expect(again.ok && again.chosen[0]).toMatchObject({
      stockId: 5,
      itemCode: '00-00074303',
    });
  });

  it('reports a mark other than 1 and refuses a file that is not a review file', () => {
    const { rows } = setup();
    rows[0].link = 'да';
    const read = readReviewCsv(Buffer.from(reviewCsv(rows), 'utf-8'));
    expect(read.ok && read.errors).toEqual([
      'line 2: link must be 1 or empty, not "да"',
    ]);
    expect(readReviewCsv(Buffer.from('code_1c;name\nA;B\n')).ok).toBe(false);
  });

  it('neutralizes a cell that a spreadsheet would run as a formula', () => {
    const { rows } = setup();
    rows[0].item_name = '=HYPERLINK("x")';
    expect(reviewCsv(rows)).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe('planManualLinks', () => {
  const link = (stockId: number, itemCode: string, line = 2): ChosenLink => ({
    line,
    stockId,
    sourceCode: `S${stockId}`,
    itemCode,
    itemId: `id-${itemCode}`,
  });
  const index = [
    { stockId: 1, sourceCode: 'S1', itemCode: null },
    { stockId: 2, sourceCode: 'S2', itemCode: 'C2' },
    { stockId: 3, sourceCode: 'S3', itemCode: null },
  ];

  it('writes only the link of a free position to a free item', () => {
    expect(planManualLinks([link(1, 'C1')], index)).toEqual({
      writes: [
        {
          kind: 'sync',
          code1c: 'S1',
          stockId: 1,
          priceUzs: null,
          quantity: null,
          link: 'C1',
        },
      ],
      unchanged: [],
      refused: [],
    });
  });

  it('refuses a position marked twice, an item marked twice, a missing position and a taken one', () => {
    const reasons = (links: ChosenLink[]) =>
      planManualLinks(links, index).refused.map((r) => r.reason);
    expect(reasons([link(1, 'C1'), link(1, 'C9')])).toEqual([
      'position S1 is marked for more than one item',
      'position S1 is marked for more than one item',
    ]);
    expect(reasons([link(1, 'C7'), link(3, 'C7')])).toEqual([
      '1C item C7 is marked for more than one position',
      '1C item C7 is marked for more than one position',
    ]);
    expect(reasons([link(9, 'C8')])).toEqual([
      "no Driver's Village position with stock_id 9",
    ]);
    expect(reasons([link(2, 'C5')])).toEqual([
      'position S2 is linked to 1C item C2 already',
    ]);
    expect(reasons([link(1, 'C2')])).toEqual([
      '1C item C2 is linked to position S2 already',
    ]);
  });

  it('keeps an identical existing link as unchanged', () => {
    const plan = planManualLinks([link(2, 'C2')], index);
    expect(plan).toMatchObject({ writes: [], refused: [] });
    expect(plan.unchanged).toHaveLength(1);
  });

  it('refuses an item 1C no longer has, that changed code, or that the sync does not read', () => {
    const l = link(1, 'C1');
    expect(itemRefusal(l, null)).toMatch(/no item/);
    expect(itemRefusal(l, item('C9'))).toMatch(/now has code C9/);
    expect(itemRefusal(l, item('C1', { group: 'sklad1' }))).toMatch(
      /does not read/,
    );
    expect(itemRefusal(l, item('C1'))).toBeNull();
  });
});
