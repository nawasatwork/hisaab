/**
 * Just enough of the browser's Cache Storage for the service worker tests:
 * entries keyed by URL, kept in insertion order (as browsers return keys).
 */

const keyOf = (request: RequestInfo | URL) =>
  typeof request === "string" ? request : request instanceof URL ? request.href : request.url;

export class FakeCache {
  readonly entries = new Map<string, Response>();

  async match(request: RequestInfo | URL): Promise<Response | undefined> {
    return this.entries.get(keyOf(request))?.clone();
  }

  async put(request: RequestInfo | URL, response: Response): Promise<void> {
    const key = keyOf(request);
    // Read the body now, like a browser does: a stream that fails rejects put().
    const body = await response.arrayBuffer();
    this.entries.delete(key);
    this.entries.set(
      key,
      new Response(body, { status: response.status, headers: new Headers(response.headers) }),
    );
  }

  async delete(request: RequestInfo | URL): Promise<boolean> {
    return this.entries.delete(keyOf(request));
  }

  async keys(): Promise<Request[]> {
    return [...this.entries.keys()].map((url) => new Request(url));
  }
}

export class FakeCacheStorage {
  readonly stores = new Map<string, FakeCache>();

  async open(name: string): Promise<FakeCache> {
    let cache = this.stores.get(name);
    if (!cache) {
      cache = new FakeCache();
      this.stores.set(name, cache);
    }
    return cache;
  }

  async delete(name: string): Promise<boolean> {
    return this.stores.delete(name);
  }

  async has(name: string): Promise<boolean> {
    return this.stores.has(name);
  }

  async keys(): Promise<string[]> {
    return [...this.stores.keys()];
  }

  /** Synchronous peek for assertions. */
  urls(name: string): string[] {
    return [...(this.stores.get(name)?.entries.keys() ?? [])];
  }

  asCacheStorage(): CacheStorage {
    return this as unknown as CacheStorage;
  }
}

/** A same-origin response as the browser hands it to a worker (type "basic"). */
export function basic(body: string, init: ResponseInit & { redirected?: boolean } = {}): Response {
  const { redirected = false, ...rest } = init;
  const response = new Response(body, rest);
  Object.defineProperty(response, "type", { value: "basic" });
  Object.defineProperty(response, "redirected", { value: redirected });
  return response;
}

export const html = (body: string, init: ResponseInit & { redirected?: boolean } = {}) =>
  basic(body, {
    ...init,
    headers: { "content-type": "text/html; charset=utf-8", ...init.headers },
  });

/** What a navigation with redirect "manual" gets back for a redirect: no status, no body. */
export function opaqueRedirect(): Response {
  const response = new Response(null, { status: 200 });
  Object.defineProperty(response, "type", { value: "opaqueredirect" });
  Object.defineProperty(response, "status", { value: 0 });
  return response;
}
