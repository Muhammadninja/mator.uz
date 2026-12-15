import type { SourceIndexEntry } from '../drivers-village.store';
import { resolveLinks, type LinkItem } from './dv-market.linker';

const entry = (
  stockId: number,
  sourceCode: string,
  itemCode: string | null = null,
): SourceIndexEntry => ({ stockId, sourceCode, itemCode });

const decide = (items: LinkItem[], index: SourceIndexEntry[], all = items) =>
  resolveLinks(items, all, index);

describe('market API links', () => {
  it('a position already linked to the 1C code is it, whatever its article now', () => {
    expect(
      decide([{ code: 'C1', article: 'NEW-ART' }], [entry(1, 'OLD', 'C1')]),
    ).toEqual([{ kind: 'linked', stockId: 1, sourceCode: 'OLD' }]);
  });

  it('links by a unique article, by `_`+code and by the bare code', () => {
    expect(
      decide(
        [
          { code: 'C1', article: 'A1' },
          { code: 'C2', article: '' },
          { code: '00-00001431', article: '' },
        ],
        [entry(1, 'A1'), entry(2, '_C2'), entry(3, '00-00001431')],
      ),
    ).toEqual([
      { kind: 'link', stockId: 1, sourceCode: 'A1', via: 'article' },
      { kind: 'link', stockId: 2, sourceCode: '_C2', via: 'code' },
      { kind: 'link', stockId: 3, sourceCode: '00-00001431', via: 'code' },
    ]);
  });

  it('an article on several items — cars and file-owned groups included — is never a link', () => {
    const parts = [{ code: 'C1', article: 'A1' }];
    const all = [...parts, { code: 'CAR', article: 'A1' }];
    expect(decide(parts, [entry(1, 'A1')], all)).toEqual([
      expect.objectContaining({ kind: 'skip', reason: 'shared_article' }),
    ]);
  });

  it('a shared article with no stored position creates under `_`+code', () => {
    const items = [
      { code: 'C1', article: 'A1' },
      { code: 'C2', article: 'A1' },
    ];
    expect(decide(items, [])).toEqual([
      { kind: 'create', sourceCode: '_C1' },
      { kind: 'create', sourceCode: '_C2' },
    ]);
  });

  it('a new item is created under its article when unique and free', () => {
    expect(decide([{ code: 'C1', article: 'A1' }], [])).toEqual([
      { kind: 'create', sourceCode: 'A1' },
    ]);
  });

  it('two candidate positions are never guessed between', () => {
    expect(
      decide(
        [{ code: 'C1', article: 'A1' }],
        [entry(1, 'A1'), entry(2, '_C1')],
      ),
    ).toEqual([
      expect.objectContaining({ kind: 'skip', reason: 'ambiguous_position' }),
    ]);
  });

  it('a candidate linked to another 1C item is left alone', () => {
    expect(
      decide([{ code: 'C2', article: 'A1' }], [entry(1, 'A1', 'C1')]),
    ).toEqual([
      expect.objectContaining({ kind: 'skip', reason: 'linked_to_other_item' }),
    ]);
  });

  it('a position two items would take is taken by neither', () => {
    expect(
      decide(
        [
          { code: 'C1', article: '' },
          { code: 'C2', article: '_C1' },
        ],
        [entry(1, '_C1')],
      ),
    ).toEqual([
      expect.objectContaining({
        kind: 'skip',
        reason: 'position_claimed_twice',
      }),
      expect.objectContaining({
        kind: 'skip',
        reason: 'position_claimed_twice',
      }),
    ]);
  });

  it('a 1C code on two items is skipped on both', () => {
    expect(
      decide(
        [
          { code: 'C1', article: 'A1' },
          { code: 'C1', article: 'A2' },
        ],
        [],
      ).map((d) => d.kind),
    ).toEqual(['skip', 'skip']);
  });

  it('once a person linked the folded position, the article’s other items are new under `_`+code', () => {
    const items = [
      { code: 'C1', article: 'A1' },
      { code: 'C2', article: 'A1' },
    ];
    expect(decide(items, [entry(1, 'A1', 'C1')])).toEqual([
      { kind: 'linked', stockId: 1, sourceCode: 'A1' },
      { kind: 'create', sourceCode: '_C2' },
    ]);
  });

  it('tells a person which positions a skipped item may be', () => {
    expect(
      decide(
        [
          { code: 'C1', article: 'A1' },
          { code: 'C2', article: 'A1' },
        ],
        [entry(1, 'A1')],
      ),
    ).toEqual([
      expect.objectContaining({ reason: 'shared_article', candidates: ['A1'] }),
      expect.objectContaining({ reason: 'shared_article', candidates: ['A1'] }),
    ]);
  });
});
