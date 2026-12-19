import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { chromium } from "playwright";

const files = new URL("../public/", import.meta.url);
const mime = { js: "text/javascript", html: "text/html", json: "application/json" };
const caller = createServer((_, res) => res.end("<!doctype html><title>Caller</title>"));
const site = createServer(({ url }, res) => {
  const file = url.match(/^\/bridge\/[\w-]+\.(html|js|json)$/);
  if (file) {
    const path = new URL(url.slice(1), files);
    if (existsSync(path)) return res.writeHead(200, { "Content-Type": mime[file[1]] }).end(readFileSync(path));
  }
  res.writeHead(404).end();
});

const listen = (server) => new Promise((resolve) =>
  server.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${server.address().port}`)));
let browser, bridgeOrigin, callerOrigin;
before(async () => {
  [bridgeOrigin, callerOrigin] = await Promise.all([listen(site), listen(caller)]);
  browser = await chromium.launch({ headless: !process.env.HEADED });
});

after(async () => {
  await browser?.close();
  site.close();
  caller.close();
});

test("the bridge manifest registers the public read with a site runtime", async (t) => {
  const page = await browser.newPage();
  t.after(() => page.close());
  const response = await page.goto(bridgeOrigin + "/bridge/action-bridge.html");
  assert.equal(response.status(), 200);
  const details = await page.evaluate(async () => {
    const manifest = await (await fetch("./agent-manifest.json")).json();
    const { registerActions } = await import(manifest.actions.module);
    const actions = [];
    registerActions({ register: (action) => actions.push(action) });
    return {
      version: manifest.actions.version,
      network: manifest.networks[0].name,
      names: actions.map((action) => action.name),
      callers: actions[0].callerOrigins,
      result: await actions[0].execute({}),
    };
  });
  assert.equal(details.version, 1);
  assert.equal(details.network, "yabloko_site_guide");
  assert.deepEqual(details.names, ["get_services"]);
  assert.deepEqual(details.callers, ["*"]);
  assert.ok(details.result.services.length);
});

test("a cross-origin agent can read the public service directory and nothing private", async (t) => {
  const page = await browser.newPage();
  t.after(() => page.close());
  const unexpected = [];
  page.on("pageerror", (error) => unexpected.push(error.message));
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (route.request().method() === "GET" && [callerOrigin, bridgeOrigin].includes(url.origin)) {
      return route.continue();
    }
    unexpected.push(url.href);
    return route.abort();
  });
  await page.goto(callerOrigin);
  const result = await page.evaluate(async (origin) => {
    const protocol = "nsdeploy-actions-v1";
    const frame = document.createElement("iframe");
    frame.sandbox = "allow-scripts allow-same-origin";
    frame.src = origin + "/bridge/action-bridge.html";
    const ready = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("Bridge did not announce readiness")), 3000);
      window.addEventListener("message", (event) => {
        if (event.source !== frame.contentWindow || event.origin !== origin ||
            event.data?.protocol !== protocol || event.data.type !== "ready") return;
        clearTimeout(timer);
        resolve();
      });
    });
    document.body.append(frame);
    await ready;

    // An unrelated frame and an incompatible protocol must not claim the connection.
    const sibling = document.createElement("iframe");
    sibling.srcdoc = `<script>
      const channel = new MessageChannel();
      channel.port1.onmessage = () => document.title = "received";
      parent.frames[0].postMessage({protocol: "nsdeploy-actions-v1", type: "connect"}, "*", [channel.port2]);
      channel.port1.postMessage({id: 1, type: "catalog"});
    </script>`;
    await new Promise((resolve) => {
      sibling.onload = resolve;
      document.body.append(sibling);
    });
    frame.contentWindow.postMessage({ protocol: "other", type: "connect" }, origin, [new MessageChannel().port2]);
    const { port1, port2 } = new MessageChannel();
    frame.contentWindow.postMessage({ protocol, type: "connect" }, origin, [port2]);

    let seq = 0;
    const send = (request) => new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => reject(new Error("No bridge reply")), 2000);
      port1.onmessage = ({ data }) => {
        clearTimeout(timer);
        if (data.id !== id) reject(new Error("Wrong correlation ID"));
        resolve(data);
      };
      port1.postMessage({ id, ...request });
    });
    const catalog = await send({ type: "catalog" });
    const read = { type: "execute", name: "get_services", args: {}, requestId: "one", slyData: {} };
    const denied = [];
    for (const change of [
      { name: "send_request" }, { name: "constructor" },
      { args: { email: "private@example.org" } }, { args: [] }, { requestId: "" },
      { slyData: { visitor: "private@example.org" } }, { type: "write" },
      { email: "private@example.org" }, { type: "catalog", password: "private@example.org" },
    ]) {
      denied.push(await send({ ...read, requestId: String(seq), ...change }));
    }
    const response = await send(read);
    denied.push(await send(read), await send({ ...read, requestId: "two" }));
    port1.close();
    return { catalog, response, denied, leaked: Boolean(sibling.contentDocument.title) };
  }, bridgeOrigin);

  assert.deepEqual(unexpected, []);
  assert.equal(result.leaked, false);
  assert.equal(result.catalog.ok, true);
  assert.deepEqual(result.catalog.value.map((entry) => entry.name), ["get_services"]);
  const [action] = result.catalog.value;
  assert.equal(action.effect, "read");
  assert.equal(action.availability, "bridge");
  assert.deepEqual(action.inputSchema, { type: "object", properties: {}, additionalProperties: false });
  assert.equal(result.response.ok, true);
  const { services } = result.response.value;
  assert.ok(services.some((item) => item.url === "https://yablokolabs.com/ai-agents"));
  const guide = JSON.parse(readFileSync(new URL("yabloko_site_guide.network.json", files)));
  const published = guide.tools.find((agent) => agent.name === "services_guide").instructions;
  for (const service of services) {
    assert.ok(service.name && service.description);
    assert.equal(new URL(service.url).protocol, "https:");
    assert.ok(published.includes(service.url), service.url);
  }
  for (const rejection of result.denied) {
    assert.equal(rejection.ok, false);
    assert.equal(rejection.value, undefined);
  }
  assert.doesNotMatch(JSON.stringify(result), /private@example.org/);
});

for (const state of ["fresh", "expired", "hidden"]) {
  test(`direct execution when the bridge is ${state}`, async (t) => {
    const page = await browser.newPage();
    t.after(() => page.close());
    await page.clock.install();
    await page.goto(callerOrigin);
    await page.evaluate((origin) => {
      window.readyCount = 0;
      const frame = document.createElement("iframe");
      frame.src = origin + "/bridge/action-bridge.html";
      window.addEventListener("message", ({ source, data }) => {
        if (source === frame.contentWindow && data?.type === "ready") window.readyCount++;
      });
      document.body.append(frame);
    }, bridgeOrigin);
    await page.waitForFunction(() => window.readyCount > 0, null, { timeout: 3000 });
    if (state === "hidden") {
      await page.frames()[1].evaluate(() => dispatchEvent(new PageTransitionEvent("pagehide")));
    }
    if (state === "expired") await page.clock.fastForward(120_001);
    const count = await page.evaluate(() => window.readyCount);
    await page.clock.fastForward(1000);
    await page.evaluate((origin) => {
      const { port1, port2 } = new MessageChannel();
      frames[0].postMessage({ protocol: "nsdeploy-actions-v1", type: "connect" }, origin, [port2]);
      port1.onmessage = ({ data }) => { window.reply = data; };
      port1.postMessage({ id: 1, type: "execute", name: "get_services", args: {}, requestId: "now" });
    }, bridgeOrigin);
    if (state === "fresh") {
      await page.waitForFunction(() => window.reply?.ok, null, { timeout: 3000 });
    } else {
      await page.waitForTimeout(100);
      assert.equal(await page.evaluate(() => window.reply), undefined);
      assert.equal(await page.evaluate(() => window.readyCount), count);
    }
  });
}
