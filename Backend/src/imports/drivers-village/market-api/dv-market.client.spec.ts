import { fetchMarketParts, MarketFetchError } from './dv-market.client';

const BASE = 'https://dv.example/api/market';

type Handler = (url: URL, init: RequestInit) => Response | Promise<Response>;

function fakeFetch(handler: Handler) {
  const calls: { url: URL; init: RequestInit }[] = [];
  const impl = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ url, init });
    return handler(url, init);
  }) as typeof fetch;
  return { impl, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status });

/** A catalog of `total` items served `size` per page. */
function catalog(total: number) {
  const items = Array.from({ length: total }, (_, i) => ({
    id: `id-${i}`,
    code: `00-${i}`,
  }));
  return (url: URL) => {
    const page = Number(url.searchParams.get('page'));
    const size = Number(url.searchParams.get('size'));
    return json({
      total,
      page,
      size,
      items: items.slice(page * size, page * size + size),
    });
  };
}

const opts = (impl: typeof fetch) => ({
  baseUrl: BASE,
  pageSize: 2,
  retryDelayMs: 0,
  fetchImpl: impl,
});

describe('market API client', () => {
  it('reads every page of the whole list (inStock=false), read-only', async () => {
    const { impl, calls } = fakeFetch(catalog(5));
    const snap = await fetchMarketParts(opts(impl));
    expect(snap).toMatchObject({ total: 5, pages: 3 });
    expect(snap.items).toHaveLength(5);
    expect(calls.map((c) => c.url.pathname)).toEqual([
      '/api/market/autoparts',
      '/api/market/autoparts',
      '/api/market/autoparts',
    ]);
    expect(calls.map((c) => c.url.searchParams.get('page'))).toEqual([
      '0',
      '1',
      '2',
    ]);
    expect(calls.every((c) => c.init.method === 'GET')).toBe(true);
    expect(calls[0].url.searchParams.get('inStock')).toBe('false');
    expect(calls[0].init.redirect).toBe('error');
  });

  it('sends the key only when one is set', async () => {
    const a = fakeFetch(catalog(1));
    await fetchMarketParts(opts(a.impl));
    expect(a.calls[0].init.headers).not.toHaveProperty('X-Market-Key');
    const b = fakeFetch(catalog(1));
    await fetchMarketParts({ ...opts(b.impl), key: 'k' });
    expect(b.calls[0].init.headers).toHaveProperty('X-Market-Key', 'k');
  });

  it('refuses a list that changed while it was read', async () => {
    const serve = catalog(4);
    const { impl } = fakeFetch((url) =>
      url.searchParams.get('page') === '1'
        ? json({ total: 5, items: [{ id: 'x' }, { id: 'y' }] })
        : serve(url),
    );
    await expect(fetchMarketParts(opts(impl))).rejects.toThrow(/changed/);
  });

  it('refuses an item id that repeats across pages', async () => {
    const { impl } = fakeFetch(() =>
      json({ total: 4, items: [{ id: 'a' }, { id: 'b' }] }),
    );
    await expect(fetchMarketParts(opts(impl))).rejects.toThrow(/repeat/);
  });

  it('retries a 5xx or a network error, and gives up after the last attempt', async () => {
    let n = 0;
    const serve = catalog(1);
    const flaky = fakeFetch((url) => {
      n += 1;
      if (n === 1) throw new Error('socket hang up');
      if (n === 2) return json({}, 502);
      return serve(url);
    });
    await expect(fetchMarketParts(opts(flaky.impl))).resolves.toMatchObject({
      total: 1,
    });

    const down = fakeFetch(() => json({}, 503));
    await expect(
      fetchMarketParts({ ...opts(down.impl), retries: 2 }),
    ).rejects.toThrow(/3 attempts/);
    expect(down.calls).toHaveLength(3);
  });

  it('does not retry a client error, and rejects a body that is not the expected shape', async () => {
    const denied = fakeFetch(() => json({}, 401));
    await expect(fetchMarketParts(opts(denied.impl))).rejects.toThrow(
      MarketFetchError,
    );
    expect(denied.calls).toHaveLength(1);
    const odd = fakeFetch(() => json({ rows: [] }));
    await expect(fetchMarketParts(opts(odd.impl))).rejects.toThrow(/shape/);
  });

  it('accepts only an https URL without credentials', async () => {
    const { impl } = fakeFetch(catalog(1));
    for (const baseUrl of [
      'http://dv.example/api/market',
      'https://u:p@dv.example/api/market',
      'not a url',
    ])
      await expect(
        fetchMarketParts({ ...opts(impl), baseUrl }),
      ).rejects.toThrow(MarketFetchError);
  });
});
