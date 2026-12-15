/**
 * Read-only client of the Driver's Village 1C market API (GET /autoparts).
 *
 * Reads the WHOLE list, page by page, and accepts it only when it is one
 * consistent snapshot: every page reports the same `total`, the items add up to
 * it, and no item id repeats. 1C pages by name, so an item renamed while the
 * pages are read would shift between them — such a read is refused rather
 * than taken as "the item is gone". Never calls a write endpoint (stock/out).
 */
import { IMPORT_LIMITS } from '../drivers-village.constants';

export interface MarketClientOptions {
  /** e.g. https://host/api/market — https only. */
  baseUrl: string;
  /** Sent as X-Market-Key when set (the API reads it on write endpoints today). */
  key?: string;
  /** Items per page; the API caps it at 500. */
  pageSize?: number;
  /** Per request. The API takes 2–18 s per page (2026-12-15). */
  timeoutMs?: number;
  /** Further attempts per page after a network error, timeout or 5xx. */
  retries?: number;
  retryDelayMs?: number;
  /** Largest list accepted. */
  maxItems?: number;
  fetchImpl?: typeof fetch;
  log?: (message: string) => void;
}

export interface MarketSnapshot {
  /** The raw items, validated one by one later (dv-market.items.ts). */
  items: unknown[];
  total: number;
  pages: number;
  fetchedAt: Date;
}

export class MarketFetchError extends Error {}

const DEFAULTS = {
  pageSize: 500,
  timeoutMs: 60_000,
  retries: 3,
  retryDelayMs: 2_000,
};

/** Larger than any page the API sends (~260 KB for 500 items). */
const MAX_PAGE_BYTES = 20 * 1024 * 1024;

export function marketBaseUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new MarketFetchError(`not a URL: "${raw}"`);
  }
  if (url.protocol !== 'https:')
    throw new MarketFetchError('the market API URL must be https');
  if (url.username || url.password)
    throw new MarketFetchError('the market API URL must not carry credentials');
  url.search = '';
  url.hash = '';
  url.pathname = url.pathname.replace(/\/+$/, '');
  return url;
}

export async function fetchMarketParts(
  options: MarketClientOptions,
): Promise<MarketSnapshot> {
  const o = { ...DEFAULTS, ...options };
  const fetchImpl = o.fetchImpl ?? fetch;
  const maxItems = o.maxItems ?? IMPORT_LIMITS.maxRows;
  const base = marketBaseUrl(o.baseUrl);
  const fetchedAt = new Date();

  const pageUrl = (page: number) => {
    const url = new URL(`${base.pathname}/autoparts`, base);
    url.searchParams.set('inStock', 'false');
    url.searchParams.set('page', String(page));
    url.searchParams.set('size', String(o.pageSize));
    return url;
  };

  const first = await getPage(pageUrl(0), o, fetchImpl);
  const total = first.total;
  if (total > maxItems)
    throw new MarketFetchError(
      `the API reports ${total} items; the limit is ${maxItems}`,
    );
  const pages = Math.max(1, Math.ceil(total / o.pageSize));
  const items: unknown[] = [...first.items];
  for (let page = 1; page < pages; page += 1) {
    const next = await getPage(pageUrl(page), o, fetchImpl);
    if (next.total !== total)
      throw new MarketFetchError(
        `the list changed while it was read (total ${total} on page 1, ${next.total} on page ${page + 1}) — nothing is applied; run again`,
      );
    items.push(...next.items);
    o.log?.(`page ${page + 1}/${pages}: ${items.length}/${total} items`);
  }
  if (items.length !== total)
    throw new MarketFetchError(
      `read ${items.length} items, the API reports ${total} — nothing is applied; run again`,
    );
  const ids = new Set(
    items.map((i) =>
      i && typeof i === 'object' ? (i as { id?: unknown }).id : undefined,
    ),
  );
  if (ids.size !== total)
    throw new MarketFetchError(
      `${total - ids.size} item id(s) repeat across pages (the list shifted while it was read) — nothing is applied; run again`,
    );
  return { items, total, pages, fetchedAt };
}

interface Page {
  total: number;
  items: unknown[];
}

async function getPage(
  url: URL,
  o: typeof DEFAULTS & MarketClientOptions,
  fetchImpl: typeof fetch,
): Promise<Page> {
  return parsePage(await getText(url, o, fetchImpl), url);
}

/**
 * One item by its 1C id (GET /autoparts/{id}), or null when 1C has no such
 * item (404). The raw item, validated by the caller (validateItem).
 */
export async function fetchMarketItem(
  options: MarketClientOptions,
  id: string,
): Promise<unknown> {
  const o = { ...DEFAULTS, ...options };
  const base = marketBaseUrl(o.baseUrl);
  const url = new URL(
    `${base.pathname}/autoparts/${encodeURIComponent(id)}`,
    base,
  );
  const text = await getText(url, o, o.fetchImpl ?? fetch, true);
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new MarketFetchError(`${url.pathname}: the response is not JSON`);
  }
}

async function getText(
  url: URL,
  o: typeof DEFAULTS & MarketClientOptions,
  fetchImpl: typeof fetch,
): Promise<string>;
async function getText(
  url: URL,
  o: typeof DEFAULTS & MarketClientOptions,
  fetchImpl: typeof fetch,
  notFoundIsNull: true,
): Promise<string | null>;
async function getText(
  url: URL,
  o: typeof DEFAULTS & MarketClientOptions,
  fetchImpl: typeof fetch,
  notFoundIsNull = false,
): Promise<string | null> {
  let lastError = '';
  for (let attempt = 0; attempt <= o.retries; attempt += 1) {
    if (attempt > 0) await sleep(o.retryDelayMs * attempt);
    let response: Response;
    try {
      response = await fetchImpl(url, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          ...(o.key ? { 'X-Market-Key': o.key } : {}),
        },
        // The key must never follow a redirect to another host.
        redirect: 'error',
        signal: AbortSignal.timeout(o.timeoutMs),
      });
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
      continue;
    }
    if (response.status >= 500 || response.status === 429) {
      lastError = `HTTP ${response.status}`;
      continue;
    }
    if (notFoundIsNull && response.status === 404) return null;
    if (!response.ok)
      throw new MarketFetchError(`${url.pathname}: HTTP ${response.status}`);
    const text = await response.text();
    if (text.length > MAX_PAGE_BYTES)
      throw new MarketFetchError(`${url.pathname}: page larger than expected`);
    return text;
  }
  throw new MarketFetchError(
    `${url.pathname}?${url.searchParams.toString()}: ${o.retries + 1} attempts failed (${lastError})`,
  );
}

function parsePage(text: string, url: URL): Page {
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new MarketFetchError(`${url.pathname}: the response is not JSON`);
  }
  const page = body as { total?: unknown; items?: unknown };
  if (
    !page ||
    typeof page !== 'object' ||
    !Number.isSafeInteger(page.total) ||
    (page.total as number) < 0 ||
    !Array.isArray(page.items)
  )
    throw new MarketFetchError(
      `${url.pathname}: unexpected response shape (expected { total, items[] })`,
    );
  return { total: page.total as number, items: page.items };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
