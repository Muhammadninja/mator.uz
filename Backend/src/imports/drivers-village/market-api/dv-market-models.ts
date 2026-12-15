/**
 * The 1C model table: which vehicle a market API item fits, by its 1C model
 * GUID (`modelId`). Owner-approved 2026-12-15 (step 4). Pure: no I/O.
 *
 * The 1C model tree cannot be read as make > model: models are filed under
 * other models (CHEVROLET > ONIX > CHEVROLET > LACETTI), trims sit where models
 * do (COBALT > R4-ELEGANT-AT…), makes are misspelled (СORANDO with a Cyrillic
 * С) or are folders (TOYOTA CAMRI > ПРОЧИЕ > CADDY). So every GUID is decided
 * here by hand, once, and nothing is derived from the tree.
 *
 * An entry names the vehicle in the 1C FILE's codes (vehicle_make /
 * vehicle_model, e.g. CHEVROLET / DAMAS-2): the item then goes through the
 * same row parser and vehicle mapper (drivers-village-vehicle.mapper) as a
 * file row, so a generation collapses into its base model exactly as it does
 * there. A trim maps to its model. `none` = decided: no vehicle, with why —
 * a make alone is too broad, and a variant whose parts differ is not its base.
 *
 * Only a NEW position takes its vehicles from here: a linked position's
 * vehicles are never written by the sync. A GUID not in the table is
 * reported (summary.unknownModels) and its item created without vehicles —
 * add it here.
 *
 * Generated from GET /models and the full /autoparts list of 2026-12-15:
 * every GUID an item used then (115). The comment is the GUID's path in the
 * 1C tree.
 */
import type { MarketItem } from './dv-market.items';

/** [1C make code, 1C model code], or no vehicle and why. */
export type ModelFit =
  readonly [make: string, model: string] | { none: string };

export const MODEL_TABLE: Readonly<Record<string, ModelFit>> = {
  '77c40eb8-e1a4-11e8-9bdd-74d02b126e33': ['CHEVROLET', 'LACETTI'], // CHEVROLET > ONIX > CHEVROLET > LACETTI
  '77c40eb3-e1a4-11e8-9bdd-74d02b126e33': ['CHEVROLET', 'COBALT'], // CHEVROLET > ONIX > CHEVROLET > COBALT
  'b7037a86-c968-11ee-9a96-000c292f5366': ['CHEVROLET', 'NEXIA 2'], // CHEVROLET > NEXIA 2
  '77c40eb4-e1a4-11e8-9bdd-74d02b126e33': ['CHEVROLET', 'DAMAS-2'], // CHEVROLET > ONIX > CHEVROLET > DAMAS-2
  '77c40eb2-e1a4-11e8-9bdd-74d02b126e33': ['CHEVROLET', 'CAPTIVA'], // CHEVROLET > ONIX > CHEVROLET > CAPTIVA
  '77c40ec2-e1a4-11e8-9bdd-74d02b126e33': ['CHEVROLET', 'SPARK'], // CHEVROLET > SPARK
  '0c57352e-c969-11ee-9a96-000c292f5366': ['CHEVROLET', 'MATIZ'], // CHEVROLET > MATIZ
  '5f633106-0fee-11e9-a43d-9c8e995c5bd9': ['CHEVROLET', 'TRACKER'], // CHEVROLET > TRACKER
  '77c40ec0-e1a4-11e8-9bdd-74d02b126e33': ['CHEVROLET', 'NEXIA 3'], // CHEVROLET > ONIX > CHEVROLET > NEXIA 3
  '77c40eba-e1a4-11e8-9bdd-74d02b126e33': ['CHEVROLET', 'MALIBU-2'], // CHEVROLET > ONIX > CHEVROLET > MALIBU-2
  '77c40eb9-e1a4-11e8-9bdd-74d02b126e33': ['CHEVROLET', 'MALIBU'], // CHEVROLET > MALIBU
  '77c40eb6-e1a4-11e8-9bdd-74d02b126e33': ['CHEVROLET', 'EPICA'], // CHEVROLET > EPICA
  '77c40ec1-e1a4-11e8-9bdd-74d02b126e33': ['CHEVROLET', 'ORLANDO'], // CHEVROLET > ORLANDO
  '3dcbd0d3-2963-11ea-9627-9c8e995c5bd9': ['CHEVROLET', 'EQUINOX'], // CHEVROLET > ONIX > CHEVROLET > EQUINOX
  'e2a49c60-292c-11ea-9627-9c8e995c5bd9': ['CHEVROLET', 'TRAILBLAZER'], // CHEVROLET > ONIX > CHEVROLET > TRAILBLAZER
  '21755178-86e9-11ea-8487-9c8e995c5bd9': ['CHEVROLET', 'TRAVERSE'], // CHEVROLET > TRAVERSE
  '7e37dd9c-d6de-11ee-9a97-000c292f5366': ['CHEVROLET', 'ONIX'], // CHEVROLET > Onix
  'c651f587-b5eb-11ee-9a96-000c292f5366': ['SSANGYONG', 'TORRES'], // SsangYong > TORRES
  '4c11b643-b214-11ee-9a92-000c292f5366': ['SSANGYONG', 'REXTON'], // SsangYong > REXTON
  // SKODA > SKODA
  '69bf377a-aa11-11ee-9a92-000c292f5366': {
    none: '"SKODA" as a model: names no model, and make-wide is too broad',
  },
  'd506a1c3-e045-11ee-9a97-000c292f5366': ['VOLKSWAGEN', 'CADDY'], // BYD > VOLKSWAGEN > CADDY
  'dbb7e6fc-73ea-11ef-9a99-000c292f5366': ['CHEVROLET', 'TRACKER-2'], // CHEVROLET > TRACKER-2
  'c9cca168-c969-11ee-9a96-000c292f5366': ['CHEVROLET', 'NEXIA-1'], // CHEVROLET > NEXIA 1
  'cdd496c7-06bf-11ef-9a97-000c292f5366': ['CHEVROLET', 'TAHOE-2'], // CHEVROLET > Tahoe 2
  '77c40ec3-e1a4-11e8-9bdd-74d02b126e33': ['CHEVROLET', 'TACUMA'], // CHEVROLET > TACUMA
  'e3a46efc-6067-11eb-b592-9c8e995c5bd9': ['CHEVROLET', 'TRACKER-2'], // CHEVROLET > TRACKER-2
  '77c40ec4-e1a4-11e8-9bdd-74d02b126e33': ['DAEWOO', 'TICO'], // CHEVROLET > TICO
  'dbf1adee-8039-11f1-9aa8-000c292f5366': ['CHEVROLET', 'DAMAS-3-MOVE'], // CHEVROLET > Damas 3 Move
  '40145276-b914-11ee-9a96-000c292f5366': ['SSANGYONG', 'TORRES'], // SsangYong > TORRES
  // TORRES EVX > TORRES
  '740e1d31-798f-11f0-9aa2-000c292f5366': {
    none: 'Torres EVX: the electric Torres — drivetrain parts differ',
  },
  'a8f32406-d6bb-11ee-9a97-000c292f5366': ['CHEVROLET', 'EQUINOX'], // CHEVROLET > EQUINOX
  'b9d4badd-4316-11ea-83bf-9c8e995c5bd9': ['CHEVROLET', 'TAHOE'], // CHEVROLET > ONIX > CHEVROLET > TAHOE
  'f3c29b57-ce71-11ef-9a9a-000c292f5366': ['CHEVROLET', 'MALIBU-2'], // CHEVROLET > Malibu 2
  '6a271042-b108-11ee-9a92-000c292f5366': ['SSANGYONG', 'MUSSO'], // SsangYong > Musso
  '6b5c0a45-bd26-11ef-9a9a-000c292f5366': ['SSANGYONG', 'KORANDO'], // СORANDO > KORANDO
  'a463bda8-2400-11ef-9a97-000c292f5366': ['CHEVROLET', 'COBALT'], // CHEVROLET > COBALT
  // SKODA
  '16214bb4-28df-11ec-b5bb-9c8e995c5bd9': {
    none: 'brand SKODA without a model: make-wide is too broad',
  },
  '44204d23-d630-11ee-9a97-000c292f5366': ['CHEVROLET', 'COBALT'], // CHEVROLET > ONIX > CHEVROLET > COBALT > COBALT
  '77c40eb7-e1a4-11e8-9bdd-74d02b126e33': ['CHEVROLET', 'LABO'], // CHEVROLET > LABO
  // JETTA
  '8652b56f-f0f1-11ee-9a97-000c292f5366': {
    none: 'JETTA: Volkswagen Jetta or the Jetta brand (VS5/VS7) — unclear',
  },
  '809f2a26-4af0-11ed-b5d3-9c8e995c5bd9': ['CHEVROLET', 'ONIX'], // CHEVROLET > ONIX
  // LADA
  '11b82bb7-038a-11e9-9bf3-74d02b126e33': {
    none: 'brand LADA without a model: make-wide is too broad',
  },
  '22796d41-49b9-11ef-9a97-000c292f5366': ['CHEVROLET', 'CAPTIVA-5'], // CHEVROLET > Captiva 5
  '22b5c442-b914-11ee-9a96-000c292f5366': ['SSANGYONG', 'TORRES'], // SsangYong > TORRES
  '12690df3-03c2-11ef-9a97-000c292f5366': ['SSANGYONG', 'TIVOLI'], // SsangYong > TIVOLI
  '2bf30c11-82e0-11ef-9a99-000c292f5366': ['CHEVROLET', 'LACETTI'], // CHEVROLET > LACETTI
  '3368bb45-0a8a-11ee-b5da-9c8e995c5bd9': ['VOLKSWAGEN', 'CADDY'], // TOYOTA CAMRI > ПРОЧИЕ > CADDY
  '9e2b8fd4-b10f-11ee-9a92-000c292f5366': ['SSANGYONG', 'MUSSO'], // Musso
  'a7260167-b215-11ee-9a92-000c292f5366': ['SSANGYONG', 'REXTON'], // SsangYong > REXTON
  '1fa41a07-ddff-11ee-9a97-000c292f5366': ['CHEVROLET', 'NEXIA 3'], // CHEVROLET > ONIX > CHEVROLET > NEXIA 3
  '92ec629d-e807-11ee-9a97-000c292f5366': ['CHEVROLET', 'TRAVERSE'], // CHEVROLET > TRAVERSE > Traverse
  'b4b97fd7-aad0-11ee-9a92-000c292f5366': ['SKODA', 'KODIAQ'], // SKODA > KODIAQ
  '55c9201a-ea8d-11ee-9a97-000c292f5366': ['CHEVROLET', 'CAPTIVA-5'], // CHEVROLET > CAPTIVA 5
  // CHEVROLET > TRAVERSE > Traverse 2
  '171a4eab-7581-11ef-9a99-000c292f5366': {
    none: 'Traverse 2: a newer generation; the buyer catalog has one Traverse and no rule collapses it yet',
  },
  '1b1108cb-d593-11ef-9a9a-000c292f5366': ['SSANGYONG', 'MUSSO'], // Musso > Musso
  '2175517a-86e9-11ea-8487-9c8e995c5bd9': ['CHEVROLET', 'TRAVERSE'], // CHEVROLET > TRAVERSE > TRAVERSE
  'a87d2dcc-d6c3-11ee-9a97-000c292f5366': ['CHEVROLET', 'MALIBU-2'], // CHEVROLET > ONIX > CHEVROLET > MALIBU-2 > Malibu 2
  '6411cb01-ac32-11ec-b5c6-9c8e995c5bd9': ['CHEVROLET', 'DAMAS'], // CHEVROLET > ONIX > CHEVROLET > DAMAS
  '6963ec88-faeb-11ee-9a97-000c292f5366': ['CHEVROLET', 'CAPTIVA'], // CHEVROLET > CAPTIVA
  'c6cba282-b939-11ef-9a9a-000c292f5366': ['SSANGYONG', 'TIVOLI'], // TIVOLI
  // JAC JAC M3 PLUS
  'cc6ca605-1218-11f1-9aa6-000c292f5366': {
    none: 'JAC M3 Plus: not in the vehicle catalog',
  },
  '02649690-a369-11ec-b5c1-9c8e995c5bd9': ['KIA', 'SORENTO'], // KIA > KIA SORENTO
  '08d72037-494a-11f1-9aa7-000c292f5366': ['KIA', 'SELTOS'], // TOYOTA CAMRI > ПРОЧИЕ > KIA SELTOS
  '5bba66cd-1ddf-11ed-b5cf-9c8e995c5bd9': ['KIA', 'K5'], // KIA K5
  'af09c013-c3e0-11ee-9a96-000c292f5366': ['SSANGYONG', 'KORANDO'], // SsangYong > KORANDO
  'be9341f1-4b0a-11ef-9a97-000c292f5366': ['CHEVROLET', 'DAMAS'], // CHEVROLET > DAMAS
  'c4305c86-2ec9-11ea-919d-9c8e995c5bd9': ['CHEVROLET', 'TRAILBLAZER'], // CHEVROLET > ONIX > CHEVROLET > TRAILBLAZER > TRAILBLAZER LTZ-AT
  'ce6fa0f3-640e-11ed-b5d3-9c8e995c5bd9': ['CHEVROLET', 'TAHOE'], // CHEVROLET > ONIX > CHEVROLET > TAHOE > RST 5.3L
  // TOYOTA CAMRI > ПРОЧИЕ > KIA
  'eca0cfa7-daf9-11e2-968e-d43d7e27f4f7': { none: '"KIA" without a model' },
  'f66cff65-86f6-11ef-9a99-000c292f5366': ['CHEVROLET', 'TAHOE'], // CHEVROLET > TAHOE
  '11b858ee-909c-11f1-9aa8-000c292f5366': ['CHEVROLET', 'COBALT'], // CHEVROLET > Cobalt
  '1397cd35-6952-11ec-b5bd-9c8e995c5bd9': ['CHEVROLET', 'EQUINOX'], // CHEVROLET > ONIX > CHEVROLET > EQUINOX > EQUINOX
  'e12a3704-2031-11f0-9a9d-000c292f5366': ['GENESIS', 'G90'], // GENESIS G90
  'e19ccda2-866a-11ed-b5d4-9c8e995c5bd9': ['CHEVROLET', 'COBALT'], // CHEVROLET > ONIX > CHEVROLET > COBALT > R4-ELEGANT-AT (3 позиция экспортной комплектации) (1JX69)
  // PASSAT PRO
  '0ee09364-a07e-11f1-9aa8-000c292f5366': {
    none: 'Passat Pro: the China-market Passat, not in the vehicle catalog',
  },
  '26fe2331-2dae-11f1-9aa6-000c292f5366': ['CHEVROLET', 'NEXIA 3'], // CHEVROLET > ONIX > CHEVROLET > Nexia R3 > Nexia R3
  '377a8370-e256-11e8-9bdf-74d02b126e33': ['CHEVROLET', 'MALIBU'], // CHEVROLET > MALIBU > MALIBU 1
  '3cbac726-5e23-11ef-9a98-000c292f5366': ['CHEVROLET', 'NEXIA 3'], // CHEVROLET > ONIX > CHEVROLET > NEXIA3
  // SsangYong
  '610f347f-b108-11ee-9a92-000c292f5366': {
    none: 'brand SsangYong without a model: make-wide is too broad',
  },
  '61b271ea-c96d-11ee-9a96-000c292f5366': ['LADA', 'NIVA'], // LADA > NIVA
  '640ed06a-abfe-11ec-b5c6-9c8e995c5bd9': ['CHEVROLET', 'DAMAS-2'], // CHEVROLET > ONIX > CHEVROLET > DAMAS-2 > D2 PLUS
  '7311e871-ab0e-11ee-9a92-000c292f5366': ['SKODA', 'KODIAQ'], // SKODA > SKODA > KODIAQ
  // CHEVROLET > ESPERO
  '7c399e37-c96d-11ee-9a96-000c292f5366': {
    none: 'Espero: not in the vehicle catalog',
  },
  '7ca9ad9d-23ec-11ef-9a97-000c292f5366': ['CHEVROLET', 'EQUINOX'], // CHEVROLET > ONIX > CHEVROLET > EQUINOX
  'a229772e-9503-11ee-9a90-000c292f5366': ['CHEVROLET', 'LABO'], // CHEVROLET > LABO > LABO
  'aa60e865-43b9-11f1-9aa6-000c292f5366': ['CHEVROLET', 'DAMAS-2'], // CHEVROLET > DAMAS-2
  'b6f879b2-0086-11ef-9a97-000c292f5366': ['VOLKSWAGEN', 'TIGUAN'], // TOYOTA CAMRI > ПРОЧИЕ > TIGUAN
  'b8789f4f-2753-11ed-b5d0-9c8e995c5bd9': ['CHEVROLET', 'TRACKER-2'], // CHEVROLET > TRACKER-2 > TRECAR 2
  'cbbbe49e-4165-11ee-b5dd-9c8e995c5bd9': ['CHEVROLET', 'MONZA'], // CHEVROLET > MONZA
  // MUSSO GRAND
  'ce9427fb-50e6-11f0-9aa2-000c292f5366': {
    none: 'Musso Grand: the long-body Musso — not the same fitment',
  },
  'd1d25d7e-b939-11ef-9a9a-000c292f5366': ['SSANGYONG', 'TIVOLI'], // TIVOLI > TIVOLI
  // TOYOTA CAMRI > ПРОЧИЕ > Teramond X
  'd66ad594-b1c6-11f1-9aa8-000c292f5366': {
    none: 'Teramont X: not in the vehicle catalog',
  },
  'ddd6887b-59ab-11ed-b5d3-9c8e995c5bd9': ['CHEVROLET', 'ONIX'], // CHEVROLET > ONIX > LS MT
  '02624600-43c2-11f1-9aa6-000c292f5366': ['CHEVROLET', 'DAMAS-3-MOVE'], // CHEVROLET > DAMAS-3
  // TOYOTA CAMRI > ПРОЧИЕ > Passad Pro
  '0d5e228a-b1cd-11f1-9aa8-000c292f5366': {
    none: 'Passat Pro: the China-market Passat, not in the vehicle catalog',
  },
  '1397cd2c-6952-11ec-b5bd-9c8e995c5bd9': ['CHEVROLET', 'EQUINOX'], // CHEVROLET > ONIX > CHEVROLET > EQUINOX > EQUINOX
  '1c581251-75fc-11f1-9aa8-000c292f5366': ['CHEVROLET', 'TAHOE-2'], // CHEVROLET > ONIX > CHEVROLET > TAHOE > TAHOE 2
  '299bb6fd-46ed-11ee-b5dd-9c8e995c5bd9': ['SSANGYONG', 'KORANDO'], // KARANDO
  '2b9928f9-26b7-11ed-b5d0-9c8e995c5bd9': ['CHEVROLET', 'LACETTI'], // CHEVROLET > ONIX > CHEVROLET > LACETTI > L-OPTIMA AT
  '31d14edd-a697-11f1-9aa8-000c292f5366': ['CHEVROLET', 'TRACKER-2'], // CHEVROLET > Tracker 2
  // CHEVROLET > ONIX > CHEVROLET > DAMAS-2 > LB2
  '377a833c-e256-11e8-9bdf-74d02b126e33': {
    none: 'LB2 under DAMAS-2: unclear which vehicle it is',
  },
  '4d5370d2-c924-11f1-9aa8-000c292f5366': ['CHEVROLET', 'GENTRA'], // Gentra > Gentra
  // TOYOTA CAMRI > ПРОЧИЕ > Jetta VS5
  '54e37de4-d459-11f1-9aaa-000c292f5366': {
    none: 'Jetta VS5: Jetta brand, not in the vehicle catalog',
  },
  '5d2cfbb1-976f-11f0-9aa5-000c292f5366': ['CHEVROLET', 'DAMAS-2'], // CHEVROLET > DAMAS-2
  '5f633107-0fee-11e9-a43d-9c8e995c5bd9': ['CHEVROLET', 'TRACKER'], // CHEVROLET > TRACKER > TRKAT
  // TERAMONT PRO
  '76587467-d458-11f1-9aaa-000c292f5366': {
    none: 'Teramont Pro: not in the vehicle catalog',
  },
  // CHEVROLET > Equinox PHEV Activ 120KM
  '8e3f5a1c-b323-11f1-9aa8-000c292f5366': {
    none: 'Equinox PHEV: a different (plug-in) car from the Equinox the catalog lists',
  },
  'a1937cce-2076-11ed-b5d0-9c8e995c5bd9': ['CHEVROLET', 'SPARK'], // CHEVROLET > SPARK > LE-ELEGANT AT
  'a7ee0043-9c5c-11f1-9aa8-000c292f5366': ['CHEVROLET', 'COBALT'], // CHEVROLET > Сobalt
  'aa977d04-f3eb-11ee-9a97-000c292f5366': ['CHEVROLET', 'NEXIA 3'], // CHEVROLET > ONIX > CHEVROLET > NEXIA 3 > NEXIA 3
  // TOYOTA CAMRI > ПРОЧИЕ > Jetta VS7
  'b0e3d7f6-d459-11f1-9aaa-000c292f5366': {
    none: 'Jetta VS7: Jetta brand, not in the vehicle catalog',
  },
  // BYD
  'cb9207d8-ab0a-11ee-9a92-000c292f5366': { none: 'brand BYD without a model' },
  'e2d74aea-e0f5-11ee-9a97-000c292f5366': ['CHEVROLET', 'ONIX'], // CHEVROLET > ONIX > CHEVROLET > МТ ONIX
  // LAVIDA XR
  'fe086da2-d1c9-11f1-9aa8-000c292f5366': {
    none: 'Lavida XR: not in the vehicle catalog',
  },
  // Tharu XR
  'ffe1b976-b1cd-11f1-9aa8-000c292f5366': {
    none: 'Tharu XR: not in the vehicle catalog',
  },
};

/** What the table says about one item's vehicle. */
export type ItemFitment =
  | { kind: 'none' }
  | { kind: 'mapped'; make: string; model: string }
  | { kind: 'declined'; reason: string }
  | { kind: 'unknown'; modelId: string; model: string | null };

export function itemFitment(
  item: Pick<MarketItem, 'modelId' | 'model'>,
): ItemFitment {
  if (!item.modelId) return { kind: 'none' };
  const fit = Object.hasOwn(MODEL_TABLE, item.modelId)
    ? MODEL_TABLE[item.modelId]
    : undefined;
  if (!fit)
    return { kind: 'unknown', modelId: item.modelId, model: item.model };
  return 'none' in fit
    ? { kind: 'declined', reason: fit.none }
    : { kind: 'mapped', make: fit[0], model: fit[1] };
}

/** GUIDs the 1C model table does not cover, most items first. */
export function unknownModels(
  items: MarketItem[],
): { modelId: string; model: string | null; items: number }[] {
  const out = new Map<
    string,
    { modelId: string; model: string | null; items: number }
  >();
  for (const item of items) {
    const fit = itemFitment(item);
    if (fit.kind !== 'unknown') continue;
    const u = out.get(fit.modelId) ?? {
      modelId: fit.modelId,
      model: fit.model,
      items: 0,
    };
    u.items += 1;
    out.set(fit.modelId, u);
  }
  return [...out.values()].sort((a, b) => b.items - a.items);
}
