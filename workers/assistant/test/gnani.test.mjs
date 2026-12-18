import assert from "node:assert/strict";
import test, { beforeEach } from "node:test";
import { format } from "node:util";
import { suggest, failureCode } from "../src/gnani.mjs";

const key = "fixture-api-key";
const secret = /fixture-api-key|private-provider-data/;
const hostile = "private-provider-data";

beforeEach((t) => {
  const logs = [];
  for (const method of ["log", "info", "warn", "error", "debug"]) {
    t.mock.method(console, method, (...args) => logs.push(format(...args)));
  }
  t.after(() => assert.doesNotMatch(logs.join("\n"), secret));
});

test("unrecognized errors cannot supply their own diagnostic", () => {
  for (const error of [undefined, hostile, new Error(key), new Error("HTTP_401"), { code: "HTTP_403" }]) {
    assert.equal(failureCode(error), "UNKNOWN");
  }
});

const topics = ["ticket routing", "human review"];

function completion(content, finish_reason = "stop") {
  return Response.json({
    id: "chatcmpl-fixture",
    object: "chat.completion",
    created: 1794390000,
    model: "evon-v3.5",
    choices: [{ index: 0, finish_reason, message: { role: "assistant", reasoning: hostile, content } }],
    usage: { prompt_tokens: 41, completion_tokens: 18, total_tokens: 59 },
  });
}

test("returns trimmed final text from a single completion", async (t) => {
  const send = t.mock.method(globalThis, "fetch", async () => completion("  Review urgent tickets.  "));
  assert.equal(await suggest(topics, key), "Review urgent tickets.");
  assert.equal(send.mock.callCount(), 1);
});

const http = (status) => () => new Response(hostile, {
  status, statusText: hostile, headers: { "X-Message": hostile },
});
for (const [scenario, code, response] of [
  ...[400, 401, 402, 403, 404, 422, 429].map((status) => [status, `HTTP_${status}`, http(status)]),
  [418, "HTTP_OTHER", http(418)],
  [503, "HTTP_5XX", http(503)],
  ["redirect", "REDIRECT", () => Response.redirect("https://example.org/" + hostile, 307)],
  ["transport failure", "NETWORK", () => Promise.reject(new Error(key))],
  ["synchronous failure", "NETWORK", () => { throw new Error(key); }],
  ["request timeout", "TIMEOUT", () => { throw new DOMException(hostile, "TimeoutError"); }],
  ["body timeout", "TIMEOUT", () => new Response(new ReadableStream({
    start(controller) { controller.error(new DOMException(hostile, "TimeoutError")); },
  }))],
  ["invalid JSON", "INVALID_JSON", () => new Response(hostile)],
  ["missing choice", "INVALID_RESPONSE", () => Response.json({ error: hostile })],
  ["unrecognized finish reason", "INVALID_RESPONSE", () => completion(key, hostile)],
  ["truncated reply", "TRUNCATED", () => completion(hostile, "length")],
  ["filtered reply", "FILTERED", () => completion(null, "content_filter")],
  ["empty reply", "EMPTY", () => completion("  ")],
  ["oversize reply", "TOO_LONG", () => completion(hostile.repeat(40))],
]) {
  test(`${scenario} gives only ${code} without retry`, async (t) => {
    const send = t.mock.method(globalThis, "fetch", () => Promise.resolve(response()));
    await assert.rejects(suggest(topics, key), (error) => {
      assert.equal(failureCode(error), code);
      assert.doesNotMatch(error.stack, secret);
      assert.doesNotMatch(JSON.stringify(error), secret);
      assert.equal(error.cause, undefined);
      return true;
    });
    assert.equal(send.mock.callCount(), 1);
    assert.equal(send.mock.calls[0].arguments[1].redirect, "manual");
  });
}
