import type {
  DurableObjectStateLike,
  OAuthClientRecord,
  OAuthCodeRecord,
  OAuthTicketRecord
} from "./types.ts";

const CLIENT_PREFIX = "oauth-client:";
const CODE_PREFIX = "oauth-code:";
const TICKET_PREFIX = "oauth-ticket:";

function json(value: unknown, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");
  headers.set("cache-control", "no-store");
  return new Response(JSON.stringify(value), { ...init, headers });
}

async function parseJson<T>(request: Request): Promise<T | null> {
  try { return (await request.json()) as T; } catch { return null; }
}

// The class name is retained so existing Cloudflare Durable Object deployments
// keep their original migration identity. It now stores only OAuth state.
export class FollowUpConfigStore {
  private readonly state: DurableObjectStateLike;
  private operationQueue: Promise<void> = Promise.resolve();

  constructor(state: DurableObjectStateLike) {
    this.state = state;
  }

  private runExclusive<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.operationQueue.then(operation, operation);
    this.operationQueue = result.then(() => undefined, () => undefined);
    return result;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/oauth/client") {
      if (request.method === "GET") {
        const clientId = url.searchParams.get("client_id");
        if (!clientId) return json({ error: "client_id is required" }, { status: 400 });
        const record = await this.state.storage.get<OAuthClientRecord>(CLIENT_PREFIX + clientId);
        return record ? json(record) : json({ error: "Unknown client" }, { status: 404 });
      }
      if (request.method === "PUT") {
        const record = await parseJson<OAuthClientRecord>(request);
        if (!record?.clientId) return json({ error: "Invalid client record" }, { status: 400 });
        await this.state.storage.put(CLIENT_PREFIX + record.clientId, record);
        return json(record, { status: 201 });
      }
      return json({ error: "Method not allowed" }, { status: 405 });
    }

    if (url.pathname === "/oauth/code") {
      if (request.method === "PUT") {
        const body = await parseJson<{ key: string; record: OAuthCodeRecord }>(request);
        if (!body?.key || !body.record) return json({ error: "Invalid code record" }, { status: 400 });
        await this.state.storage.put(CODE_PREFIX + body.key, body.record);
        return json({ ok: true }, { status: 201 });
      }
      if (request.method === "POST") {
        return this.runExclusive(async () => {
          const body = await parseJson<{ key: string }>(request);
          if (!body?.key) return json({ error: "Invalid code key" }, { status: 400 });
          const key = CODE_PREFIX + body.key;
          const record = await this.state.storage.get<OAuthCodeRecord>(key);
          if (!record) return json({ error: "Invalid authorization code" }, { status: 404 });
          await this.state.storage.delete(key);
          return json(record);
        });
      }
      return json({ error: "Method not allowed" }, { status: 405 });
    }

    if (url.pathname === "/oauth/ticket") {
      if (request.method === "PUT") {
        const body = await parseJson<{ key: string; record: OAuthTicketRecord }>(request);
        if (!body?.key || !body.record) return json({ error: "Invalid ticket record" }, { status: 400 });
        await this.state.storage.put(TICKET_PREFIX + body.key, body.record);
        return json({ ok: true }, { status: 201 });
      }
      if (request.method === "POST") {
        return this.runExclusive(async () => {
          const body = await parseJson<{ key: string }>(request);
          if (!body?.key) return json({ error: "Invalid ticket key" }, { status: 400 });
          const key = TICKET_PREFIX + body.key;
          const record = await this.state.storage.get<OAuthTicketRecord>(key);
          if (!record) return json({ error: "Invalid login ticket" }, { status: 404 });
          await this.state.storage.delete(key);
          return json(record);
        });
      }
      return json({ error: "Method not allowed" }, { status: 405 });
    }

    return json({ error: "Not found" }, { status: 404 });
  }
}
