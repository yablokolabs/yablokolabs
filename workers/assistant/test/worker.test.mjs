import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import worker, { GnaniBudget } from "../src/index.mjs";

const endpoint = "https://assistant.yablokolabs.com/suggest";
const origin = "https://yablokolabs.com";
const topics = ["ticket routing", "batch processing", "real-time processing"];

test("allows JSON preflight from the public site without using a model", async () => {
  const request = new Request(endpoint, {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type",
    },
  });
  const response = await worker.fetch(request, {});
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), origin);
  assert.match(response.headers.get("Access-Control-Allow-Methods"), /POST/);
  assert.match(response.headers.get("Access-Control-Allow-Headers"), /content-type/i);
});

// Keep storage across object recreation, with a separate store per named instance.
function budgetNamespace() {
  const stores = new Map();
  return {
    getByName(name) {
      if (!stores.has(name)) stores.set(name, new DatabaseSync(":memory:"));
      const db = stores.get(name);
      const sql = {
        exec(query, ...params) {
          const rows = db.prepare(query).all(...params);
          return { toArray: () => rows };
        },
      };
      return new GnaniBudget({ storage: { sql } });
    },
  };
}

const token = "a".repeat(64);
const digest = (value) => createHash("sha256").update(value).digest("hex");
const env = {
  ACTIVATION_SHA256: digest(token),
  GNANI_DAILY_LIMIT: "10",
  GNANI_TOTAL_LIMIT: "50",
  GNANI_ENABLED: "true",
  BUDGET: budgetNamespace(),
  GNANI_API_KEY: "test-only-secret",
  LIMITER: { limit: async () => ({ success: true }) },
};

function activate(bindings, credential = token, method = "POST") {
  return worker.fetch(new Request("https://assistant.yablokolabs.com/activate", {
    method, headers: { Authorization: `Bearer ${credential}` },
  }), bindings);
}

async function activePilot(t) {
  const bindings = { ...env, BUDGET: budgetNamespace() };
  const provider = t.mock.method(globalThis, "fetch", async () => completion("Use human review."));
  assert.equal((await activate(bindings)).status, 204);
  provider.mock.restore();
  return bindings;
}

function post(payload = { topics }, site = origin, bindings = env, ip = "192.0.2.1") {
  const body = JSON.stringify(payload);
  return worker.fetch(new Request(endpoint, {
    method: "POST",
    headers: {
      ...(site && { Origin: site }),
      "Content-Type": "application/json",
      "Content-Length": String(Buffer.byteLength(body)),
      "CF-Connecting-IP": ip,
    },
    body,
  }), bindings);
}

function completion(content, finish_reason = "stop") {
  return Response.json({
    id: "chatcmpl-test",
    object: "chat.completion",
    created: 1794390000,
    model: "evon-v3.5",
    choices: [{
      index: 0,
      message: { role: "assistant", content, reasoning: "private analysis" },
      finish_reason,
    }],
    usage: { prompt_tokens: 41, completion_tokens: 18, total_tokens: 59 },
  });
}

test("requests bounded reasoning from Gnani and returns only the final suggestion", async (t) => {
  const bindings = await activePilot(t);
  const suggestion = "Route urgent tickets immediately and batch the rest.";
  let upstream;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    upstream = new Request(url, init);
    return completion(suggestion);
  });
  const www = "https://www.yablokolabs.com";
  const response = await post({ topics }, www, bindings);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), www);
  assert.deepEqual(await response.json(), { suggestion });
  assert.equal(upstream.method, "POST");
  assert.equal(upstream.redirect, "manual");
  assert.equal(upstream.url, "https://api.vachana.ai/v1/chat/completions");
  assert.equal(upstream.headers.get("Authorization"), `Bearer ${env.GNANI_API_KEY}`);
  const body = await upstream.json();
  assert.equal(body.model, "evon-v3.5");
  assert.equal(body.enable_thinking, true);
  assert.ok(body.reasoning_budget > 0 && body.reasoning_budget < body.max_tokens);
  const prompt = body.messages.map((m) => m.content).join(" ").toLowerCase();
  for (const topic of topics) assert.ok(prompt.includes(topic), topic);
  assert.ok(!prompt.includes(env.GNANI_API_KEY));
});

test("rejects missing and unrelated origins before spending model quota", async (t) => {
  const upstream = t.mock.method(globalThis, "fetch", async () => completion("unexpected"));
  for (const site of ["", "https://yablokolabs.com.example.org"]) {
    const response = await post({ topics }, site);
    assert.equal(response.status, 403);
    assert.equal(response.headers.get("Access-Control-Allow-Origin"), null);
  }
  assert.equal(upstream.mock.callCount(), 0);
});

const sevenTopics = [...topics, "human review", "CRM integration", "knowledge retrieval", "access control"];

test("accepts two to six approved topics", async (t) => {
  const bindings = await activePilot(t);
  t.mock.method(globalThis, "fetch", async () => completion("Use a staged rollout."));
  for (const count of [2, 6]) {
    assert.equal((await post({ topics: sevenTopics.slice(0, count) }, origin, bindings)).status, 200);
  }
});

test("rejects free text, extra fields and invalid topic lists before contacting Gnani", async (t) => {
  const upstream = t.mock.method(globalThis, "fetch", async () => completion("unexpected"));
  for (const body of [
    null,
    { topics: [[topics[0]], "human review"] },
    { prompt: "What is 2 + 2?" },
    { topics, email: "visitor@example.com" },
    { topics: [topics[0], "What is 2 + 2?"] },
    { topics: [topics[0], "__proto__"] },
    { topics: [topics[0], "constructor"] },
    { topics: [topics[0]] },
    { topics: [...topics, topics[0]] },
    { topics: sevenTopics },
  ]) {
    assert.equal((await post(body)).status, 400, JSON.stringify(body));
  }
  assert.equal((await post({ topics: ["x".repeat(512)] })).status, 413);
  assert.equal(upstream.mock.callCount(), 0);
});

test("fails closed without server bindings and enforces the request limit", async (t) => {
  const upstream = t.mock.method(globalThis, "fetch", async () => completion("unexpected"));
  for (const bindings of [
    { ...env, LIMITER: undefined },
    { ...env, GNANI_API_KEY: undefined },
    { ...env, GNANI_ENABLED: undefined },
    { ...env, GNANI_ENABLED: "false" },
    { ...env, BUDGET: undefined },
    { ...env, BUDGET: { getByName() { throw new Error("storage unavailable"); } } },
  ]) {
    assert.equal((await post({ topics }, origin, bindings)).status, 503);
  }
  const denied = { ...env, LIMITER: { limit: async () => ({ success: false }) } };
  assert.equal((await post({ topics }, origin, denied)).status, 429);
  assert.equal(upstream.mock.callCount(), 0);
});

for (const [condition, reply] of [
  ["malformed response", () => new Response("not JSON")],
  ["missing choices", () => Response.json({})],
  ["truncated reply", () => completion("partial answer", "length")],
  ["filtered reply", () => completion("filtered answer", "content_filter")],
  ["empty reply", () => completion("  ")],
  ["provider redirect", () => Response.redirect("https://example.org/", 307)],
  ["upstream failure", () => Response.json({ error: { message: env.GNANI_API_KEY } }, { status: 500 })],
  ["network failure", () => { throw new Error(env.GNANI_API_KEY); }],
]) {
  test(`hides provider details and returns no suggestion on ${condition}`, async (t) => {
    const bindings = await activePilot(t);
    t.mock.method(globalThis, "fetch", async () => reply());
    const response = await post({ topics }, origin, bindings);
    assert.equal(response.status, 502);
    assert.doesNotMatch(await response.text(), /"suggestion"\s*:|test-only-secret|private analysis|partial answer|filtered answer/);
  });
}

test("a new deployment stays locked until one authenticated check succeeds", async (t) => {
  const bindings = { ...env, BUDGET: budgetNamespace() };
  const upstream = t.mock.method(globalThis, "fetch", async () => completion("private reply"));
  assert.equal((await post({ topics }, origin, bindings)).status, 503);
  assert.equal((await activate(bindings, "b".repeat(64))).status, 403);
  assert.equal((await activate(bindings, token, "HEAD")).status, 204);
  assert.equal(upstream.mock.callCount(), 0);
  const results = await Promise.all([activate(bindings), activate(bindings)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [204, 409]);
  assert.equal(upstream.mock.callCount(), 1);
  assert.equal((await post({ topics }, origin, bindings)).status, 200);
  const redeployed = { ...bindings, ACTIVATION_SHA256: digest("b".repeat(64)) };
  assert.equal((await post({ topics }, origin, redeployed)).status, 503);
});

test("disabled and invalid pilot configurations cannot activate or call the model", async (t) => {
  const bindings = await activePilot(t);
  const upstream = t.mock.method(globalThis, "fetch", async () => completion("unexpected"));
  for (const config of [
    { GNANI_ENABLED: "false" }, { ACTIVATION_SHA256: undefined },
    { GNANI_TOTAL_LIMIT: "51" }, { GNANI_DAILY_LIMIT: "11" },
    { GNANI_TOTAL_LIMIT: undefined }, { GNANI_DAILY_LIMIT: undefined },
    { GNANI_TOTAL_LIMIT: "-1" }, { GNANI_DAILY_LIMIT: "0" },
    { GNANI_TOTAL_LIMIT: "2.5" }, { GNANI_DAILY_LIMIT: "3x" },
  ]) {
    const bad = { ...bindings, ...config };
    assert.equal((await activate(bad)).status, 503);
    assert.equal((await post({ topics }, origin, bad)).status, 503);
  }
  assert.equal(upstream.mock.callCount(), 0);
});

test("failed activation consumes a lifetime slot, stays locked and reports only a safe code", async (t) => {
  const bindings = { ...env, BUDGET: budgetNamespace(), GNANI_TOTAL_LIMIT: "1" };
  const upstream = t.mock.method(globalThis, "fetch", async () => new Response("sensitive", { status: 401 }));
  const response = await activate(bindings);
  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { code: "HTTP_401" });
  assert.equal((await post({ topics }, origin, bindings)).status, 503);
  const fresh = "c".repeat(64);
  assert.equal((await activate({ ...bindings, ACTIVATION_SHA256: digest(fresh) }, fresh)).status, 429);
  assert.equal(upstream.mock.callCount(), 1);
});

test("10 daily public attempts and 50 lifetime including activation survive failures and restarts", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-18T23:59:59Z") });
  const bindings = { ...env, BUDGET: budgetNamespace() };
  let attempts = 0;
  t.mock.method(globalThis, "fetch", async () => {
    if (++attempts === 2) throw new DOMException("private", "TimeoutError");
    return completion("Escalate urgent tickets.");
  });
  assert.equal((await activate(bindings)).status, 204);
  const send = (i) => post({ topics }, i % 2 ? origin : "https://www.yablokolabs.com", bindings, `192.0.2.${i}`);
  for (let day = 0; day < 5; day++) {
    const responses = await Promise.all(Array.from({ length: 12 }, (_, i) => send(i)));
    assert.equal(responses.filter((r) => r.status === 429).length, day === 4 ? 3 : 2);
    assert.equal(responses.filter((r) => r.status === 502).length, day === 0 ? 1 : 0);
    t.mock.timers.tick(day === 0 ? 1000 : 86_400_000);
  }
  assert.equal((await send(42)).status, 429);
  assert.equal(attempts, 50);
});
