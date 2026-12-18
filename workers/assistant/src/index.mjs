import { failureCode, suggest } from "./gnani.mjs";
import { validTopics } from "../../../next-app/app/components/assistantTopics.mjs";

const origins = new Set(["https://yablokolabs.com", "https://www.yablokolabs.com"]);

function configured(env) {
  return env.GNANI_ENABLED === "true" && env.GNANI_API_KEY && env.LIMITER && env.BUDGET &&
    /^[a-f0-9]{64}$/.test(env.ACTIVATION_SHA256) &&
    /^[1-9]\d?$/.test(env.GNANI_DAILY_LIMIT) && Number(env.GNANI_DAILY_LIMIT) <= 10 &&
    /^[1-9]\d?$/.test(env.GNANI_TOTAL_LIMIT) && Number(env.GNANI_TOTAL_LIMIT) <= 50;
}

// All locations and deployments share one append-only ledger. A non-null
// activation digest identifies a one-use smoke check, never a public request.
export class GnaniBudget {
  constructor(ctx) {
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS pilot (
      day TEXT NOT NULL, activation TEXT UNIQUE, passed INTEGER NOT NULL DEFAULT 0
    )`);
  }

  fetch(request) {
    const action = new URL(request.url).pathname;
    const digest = request.headers.get("activation");
    const status = (code) => new Response(null, { status: code });
    const [check] = this.sql.exec("SELECT passed FROM pilot WHERE activation = ?", digest).toArray();

    if (action === "/confirm") {
      if (!check) return status(409);
      this.sql.exec("UPDATE pilot SET passed = 1 WHERE activation = ?", digest);
      return status(204);
    }

    const smoke = action === "/smoke";
    if (smoke && check) return status(409);
    if (!smoke && !check?.passed) return status(503);

    // No await between reading the counters and committing the reservation.
    const day = new Date().toISOString().slice(0, 10);
    const [counts] = this.sql.exec(
      "SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE activation IS NULL AND day = ?) AS today FROM pilot",
      day,
    ).toArray();
    if (counts.total >= Number(request.headers.get("total")) ||
        (!smoke && counts.today >= Number(request.headers.get("daily")))) return status(429);
    this.sql.exec("INSERT INTO pilot (day, activation) VALUES (?, ?)", day, smoke ? digest : null);
    return status(204);
  }
}

async function budget(env, action) {
  const ledger = env.BUDGET.getByName("public");
  const result = await ledger.fetch(new Request(`https://budget/${action}`, {
    method: "POST",
    headers: {
      activation: env.ACTIVATION_SHA256,
      daily: env.GNANI_DAILY_LIMIT,
      total: env.GNANI_TOTAL_LIMIT,
    },
  }));
  return result.status;
}

async function activate(request, env) {
  const fail = (status, code) => Response.json({ code }, { status, headers: { "Cache-Control": "no-store" } });
  if (!configured(env)) return fail(503, "CONFIG");
  const token = request.headers.get("Authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!token) return new Response(null, { status: 403 });
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  const hash = Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
  if (hash !== env.ACTIVATION_SHA256) return new Response(null, { status: 403 });
  if (request.method === "HEAD") return new Response(null, { status: 204 });
  if (request.method !== "POST") return new Response(null, { status: 405 });

  try {
    const reservation = await budget(env, "smoke");
    if (reservation === 409) return fail(409, "REPLAY");
    if (reservation === 429) return fail(429, "LIMIT");
    if (reservation !== 204) return fail(503, "STORAGE");
    try {
      await suggest(["ticket routing", "human review"], env.GNANI_API_KEY);
    } catch (error) {
      return fail(502, failureCode(error));
    }
    if (await budget(env, "confirm") !== 204) return fail(503, "STORAGE");
    return new Response(null, { status: 204 });
  } catch {
    return fail(503, "STORAGE");
  }
}

export default {
  async fetch(request, env) {
    if (new URL(request.url).pathname === "/activate") return activate(request, env);
    const origin = request.headers.get("Origin");
    if (!origins.has(origin)) return new Response(null, { status: 403 });
    const headers = {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST",
      "Access-Control-Allow-Headers": "Content-Type",
      "Cache-Control": "no-store",
      Vary: "Origin",
    };
    const empty = (status) => new Response(null, { status, headers });

    if (new URL(request.url).pathname !== "/suggest") return empty(404);
    if (request.method === "OPTIONS") return empty(204);
    if (request.method !== "POST") return empty(405);
    if (request.headers.get("Content-Type")?.split(";")[0] !== "application/json") return empty(415);
    const size = Number(request.headers.get("Content-Length"));
    if (!size || size > 512) return empty(413);

    const body = await request.json().catch(() => null);
    if (!validTopics(body?.topics) || Object.keys(body).length !== 1) return empty(400);
    if (!configured(env)) return empty(503);

    try {
      const key = request.headers.get("CF-Connecting-IP") || "unknown";
      const { success } = await env.LIMITER.limit({ key });
      if (!success) return empty(429);
      const reservation = await budget(env, "public");
      if (reservation === 429) return empty(429);
      if (reservation !== 204) return empty(503);
    } catch {
      return empty(503);
    }

    try {
      const suggestion = await suggest(body.topics, env.GNANI_API_KEY);
      return suggestion ? Response.json({ suggestion }, { headers }) : empty(502);
    } catch {
      return empty(502);
    }
  },
};
