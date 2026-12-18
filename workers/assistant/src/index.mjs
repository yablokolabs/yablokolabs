import { suggest } from "./gnani.mjs";
import { validTopics } from "../../../next-app/app/components/assistantTopics.mjs";

const origins = new Set(["https://yablokolabs.com", "https://www.yablokolabs.com"]);

// One SQLite-backed Durable Object serializes reservations from every location.
export class GnaniBudget {
  constructor(ctx) {
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS attempts (
      day TEXT, bucket TEXT, used INTEGER NOT NULL, PRIMARY KEY (day, bucket)
    )`);
  }

  fetch(request) {
    const client = request.headers.get("X-Client-Id");
    if (!client) return new Response(null, { status: 400 });
    const day = new Date().toISOString().slice(0, 10);
    if (day !== this.day) {
      this.sql.exec("DELETE FROM attempts WHERE day < ?", day);
      this.day = day;
    }

    // No await between the limit check and the atomic two-counter reservation.
    const counts = this.sql.exec(
      "SELECT bucket, used FROM attempts WHERE day = ? AND bucket IN ('site', ?)", day, client,
    ).toArray();
    if (counts.some(({ bucket, used }) => used >= (bucket === "site" ? 10_000 : 1_000))) {
      return new Response(null, { status: 429 });
    }
    this.sql.exec(
      `INSERT INTO attempts (day, bucket, used) VALUES (?, 'site', 1), (?, ?, 1)
       ON CONFLICT(day, bucket) DO UPDATE SET used = used + 1`, day, day, client,
    );
    return new Response(null, { status: 204 });
  }
}

export default {
  async fetch(request, env) {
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
    if (env.GNANI_ENABLED !== "true" || !env.GNANI_API_KEY || !env.LIMITER || !env.BUDGET) {
      return empty(503);
    }

    try {
      const key = request.headers.get("CF-Connecting-IP") || "unknown";
      const { success } = await env.LIMITER.limit({ key });
      if (!success) return empty(429);
      const budget = env.BUDGET.getByName("public");
      // The namespace derives an opaque ID. Only that ID reaches durable storage.
      const client = env.BUDGET.idFromName(key).toString();
      const reservation = await budget.fetch(new Request("https://budget/reserve", {
        method: "POST",
        headers: { "X-Client-Id": client },
      }));
      if (reservation.status === 429) return empty(429);
      if (reservation.status !== 204) return empty(503);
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
