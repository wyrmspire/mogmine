// Dev-mode sign-in override (Chris, 2026-12-18). Ships disabled: answers 404 unless DEV_LOGIN_ENABLED
// is exactly "true" AND the request carries the DEV_LOGIN_KEY. Logic and gates live in lib/auth/dev-login.ts.
import { defaultDevLoginDeps, handleDevLogin } from "@/lib/auth/dev-login";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(request: Request) {
  return handleDevLogin(request, defaultDevLoginDeps());
}
