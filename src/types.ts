export interface DurableObjectIdLike {}

export interface DurableObjectStubLike {
  fetch(request: Request): Promise<Response>;
}

export interface DurableObjectNamespaceLike {
  idFromName(name: string): DurableObjectIdLike;
  get(id: DurableObjectIdLike): DurableObjectStubLike;
}

export interface DurableObjectStorageLike {
  get<T = unknown>(key: string): Promise<T | undefined>;
  put<T = unknown>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<boolean>;
}

export interface DurableObjectStateLike {
  storage: DurableObjectStorageLike;
  acceptWebSocket?(socket: unknown, tags?: string[]): void;
  getWebSockets?(tag?: string): unknown[];
  waitUntil?(promise: Promise<unknown>): void;
}

export interface Env {
  CONFIG_STORE: DurableObjectNamespaceLike;
  BROWSER_BRIDGE: DurableObjectNamespaceLike;
  ADMIN_TOKEN?: string;
  MCP_AUTH_TOKEN?: string;
  OAUTH_SIGNING_KEY?: string;
  BRIDGE_SIGNING_KEY?: string;
  ALLOWED_ADMIN_ORIGINS?: string;
}


export interface OAuthClientRecord {
  clientId: string;
  clientName: string;
  redirectUris: string[];
  tokenEndpointAuthMethod: "none";
  createdAt: number;
}

export interface OAuthCodeRecord {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  resource: string;
  scope: string;
  expiresAt: number;
}

export interface OAuthTicketRecord {
  expiresAt: number;
}

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: unknown;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export interface BridgeTicketPayload {
  typ: "desktop-bridge";
  clientId: string;
  browserName: string;
  iat: number;
  exp: number;
  jti: string;
}

export interface BridgeInvocation {
  id: string;
  taskId?: string;
  name: string;
  arguments: Record<string, unknown>;
  timeoutMs?: number;
  conversationId?: string;
  instanceId?: string;
}

export interface BridgeInvocationResult {
  ok: boolean;
  result?: unknown;
  error?: { name?: string; message: string; stack?: string };
  clientId?: string;
  browserName?: string;
}
