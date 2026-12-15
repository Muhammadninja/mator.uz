/**
 * Which stored position each market API item is — by its 1C item code, the
 * key of the API sync (owner decision 2026-12-15). Pure: no I/O.
 *
 *   1. A position already linked to the code (stocks.source_item_code) is it.
 *   2. Otherwise a position the 1C FILE stored for the same item is linked to
 *      it, once: the file's code_1c is the item's article, or `_`+1C code when
 *      the article is empty (or the bare 1C code, as older exports wrote it).
 *      The article counts only when no other API item has it: the file folded
 *      such items into one position, which no single code may take over.
 *   3. Otherwise the item is new: created (when in stock) under its article if
 *      that is unique and free, else under `_`+1C code — the file's own rule.
 *
 * Anything that is not exactly one position is never guessed: the item is
 * left out and reported for a person to decide (dv-market-review.ts), with
 * the positions it could be (`candidates`). Once a person has linked the
 * position of a shared article to one of its items, the article's other items
 * are new positions under `_`+1C code.
 */
import { code1cIssue } from '../drivers-village-code-key';
import type { SourceIndexEntry } from '../drivers-village.store';
import type { MarketItem } from './dv-market.items';

export type LinkSkip =
  /** The 1C code is on more than one API item. */
  | 'duplicate_item_code'
  /** Several stored positions could be this item. */
  | 'ambiguous_position'
  /** The only candidate is linked to another 1C item already. */
  | 'linked_to_other_item'
  /** Another item claims the same position. */
  | 'position_claimed_twice'
  /**
   * The article is on several API items, and the file stored ONE position for
   * it: which item it is (if any) is a person's call.
   */
  | 'shared_article';

export type LinkDecision =
  | { kind: 'linked'; stockId: number; sourceCode: string }
  | {
      kind: 'link';
      stockId: number;
      sourceCode: string;
      via: 'article' | 'code';
    }
  | { kind: 'create'; sourceCode: string }
  | {
      kind: 'skip';
      reason: LinkSkip;
      detail: string;
      /** code_1c of the stored positions a person may link it to; [] if none. */
      candidates: string[];
    };

export type LinkItem = Pick<MarketItem, 'code' | 'article'>;

/**
 * Decide every item of `items` (the parts in scope) against the stored
 * positions. `allItems` is the whole list read — cars and file-owned groups
 * included — so an article shared with any of them is never taken as unique.
 */
export function resolveLinks(
  items: LinkItem[],
  allItems: LinkItem[],
  index: SourceIndexEntry[],
): LinkDecision[] {
  const articleCount = countBy(allItems.map((i) => i.article).filter(Boolean));
  const codeCount = countBy(allItems.map((i) => i.code));
  const byItemCode = new Map(
    index.filter((e) => e.itemCode).map((e) => [e.itemCode!, e]),
  );
  const bySource = new Map(index.map((e) => [e.sourceCode, e]));

  const decisions = items.map((item): LinkDecision => {
    if ((codeCount.get(item.code) ?? 0) > 1)
      return {
        kind: 'skip',
        reason: 'duplicate_item_code',
        detail: `1C code ${item.code} is on ${codeCount.get(item.code)} API items`,
        candidates: [],
      };
    const linked = byItemCode.get(item.code);
    if (linked)
      return {
        kind: 'linked',
        stockId: linked.stockId,
        sourceCode: linked.sourceCode,
      };

    const unique =
      item.article !== '' && (articleCount.get(item.article) ?? 0) === 1;
    const candidates = new Map<
      number,
      { entry: SourceIndexEntry; via: 'article' | 'code' }
    >();
    for (const [key, via] of [
      [`_${item.code}`, 'code'],
      [item.code, 'code'],
      ...(unique ? [[item.article, 'article']] : []),
    ] as [string, 'article' | 'code'][]) {
      const entry = bySource.get(key);
      if (entry && !candidates.has(entry.stockId))
        candidates.set(entry.stockId, { entry, via });
    }
    if (candidates.size > 1)
      return {
        kind: 'skip',
        reason: 'ambiguous_position',
        detail: `stored positions ${[...candidates.values()].map((c) => c.entry.sourceCode).join(', ')} could all be ${item.code}`,
        candidates: [...candidates.values()].map((c) => c.entry.sourceCode),
      };
    const [only] = candidates.values();
    if (only) {
      if (only.entry.itemCode !== null)
        return {
          kind: 'skip',
          reason: 'linked_to_other_item',
          detail: `position ${only.entry.sourceCode} is linked to 1C item ${only.entry.itemCode}`,
          candidates: [],
        };
      return {
        kind: 'link',
        stockId: only.entry.stockId,
        sourceCode: only.entry.sourceCode,
        via: only.via,
      };
    }
    const folded = item.article && !unique ? bySource.get(item.article) : null;
    if (folded && folded.itemCode === null)
      return {
        kind: 'skip',
        reason: 'shared_article',
        detail: `article ${item.article} is on ${articleCount.get(item.article)} API items; the file stored one position for it`,
        candidates: [folded.sourceCode],
      };
    const articleFree =
      unique && !bySource.has(item.article) && !code1cIssue(item.article);
    return {
      kind: 'create',
      sourceCode: articleFree ? item.article : `_${item.code}`,
    };
  });

  // A position is one item's at most: every claim on a contested one is dropped.
  const claims = countBy(
    decisions.flatMap((d) =>
      d.kind === 'link' || d.kind === 'linked' ? [d.stockId] : [],
    ),
  );
  const creates = countBy(
    decisions.flatMap((d) => (d.kind === 'create' ? [d.sourceCode] : [])),
  );
  return decisions.map((d) =>
    (d.kind === 'link' && (claims.get(d.stockId) ?? 0) > 1) ||
    (d.kind === 'create' && (creates.get(d.sourceCode) ?? 0) > 1)
      ? {
          kind: 'skip',
          reason: 'position_claimed_twice',
          detail: `position ${d.sourceCode} is claimed by more than one API item`,
          candidates: d.kind === 'link' ? [d.sourceCode] : [],
        }
      : d,
  );
}

function countBy<T>(values: T[]): Map<T, number> {
  const out = new Map<T, number>();
  for (const v of values) out.set(v, (out.get(v) ?? 0) + 1);
  return out;
}
