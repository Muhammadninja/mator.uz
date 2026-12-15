/**
 * Small building blocks of the Driver's Village write path: the unique keys of
 * a position, the legacy number labels and the make-wide link writer. Shared
 * by the price/stock sync and the classification import; re-exported by
 * drivers-village.store.ts.
 */
import { PartNumberType, Prisma } from '@prisma/client';
import { DRIVERS_VILLAGE_SOURCE_SYSTEM } from './drivers-village.constants';

/** Derive the legacy label + flags from the labeled number lists. */
export function numberLabels(
  gm: string[],
  oem: string[],
): {
  partNumberType: PartNumberType;
  isGm: boolean;
  isOem: boolean;
} {
  const partNumberType =
    gm.length > 0 && oem.length === 0
      ? PartNumberType.GM
      : oem.length > 0 && gm.length === 0
        ? PartNumberType.OEM
        : PartNumberType.UNKNOWN;
  return { partNumberType, isGm: gm.length > 0, isOem: oem.length > 0 };
}

/** The unique key of a market API link: (seller, DRIVERS_VILLAGE_1C, 1C item code). */
export const itemKey = (sellerId: number, itemCode: string) => ({
  sellerId_sourceSystem_sourceItemCode: {
    sellerId,
    sourceSystem: DRIVERS_VILLAGE_SOURCE_SYSTEM,
    sourceItemCode: itemCode,
  },
});

/** The unique key of a position: (seller, DRIVERS_VILLAGE_1C, code_1c). */
export const stockKey = (sellerId: number, code1c: string) => ({
  sellerId_sourceSystem_sourceCode: {
    sellerId,
    sourceSystem: DRIVERS_VILLAGE_SOURCE_SYSTEM,
    sourceCode: code1c,
  },
});

/**
 * A 1C item code links to one position: one that appeared on another stock after
 * planning rolls the batch back (the unique index would too, less legibly).
 */
export async function refuseLinkedItem(
  tx: Prisma.TransactionClient,
  sellerId: number,
  itemCode: string,
): Promise<void> {
  const linked = await tx.stock.findUnique({
    where: itemKey(sellerId, itemCode),
    select: { id: true },
  });
  if (linked)
    throw new Error(
      `1C item "${itemCode}" is already linked to stock ${linked.id} — re-run the sync`,
    );
}

/** ADD make-wide links (part_makes), never removing one. Idempotent. */
export async function addMakeLinks(
  tx: Prisma.TransactionClient,
  productId: number,
  makes: string[],
): Promise<void> {
  for (const make of makes) {
    const brand = await tx.brand.upsert({
      where: { name: make },
      update: {},
      create: { name: make },
      select: { id: true },
    });
    await tx.partMake.upsert({
      where: { partId_brandId: { partId: productId, brandId: brand.id } },
      update: {},
      create: { partId: productId, brandId: brand.id },
    });
  }
}
