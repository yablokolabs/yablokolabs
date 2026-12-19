import assert from "node:assert/strict";
import test from "node:test";
import { format } from "node:util";

const endpoint = "https://assistant.yablokolabs.com/activate";
const token = "ab".repeat(32);
const ready = () => new Response(null, { status: 204 });
let run = 0;

function setup(t, respond, credential = token, latency = 0) {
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
  let elapsed = 0;
  t.mock.method(performance, "now", () => elapsed);
  t.mock.method(globalThis, "setTimeout", (callback, delay) => {
    elapsed += delay;
    queueMicrotask(callback);
  });
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const request = new Request(url, init);
    requests.push(request);
    elapsed += latency;
    return respond(request, requests.length);
  });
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

function connectionFailure(code) {
  const cause = Object.assign(new Error("private-provider-data"), { code });
  return new TypeError(token, { cause });
}

test("a new domain can become ready after 90 seconds before a single activation", async (t) => {
  const times = [];
  const { requests, execute } = setup(t, () => {
    times.push(performance.now());
    if (performance.now() < 90_000) throw connectionFailure("ENOTFOUND");
    return ready();
  });
  await execute();
  assert.ok(times[2] - times[1] > times[1] - times[0], "back off after failed checks");
  assert.ok(performance.now() <= 120_000);
  assert.ok(requests.slice(0, -1).every((request) => request.method === "HEAD"));
  assert.equal(requests.at(-1).method, "POST");
});

for (const latency of [0, 3900]) {
  test(`unavailable Worker stays locked within two minutes (${latency} ms per check)`, async (t) => {
    const { requests, execute } = setup(t, () => new Response(null, { status: 503 }), token, latency);
    await assert.rejects(execute(), /readiness.*HTTP_5XX/i);
    assert.ok(performance.now() >= 100_000 && performance.now() <= 120_000);
    assert.ok(requests.length > 1 && requests.length <= 10);
    assert.ok(requests.every((request) => request.method === "HEAD"));
  });
}

for (const [cause, expected] of [
  ["ENOTFOUND", "DNS"], ["EAI_AGAIN", "DNS"],
  ["ERR_TLS_CERT_ALTNAME_INVALID", "TLS"], ["CERT_HAS_EXPIRED", "TLS"],
  ["ECONNRESET", "CONNECT"], ["UND_ERR_CONNECT_TIMEOUT", "CONNECT"],
  ["private-provider-data", "NETWORK"],
]) {
  test(`readiness classifies ${cause} without disclosing the transport error`, async (t) => {
    const { requests, execute } = setup(t, () => { throw connectionFailure(cause); });
    await assert.rejects(execute(), (error) => {
      assert.match(error.message, new RegExp(`readiness.*\\b${expected}\\b`, "i"));
      assert.ok(!error.stack.includes(token));
      assert.doesNotMatch(error.stack, /private-provider-data/);
      assert.equal(error.cause, undefined);
      return true;
    });
    assert.ok(requests.every((request) => request.method === "HEAD"));
  });
}

for (const [scenario, expected, respond] of [
  ...["HTTP_401", "TRUNCATED", "CONFIG", "LIMIT", "STORAGE", "REPLAY"].map((code) =>
    [code, code, () => Response.json({ code, details: "private-provider-data" }, { status: 503 })]),
  ["unrecognized code", "UNKNOWN", () => Response.json({ code: "HTTP_401 " + token }, { status: 502 })],
  ["unexpected success", "UNKNOWN", () => new Response(token)],
  ["redirect", "REDIRECT", () => Response.redirect("https://example.org/" + token, 307)],
  ["timeout", "TIMEOUT", () => { throw new DOMException(token, "TimeoutError"); }],
  ["network error", "NETWORK", () => { throw new Error(token); }],
  ["dropped connection", "CONNECT", () => { throw connectionFailure("ECONNRESET"); }],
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
