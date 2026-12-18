import assert from "node:assert/strict";
import test from "node:test";

test("activation checks exactly one bounded live-format suggestion", async (t) => {
  process.env.GNANI_API_KEY = "smoke-fixture";
  const requests = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    requests.push(new Request(url, init));
    return Response.json({
      choices: [{ finish_reason: "stop", message: { role: "assistant", content: "Review urgent tickets first." } }],
    });
  });
  await import("../smoke.mjs?success");
  assert.equal(requests.length, 1);
  const [request] = requests;
  assert.equal(request.url, "https://api.vachana.ai/v1/chat/completions");
  assert.equal(request.headers.get("Authorization"), "Bearer smoke-fixture");
  const body = await request.json();
  assert.ok(body.max_tokens > 0 && body.max_tokens <= 768);
  assert.equal(request.redirect, "manual");
});

test("an unavailable or invalid provider blocks activation without retries or error disclosure", async (t) => {
  process.env.GNANI_API_KEY = "smoke-fixture";
  let attempts = 0;
  t.mock.method(globalThis, "fetch", async () => {
    attempts++;
    if (attempts === 1) throw new Error("smoke-fixture");
    return Response.json({ choices: [] });
  });
  for (const scenario of ["unavailable", "invalid"]) {
    await assert.rejects(import(`../smoke.mjs?${scenario}`), (error) => {
      assert.match(error.message, /smoke check failed/i);
      assert.doesNotMatch(error.message, /smoke-fixture/);
      return true;
    });
  }
  assert.equal(attempts, 2);
});
