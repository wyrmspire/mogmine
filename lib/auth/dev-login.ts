// Server only. Never import from a "use client" file.
// Dev-mode sign-in override (Chris, 2026-12-18): lets Tappy's browser checks reach owner pages (/eye)
// without the emailed magic-link round trip while MogMine is in dev mode. Triple-gated, fail-closed:
//   1. DEV_LOGIN_ENABLED must be exactly "true".
//   2. The request must carry ?key= matching DEV_LOGIN_KEY (timing-safe compare; the key never leaves env).
//   3. It signs in ONLY the fixed user in DEV_LOGIN_USER_ID — never a user id or email from the request.
// Disabled or wrong key answers 404 (not 401), so the route's existence is not advertised.
// Session minting reuses Supabase's own machinery exactly as lib/agent/server-auth.ts does for agent keys
// (admin getUserById -> generateLink magiclink -> anon verifyOtp; no email is sent). This app has no
// SSR/cookie auth: its browser client runs the implicit flow and reads `#access_token` from /login itself
// (lib/persistence/supabase-client.ts), so success is a 302 to /login carrying the session in the hash —
// the same shape a real magic link lands in. Every use is logged server-side (timestamp only, never the key).
import { createClient } from "@supabase/supabase-js";
import { createHash, timingSafeEqual } from "node:crypto";
import { loginRedirectUrl } from "./auth.ts";

export interface DevLoginEnv {
  enabled?: string;
  key?: string;
  userId?: string;
  url?: string;
  anonKey?: string;
  serviceKey?: string;
}

interface DevLoginSession {
  access_token: string;
  refresh_token: string;
  expires_in?: number;
  expires_at?: number;
  token_type?: string;
}

/** The service-role admin client, narrowed to the two calls this module makes (mirrors server-auth.ts). */
export interface DevLoginAdminLike {
  auth: {
    admin: {
      getUserById(id: string): PromiseLike<{ data: { user: { email?: string | null } | null } | null; error: { message: string } | null }>;
      generateLink(args: { type: "magiclink"; email: string }): PromiseLike<{
        data: { properties?: { hashed_token?: string } | null } | null;
        error: { message: string } | null;
      }>;
    };
  };
}

/** The anon client, narrowed to the one session call. Its own session is never used for data. */
export interface DevLoginAnonLike {
  auth: {
    verifyOtp(args: { token_hash: string; type: "magiclink" }): PromiseLike<{
      data: { session: DevLoginSession | null } | null;
      error: { message: string } | null;
    }>;
  };
}

/** Injectable for tests. `defaultDevLoginDeps()` builds the real clients from `process.env`. */
export interface DevLoginDeps {
  env: DevLoginEnv;
  admin: DevLoginAdminLike | null;
  anon: DevLoginAnonLike | null;
  log(message: string): void;
  now(): Date;
}

/** The active config, or null when the override is off or incompletely configured (fail closed). */
export function devLoginConfig(env: DevLoginEnv): { key: string; userId: string } | null {
  if (env.enabled !== "true") return null;
  const key = env.key?.trim();
  const userId = env.userId?.trim();
  if (!key || !userId) return null;
  if (!env.url?.trim() || !env.anonKey?.trim() || !env.serviceKey?.trim()) return null;
  return { key, userId };
}

/** Timing-safe key check, digest-first like lib/market-data/cron-auth.ts so length leaks nothing. */
export function devLoginKeyMatches(provided: string | null, configured: string): boolean {
  if (!provided) return false;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(provided), digest(configured));
}

function readDevLoginEnv(): DevLoginEnv {
  return {
    enabled: process.env.DEV_LOGIN_ENABLED,
    key: process.env.DEV_LOGIN_KEY,
    userId: process.env.DEV_LOGIN_USER_ID,
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    anonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
}

const AUTH_OPTIONS = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } as const;

/** Real deps from the environment. Clients are built only when the override is fully configured. */
export function defaultDevLoginDeps(): DevLoginDeps {
  const env = readDevLoginEnv();
  let admin: DevLoginAdminLike | null = null;
  let anon: DevLoginAnonLike | null = null;
  if (devLoginConfig(env)) {
    const url = env.url as string;
    admin = createClient(url, env.serviceKey as string, { auth: AUTH_OPTIONS }) as unknown as DevLoginAdminLike;
    anon = createClient(url, env.anonKey as string, { auth: AUTH_OPTIONS }) as unknown as DevLoginAnonLike;
  }
  return { env, admin, anon, log: (message) => console.info(message), now: () => new Date() };
}

function notFound(): Response {
  return new Response("Not Found", { status: 404, headers: { "Cache-Control": "no-store" } });
}

function failed(deps: DevLoginDeps): Response {
  deps.log(`[dev-login] ${deps.now().toISOString()} dev login attempt failed`);
  return new Response("Dev login failed", { status: 500, headers: { "Cache-Control": "no-store" } });
}

/**
 * The whole route. 404 when disabled, unconfigured, or the key is wrong; 302 to /login with the
 * configured owner's session in the hash when the key is right. Request parameters other than `key`
 * are ignored — in particular no user id or email is ever taken from the request.
 */
export async function handleDevLogin(request: Request, deps: DevLoginDeps): Promise<Response> {
  const config = devLoginConfig(deps.env);
  if (!config) return notFound();
  const url = new URL(request.url);
  if (!devLoginKeyMatches(url.searchParams.get("key"), config.key)) return notFound();
  if (!deps.admin || !deps.anon) return notFound();
  try {
    const user = await deps.admin.auth.admin.getUserById(config.userId);
    const email = user.data?.user?.email;
    if (user.error || !email) return failed(deps);
    const link = await deps.admin.auth.admin.generateLink({ type: "magiclink", email });
    const hashed = link.data?.properties?.hashed_token;
    if (link.error || !hashed) return failed(deps);
    const verified = await deps.anon.auth.verifyOtp({ token_hash: hashed, type: "magiclink" });
    const session = verified.data?.session;
    if (verified.error || !session) return failed(deps);
    deps.log(`[dev-login] ${deps.now().toISOString()} dev login used`);
    const expiresIn = session.expires_in
      ?? (session.expires_at ? Math.max(0, session.expires_at - Math.floor(deps.now().getTime() / 1000)) : 3600);
    const hash = new URLSearchParams({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
      expires_in: String(expiresIn),
      token_type: session.token_type ?? "bearer",
      type: "magiclink",
    });
    return new Response(null, {
      status: 302,
      headers: { Location: `${loginRedirectUrl(url.origin)}#${hash.toString()}`, "Cache-Control": "no-store" },
    });
  } catch {
    return failed(deps);
  }
}
