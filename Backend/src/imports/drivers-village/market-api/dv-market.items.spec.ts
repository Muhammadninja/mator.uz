import {
  itemQuantity,
  itemRow,
  itemScope,
  priceCell,
  validateItem,
  type MarketItem,
} from './dv-market.items';

const base: MarketItem = {
  id: 'g1',
  code: '00-00044068',
  article: '69401119745222',
  name: '3TON JET Промывка двигателя',
  unit: 'шт.',
  group: 'Запчасти',
  model: null,
  modelId: null,
  quantity: 4,
  price: 50000,
  currency: 'сум',
  updatedAt: null,
};

describe('market API items', () => {
  it('validates the boundary: code, numbers and currency', () => {
    expect(
      validateItem({ ...base, updatedAt: '2026-12-15T05:14:30Z' }),
    ).toEqual({
      ok: true,
      item: { ...base, updatedAt: new Date('2026-12-15T05:14:30Z') },
    });
    expect(validateItem(null).ok).toBe(false);
    expect(validateItem({ ...base, code: '  ' }).ok).toBe(false);
    expect(validateItem({ ...base, quantity: '4' }).ok).toBe(false);
    expect(validateItem({ ...base, price: 'x' }).ok).toBe(false);
    expect(validateItem({ ...base, currency: 'USD' }).ok).toBe(false);
    expect(validateItem({ ...base, currency: '' }).ok).toBe(true);
    expect(validateItem({ ...base, price: null })).toMatchObject({
      ok: true,
      item: { price: null },
    });
  });

  it('puts cars, the basket and furniture out of scope, and leaves VW/SsangYong groups to the file', () => {
    expect(itemScope({ group: 'Запчасти' })).toBe('part');
    expect(itemScope({ group: null })).toBe('part');
    for (const g of [
      'Автомобили (UzAuto Motors)',
      'TRADE IN автомобили',
      'Корзина',
      'Мебель (Китай)',
    ])
      expect(itemScope({ group: g })).toBe('not_a_part');
    for (const g of ['sklad1', 'Ssang Yong Автозапчасти', 'SSANG YONG'])
      expect(itemScope({ group: g })).toBe('file_owned');
  });

  it('counts whole units, never negative', () => {
    expect(itemQuantity({ quantity: 5.7 })).toBe(5);
    expect(itemQuantity({ quantity: 2.9999999999999996 })).toBe(3);
    expect(itemQuantity({ quantity: -3 })).toBe(0);
  });

  it('reads a float price back to its exact 2-decimal value, never rounding a real third decimal', () => {
    expect(priceCell(50000)).toBe('50000.00');
    expect(priceCell(12345.670000000002)).toBe('12345.67');
    expect(priceCell(1.005)).toBe('1.005');
  });

  it('turns an item into the importer row: API price as given (no ×1000), fractions rounded down', () => {
    const { row, issues } = itemRow(
      { ...base, price: 70, quantity: 5.7 },
      3,
      '69401119745222',
    );
    expect(row).toMatchObject({
      code1c: '69401119745222',
      priceUzs: '70.00',
      priceScaled: false,
      quantity: 5,
      unit: 'PCS',
      sourcePartNumber: '69401119745222',
      vehicle: { kind: 'none' },
    });
    expect(issues.map((i) => i.code)).toEqual(
      expect.arrayContaining(['price_below_1000_uzs', 'quantity_rounded_down']),
    );
  });

  it('keeps the stored price for an item without one, and rejects an unknown unit', () => {
    expect(
      itemRow({ ...base, price: null }, 1, 'X-1', '12000.00').row,
    ).toMatchObject({ priceUzs: '12000.00' });
    expect(itemRow({ ...base, price: null }, 1, 'X-1').row).toBeNull();
    expect(itemRow({ ...base, unit: '1' }, 1, 'X-1').row).toBeNull();
    expect(itemRow({ ...base, unit: 'литр' }, 1, 'X-1').row?.unit).toBe('L');
  });
});
