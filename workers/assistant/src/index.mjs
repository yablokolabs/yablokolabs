import { validTopics } from "../../../next-app/app/components/assistantTopics.mjs";

const origins = new Set(["https://yablokolabs.com", "https://www.yablokolabs.com"]);

async function suggest(topics, key) {
  const response = await fetch("https://api.vachana.ai/v1/chat/completions", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(6500),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "evon-v3.5",
      enable_thinking: true,
      reasoning_budget: 512,
      max_tokens: 768,
      messages: [
        {
          role: "system",
          content: "Help a Yabloko Labs visitor plan a business AI agent. Suggest one workflow and explain one design trade-off across the listed topics. Use at most two short plain-text sentences. Do not ask questions, give prices, promise services, or request personal data.",
        },
        { role: "user", content: topics.join(", ") },
      ],
    }),
  });
  if (!response.ok) return null;
  const choice = (await response.json()).choices?.[0];
  const content = choice?.message?.content;
  if (choice?.finish_reason !== "stop" || typeof content !== "string" || content.length > 600) return null;
  return content.trim();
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
    if (!env.GNANI_API_KEY || !env.LIMITER) return empty(503);

    try {
      const key = request.headers.get("CF-Connecting-IP") || "unknown";
      const { success } = await env.LIMITER.limit({ key });
      if (!success) return empty(429);
      const suggestion = await suggest(body.topics, env.GNANI_API_KEY);
      return suggestion ? Response.json({ suggestion }, { headers }) : empty(502);
    } catch {
      return empty(502);
    }
  },
};
