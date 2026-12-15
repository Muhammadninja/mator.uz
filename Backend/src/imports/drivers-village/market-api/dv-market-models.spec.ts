/**
 * The 1C model table: every entry resolves through the file's vehicle mapper,
 * the decisions it encodes, and new positions created with its vehicles end
 * to end (REAL file import, API sync and projection over in-memory fakes).
 */
import { CatalogProjectionService } from '../../../catalog/projection/catalog-projection.service';
import {
  driversVillageFixture,
  FakeDb,
  FakeDriversVillageStore,
} from '../../../../test/utils/drivers-village-fake-db';
import { fakeCatalogPrisma } from '../../../../test/utils/drivers-village-fake-catalog';
import { DriversVillageImportService } from '../drivers-village-import.service';
import { parseVehicle } from '../drivers-village-row.parser';
import { DriversVillageMarketSyncService } from './dv-market-sync.service';
import { itemFitment, MODEL_TABLE, unknownModels } from './dv-market-models';

const GUID = {
  lacetti: '77c40eb8-e1a4-11e8-9bdd-74d02b126e33',
  damas2: '77c40eb4-e1a4-11e8-9bdd-74d02b126e33',
  damas3Move: 'dbf1adee-8039-11f1-9aa8-000c292f5366',
  cobaltTrim: 'e19ccda2-' + MODEL_KEY('e19ccda2'),
  tico: '77c40ec4-e1a4-11e8-9bdd-74d02b126e33',
  equinoxPhev: '8e3f5a1c-' + MODEL_KEY('8e3f5a1c'),
  skodaBrand: '16214bb4-' + MODEL_KEY('16214bb4'),
};

/** The rest of a table GUID, by its first 8 characters. */
function MODEL_KEY(prefix: string): string {
  const keys = Object.keys(MODEL_TABLE).filter((k) => k.startsWith(prefix));
  if (keys.length !== 1) throw new Error(`no single GUID ${prefix}`);
  return keys[0].slice(prefix.length + 1);
}

const resolve = (guid: string) => {
  const fit = itemFitment({ modelId: guid, model: null });
  if (fit.kind !== 'mapped') return fit.kind;
  const problems: string[] = [];
  const { spec } = parseVehicle(fit.make, fit.model, (code) =>
    problems.push(code),
  );
  if (problems.length) return `unresolved: ${problems.join(',')}`;
  return spec.kind === 'models'
    ? spec.models.map((m) => `${spec.make}|${m}`).join(',')
    : spec.kind;
};

describe('1C model table', () => {
  it('every mapped GUID resolves through the file’s vehicle mapper to exactly one model', () => {
    const entries = Object.entries(MODEL_TABLE);
    expect(entries.length).toBe(115);
    for (const [guid, fit] of entries) {
      expect(guid).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
      );
      if ('none' in fit) {
        expect(fit.none.length).toBeGreaterThan(5);
        continue;
      }
      expect([guid, resolve(guid)]).toEqual([
        guid,
        expect.stringMatching(/^[^,|]+\|[^,|]+$/),
      ]);
    }
  });

  it('collapses generations into the base model and trims into their model, as the file does', () => {
    expect(resolve(GUID.lacetti)).toBe('Chevrolet|Lacetti');
    expect(resolve(GUID.damas2)).toBe('Chevrolet|Damas');
    expect(resolve(GUID.damas3Move)).toBe('Chevrolet|Damas');
    expect(resolve(GUID.cobaltTrim)).toBe('Chevrolet|Cobalt');
    expect(resolve(GUID.tico)).toBe('Daewoo|Tico');
  });

  it('gives no vehicle to a make alone or to a variant whose parts differ', () => {
    expect(resolve(GUID.skodaBrand)).toBe('declined');
    expect(resolve(GUID.equinoxPhev)).toBe('declined');
  });

  it('reads no model, an unknown GUID and a prototype key apart', () => {
    expect(itemFitment({ modelId: null, model: null })).toEqual({
      kind: 'none',
    });
    expect(itemFitment({ modelId: 'new-guid', model: 'GENTRA 2' })).toEqual({
      kind: 'unknown',
      modelId: 'new-guid',
      model: 'GENTRA 2',
    });
    expect(itemFitment({ modelId: 'constructor', model: null }).kind).toBe(
      'unknown',
    );
    expect(
      unknownModels([
        { modelId: 'g1', model: 'A' },
        { modelId: 'g2', model: 'B' },
        { modelId: 'g2', model: 'B' },
        { modelId: GUID.lacetti, model: 'LACETTI' },
        { modelId: null, model: null },
      ] as never),
    ).toEqual([
      { modelId: 'g2', model: 'B', items: 2 },
      { modelId: 'g1', model: 'A', items: 1 },
    ]);
  });
});

let seq = 0;
const item = (fields: Record<string, unknown>) => {
  seq += 1;
  return {
    id: `guid-${seq}`,
    code: `00-${String(seq).padStart(8, '0')}`,
    name: 'Деталь',
    article: `ART-${seq}`,
    unit: 'шт.',
    group: 'Запчасти',
    modelId: null,
    model: null,
    quantity: 2,
    price: 50000,
    currency: 'сум',
    updatedAt: '2026-12-15T05:14:30Z',
    ...fields,
  };
};

function setup() {
  const db = new FakeDb(driversVillageFixture());
  const store = new FakeDriversVillageStore(db);
  const projection = new CatalogProjectionService(fakeCatalogPrisma(db).prisma);
  const file = new DriversVillageImportService(store, projection);
  const market = new DriversVillageMarketSyncService(store, projection);
  const sync = (items: unknown[]) =>
    market.run(
      {
        items,
        total: items.length,
        pages: 1,
        fetchedAt: new Date('2026-12-15T06:00:00Z'),
      },
      { dryRun: false, source: 'dv.example' },
    );
  const fitOf = async (code: string) => {
    const p = (await store.loadPositions(7, [code])).get(code)!;
    return [...p.models, ...p.makes.map((m) => `${m}|*`)];
  };
  return { db, store, file, sync, fitOf };
}

describe('Driver’s Village market API: vehicles of new positions', () => {
  it('creates a new position with the vehicle its 1C model maps to', async () => {
    const { sync, fitOf } = setup();
    const report = await sync([
      item({
        article: 'NEW-0001',
        modelId: GUID.damas3Move,
        model: 'Damas 3 Move',
      }),
    ]);
    expect(report.summary.toCreate).toBe(1);
    expect(report.rows[0].vehicles).toEqual(['Chevrolet|Damas']);
    expect(await fitOf('NEW-0001')).toEqual(['Chevrolet|Damas']);
    expect(report.rows[0].issues).toEqual([]);
    expect(report.unknownModels).toEqual([]);
  });

  it('says when a mapped vehicle has no buyer reference row (no garage matches it yet)', async () => {
    const { sync, fitOf } = setup();
    const report = await sync([
      item({ article: 'NEW-0002', modelId: GUID.lacetti, model: 'LACETTI' }),
    ]);
    expect(await fitOf('NEW-0002')).toEqual(['Chevrolet|Lacetti']);
    expect(report.rows[0].issues.map((i) => i.code)).toEqual([
      'vehicle_not_in_reference',
    ]);
  });

  it('creates without vehicles, reported, for an unknown GUID and a declined one', async () => {
    const { sync, fitOf } = setup();
    const report = await sync([
      item({
        article: 'NEW-0003',
        modelId: 'brand-new-guid',
        model: 'GENTRA 2',
      }),
      item({ article: 'NEW-0004', modelId: GUID.skodaBrand, model: 'SKODA' }),
    ]);
    expect(report.summary.toCreate).toBe(2);
    expect(await fitOf('NEW-0003')).toEqual([]);
    expect(await fitOf('NEW-0004')).toEqual([]);
    expect(report.rows.map((r) => r.issues.map((i) => i.code))).toEqual([
      ['unknown_1c_model'],
      ['model_not_mapped'],
    ]);
    expect(report.unknownModels).toEqual([
      { modelId: 'brand-new-guid', model: 'GENTRA 2', items: 1 },
    ]);
  });

  it('never writes vehicles to a linked position, whatever its 1C model', async () => {
    const { file, sync, fitOf } = setup();
    await file.run(
      Buffer.from(
        'code_1c\tname\tquantity\tunit\tprice\tvehicle_make\tvehicle_model\r' +
          'K-1\tДеталь\t5\tшт.\t100\tCHEVROLET\tCOBALT',
        'utf-8',
      ),
      'dv.txt',
      { dryRun: false },
    );
    const report = await sync([
      item({ article: 'K-1', modelId: GUID.damas2, model: 'DAMAS-2' }),
    ]);
    expect(report.summary.toLinkByArticle).toBe(1);
    expect(report.rows[0].vehicles).toBeUndefined();
    expect(await fitOf('K-1')).toEqual(['Chevrolet|Cobalt']);
  });
});
