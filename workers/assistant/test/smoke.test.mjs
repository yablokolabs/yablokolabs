import assert from "node:assert/strict";
import test from "node:test";
import { format } from "node:util";

const endpoint = "https://assistant.yablokolabs.com/activate";
const token = "ab".repeat(32);
const ready = () => new Response(null, { status: 204 });
let run = 0;

function setup(t, respond, credential = token) {
  process.env.ACTIVATION_TOKEN = credential;
  const logs = [];
  for (const method of ["log", "info", "warn", "error", "debug"]) {
    t.mock.method(console, method, (...args) => logs.push(format(...args)));
  }
  t.after(() => {
    delete process.env.ACTIVATION_TOKEN;
    assert.ok(!logs.join("\n").includes(token));
    assert.ok(!logs.join("\n").includes("private-provider-data"));
  });
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const request = new Request(url, init);
    requests.push(request);
    return respond(request, requests.length);
  });
  t.mock.method(globalThis, "setTimeout", (callback) => queueMicrotask(callback));
  t.after(() => {
    for (const request of requests) {
      assert.equal(request.url, endpoint);
      assert.equal(request.redirect, "manual");
      assert.equal(request.headers.get("Authorization"), `Bearer ${token}`);
      assert.equal(request.body, null);
    }
  });
  return { requests, execute: () => import(`../smoke.mjs?run=${++run}`) };
}

test("activation waits for the deployed Worker and sends one authenticated POST", async (t) => {
  const { requests, execute } = setup(t, (_, count) => {
    if (count === 1) throw new Error("DNS unavailable");
    if (count === 2) return new Response(null, { status: 404 });
    return ready();
  });
  await execute();
  assert.deepEqual(requests.map((request) => request.method), ["HEAD", "HEAD", "HEAD", "POST"]);
});

for (const [reason, invalid] of [
  ["missing", ""], ["non-hex", "x".repeat(64)], ["short", token.slice(1)],
  ["long", token + "f"], ["uppercase", token.toUpperCase()],
]) {
  test(`${reason} activation token blocks all traffic`, async (t) => {
    const { requests, execute } = setup(t, ready, invalid);
    await assert.rejects(execute(), /token/i);
    assert.equal(requests.length, 0);
  });
}

test("readiness polling is bounded and cannot activate an unavailable Worker", async (t) => {
  const { requests, execute } = setup(t, () => new Response(null, { status: 503 }));
  await assert.rejects(execute(), /readiness.*HTTP_5XX/i);
  assert.ok(requests.length > 1 && requests.length <= 10);
  assert.ok(requests.every((request) => request.method === "HEAD"));
});

for (const [scenario, expected, respond] of [
  ...["HTTP_401", "TRUNCATED", "CONFIG", "LIMIT", "STORAGE", "REPLAY"].map((code) =>
    [code, code, () => Response.json({ code, details: "private-provider-data" }, { status: 503 })]),
  ["unrecognized code", "UNKNOWN", () => Response.json({ code: "HTTP_401 " + token }, { status: 502 })],
  ["unexpected success", "UNKNOWN", () => new Response(token)],
  ["redirect", "REDIRECT", () => Response.redirect("https://example.org/" + token, 307)],
  ["timeout", "TIMEOUT", () => { throw new DOMException(token, "TimeoutError"); }],
  ["network error", "NETWORK", () => { throw new Error(token); }],
]) {
  test(`activation failure (${scenario}) reports only a safe code and never retries`, async (t) => {
    const { requests, execute } = setup(t, (request) => request.method === "HEAD" ? ready() : respond());
    await assert.rejects(execute(), (error) => {
      assert.match(error.message, new RegExp(`\\b${expected}\\b`));
      assert.ok(!error.stack.includes(token));
      assert.doesNotMatch(error.stack, /private-provider-data/);
      assert.equal(error.cause, undefined);
      return true;
    });
    assert.deepEqual(requests.map((request) => request.method), ["HEAD", "POST"]);
  });
}
