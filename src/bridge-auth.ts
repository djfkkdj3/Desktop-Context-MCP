import { BOOTSTRAP_ADMIN_TOKEN } from "./bootstrap.ts";
import type { BridgeTicketPayload, Env } from "./types.ts";

const TICKET_TTL_SECONDS = 5 * 60;

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function encodeJson(value: unknown): string {
  return bytesToBase64Url(new TextEncoder().encode(JSON.stringify(value)));
}

function decodeJson<T>(value: string): T {
  return JSON.parse(new TextDecoder().decode(base64UrlToBytes(value))) as T;
}

function signingSecret(env: Env): string {
  return env.BRIDGE_SIGNING_KEY || env.OAUTH_SIGNING_KEY || env.ADMIN_TOKEN || BOOTSTRAP_ADMIN_TOKEN;
}

async function hmac(value: string, secret: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(value)));
}

function constantTimeEqual(left: Uint8Array, right: Uint8Array): boolean {
  if (left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index += 1) mismatch |= left[index] ^ right[index];
  return mismatch === 0;
}

export async function createBridgeTicket(
  env: Env,
  clientId: string,
  browserName: string
): Promise<{ ticket: string; expiresAt: string }> {
  const now = Math.floor(Date.now() / 1000);
  const payload: BridgeTicketPayload = {
    typ: "desktop-bridge",
    clientId,
    browserName,
    iat: now,
    exp: now + TICKET_TTL_SECONDS,
    jti: crypto.randomUUID()
  };
  const encoded = encodeJson(payload);
  const signature = bytesToBase64Url(await hmac(encoded, signingSecret(env)));
  return { ticket: `${encoded}.${signature}`, expiresAt: new Date(payload.exp * 1000).toISOString() };
}

export async function verifyBridgeTicket(ticket: string, env: Env): Promise<BridgeTicketPayload | null> {
  const [encoded, signature] = ticket.split(".");
  if (!encoded || !signature) return null;
  try {
    const expected = await hmac(encoded, signingSecret(env));
    const actual = base64UrlToBytes(signature);
    if (!constantTimeEqual(expected, actual)) return null;
    const payload = decodeJson<BridgeTicketPayload>(encoded);
    const now = Math.floor(Date.now() / 1000);
    if (
      payload.typ !== "desktop-bridge" ||
      typeof payload.clientId !== "string" ||
      typeof payload.browserName !== "string" ||
      payload.exp <= now ||
      payload.iat > now + 60
    ) return null;
    return payload;
  } catch {
    return null;
  }
}
