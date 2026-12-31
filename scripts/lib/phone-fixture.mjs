// A made-up signed-in session and made-up EYE cards for scripts/check-phone-use.mjs.
// Every request to the database is answered here, so nothing can reach a real account.

export const FIXTURE_DB = "https://fixture.supabase.invalid";
const STAMP = "2026-01-05T12:00:00+00:00";
const UID = "00000000-0000-4000-8000-000000000001";

function session() {
  const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const exp = Math.floor(Date.now() / 1000) + 86_400;
  return {
    access_token: `${b64({ alg: "HS256", typ: "JWT" })}.${b64({ sub: UID, exp, role: "authenticated" })}.c2ln`,
    refresh_token: "fixture", token_type: "bearer", expires_in: 86_400, expires_at: exp,
    user: { id: UID, aud: "authenticated", role: "authenticated", email: "fixture@example.com", app_metadata: {}, user_metadata: {}, created_at: STAMP },
  };
}

/** A made-up candle chart, used unless a real picture is passed in. */
function candleSvg() {
  let price = 150;
  let seed = 7;
  const candles = Array.from({ length: 36 }, (_, i) => {
    const open = price;
    seed = (seed * 16_807) % 2_147_483_647;
    price = Math.max(50, Math.min(230, price + (seed % 61) - 30));
    const x = 20 + i * 16;
    const color = price <= open ? "#3fb950" : "#f85149";
    return `<path d="M${x + 5} ${Math.min(open, price) - 8}V${Math.max(open, price) + 8}" stroke="${color}"/>`
      + `<rect x="${x}" y="${Math.min(open, price)}" width="10" height="${Math.max(2, Math.abs(open - price))}" fill="${color}"/>`;
  }).join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="620" height="280" viewBox="0 0 620 280"><rect width="620" height="280" fill="#101418"/>${candles}</svg>`;
}

/** Signs the browser context in and answers its database calls. `failSaves` makes every answer fail. */
export async function installFixture(context, { picture = null, failSaves = false } = {}) {
  const auth = session();
  const saved = [];
  const items = [1, 2, 3].map((n) => ({
    id: `fixture-set-0${n}`, agent: "fixture", category: "picture_verdict", priority: "normal",
    question: `Made-up card ${n}: is this a clean break?`, detail: null,
    options: [{ id: "yes", label: "Yes" }, { id: "no", label: "No" }],
    artifact: { kind: "chart", ref: "fixture", imageUrl: "/phone-fixture-picture" },
    status: "awaiting", seen_at: STAMP, answered_at: null, created_at: STAMP,
  }));
  const headers = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };

  await context.addInitScript(([key, value]) => localStorage.setItem(key, value), ["sb-fixture-auth-token", JSON.stringify(auth)]);
  await context.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (route) => route.abort());
  await context.route("**/phone-fixture-picture", (route) => route.fulfill(picture
    ? { contentType: "image/png", body: picture }
    : { contentType: "image/svg+xml", body: candleSvg() }));
  await context.route(`${FIXTURE_DB}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const json = (body, status = 200) => route.fulfill({ status, headers, contentType: "application/json", body: JSON.stringify(body) });
    if (method === "OPTIONS") return route.fulfill({ status: 200, headers });
    if (url.pathname.endsWith("/user")) return json(auth.user);
    if (url.pathname.endsWith("/mogmine_eye_items")) {
      if (method !== "PATCH") return json(items);
      const id = (url.searchParams.get("id") ?? "").replace("eq.", "");
      Object.assign(items.find((item) => item.id === id) ?? {}, request.postDataJSON());
      return json([]);
    }
    if (url.pathname.endsWith("/mogmine_eye_answers")) {
      const id = (url.searchParams.get("item_id") ?? "").replace("eq.", "");
      return json(saved.filter((answer) => answer.item_id === id).sort((a, b) => b.revision - a.revision));
    }
    if (url.pathname.endsWith("/rpc/mogmine_eye_answer")) {
      if (failSaves) return json({ message: "fixture: save refused" }, 500);
      const sent = request.postDataJSON();
      const revision = saved.filter((answer) => answer.item_id === sent.p_item_id).length + 1;
      if (revision !== sent.p_expected_revision + 1) return json({ code: "40001", message: "a newer answer landed first" }, 400);
      saved.push({
        item_id: sent.p_item_id, revision, choice: sent.p_choice, free_text: sent.p_free_text,
        explanation: sent.p_explanation, assistance: sent.p_assistance, created_at: STAMP,
      });
      Object.assign(items.find((item) => item.id === sent.p_item_id) ?? {}, { status: "answered", answered_at: STAMP });
      return json(revision);
    }
    return json([]);
  });
  return { saved };
}
