import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright";

const site = "https://yablokolabs.com";
const formUrl = site + "/ai-agents";
let browser;

before(async () => {
  browser = await chromium.launch({ headless: !process.env.HEADED });
});
after(() => browser?.close());

async function openPage(t) {
  const page = await browser.newPage();
  const submissions = [];
  const errors = [];
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", (route) => {
    const request = route.request();
    const { origin, pathname } = new URL(request.url());
    if (request.method() === "POST") {
      if (origin === "https://formspree.io") {
        submissions.push(request.postData());
        return route.fulfill({ headers: { "Access-Control-Allow-Origin": site }, json: {} });
      }
      errors.push("Unexpected POST to " + origin);
    }
    if (origin === site && request.method() === "GET") {
      if (pathname === "/ai-agents") return route.fulfill({ path: "out/ai-agents.html" });
      if (pathname.startsWith("/_next/") || /\.(js|json)$/.test(pathname)) {
        return route.fulfill({ path: "out" + pathname });
      }
    }
    return route.abort();
  });
  const form = page.locator("#consultation form");
  const challenge = form.locator("textarea");
  return { page, form, challenge, submissions };
}

test("site tools prepare a fixed draft that only the visitor can edit and send", async (t) => {
  const { page, form, challenge, submissions } = await openPage(t);
  await page.goto(formUrl, { waitUntil: "networkidle" });
  const result = await page.evaluate(async () => {
    const manifest = await (await fetch("/agent-manifest.json")).json();
    const { registerActions } = await import(manifest.actions.module);
    const tools = [];
    registerActions({ register: (tool) => tools.push(tool) });
    const read = tools.find(({ name }) => name === "get_services");
    const draft = tools.find(({ name }) => name === "draft_consultation");
    const invalid = [null, {}, { topic: "__proto__" }, { topic: ["support"] },
      { topic: "support", email: "private@example.org" }, { topic: "support&name=private" }];
    return {
      names: tools.map(({ name }) => name),
      local: tools.every((tool) => tool.availability === "local-only" && !tool.callerOrigins?.length),
      directory: await read.execute({}),
      refused: await Promise.all(invalid.map((args) => draft.execute(args))),
      draft: await draft.execute({ topic: "support" }),
    };
  });
  assert.deepEqual(result.names, ["get_services", "draft_consultation"]);
  assert.ok(result.local);
  assert.ok(result.directory.services.some((item) => item.url === formUrl));
  assert.ok(result.refused.every((reply) => reply.ok === false));
  assert.doesNotMatch(JSON.stringify(result.refused), /private/);
  assert.equal(result.draft.url, formUrl + "#consultation/support");
  assert.equal(await challenge.inputValue(), "");

  await page.goto(result.draft.url);
  await form.getByRole("status").waitFor({ timeout: 5000 });
  assert.match(result.draft.challenge, /customer/i);
  assert.equal(await challenge.inputValue(), result.draft.challenge);
  for (const [field, value] of Object.entries({ name: "Test", company: "Example", email: "test@example.org" })) {
    const input = form.locator(`[name="${field}"]`);
    assert.equal(await input.inputValue(), "");
    await input.fill(value);
  }
  await challenge.fill("Route support tickets by urgency.");
  await page.goto(formUrl + "#consultation/automation");
  assert.equal(await challenge.inputValue(), "Route support tickets by urgency.");
  assert.deepEqual(submissions, []);
  await form.getByRole("button", { name: "Request Consultation" }).click();
  await form.getByText("Consultation request sent.", { exact: false }).waitFor({ timeout: 5000 });
  assert.equal(submissions.length, 1);
  assert.match(submissions[0], /Route support tickets by urgency/);
  assert.equal(await challenge.inputValue(), "");

  await page.goto(formUrl + "#consultation/knowledge");
  await form.getByText("Review or edit", { exact: false }).waitFor({ timeout: 5000 });
  assert.match(await challenge.inputValue(), /documents/);
  assert.doesNotMatch(await form.innerText(), /request sent/i);
  assert.equal(submissions.length, 1);
});

test("direct draft links accept only known topics and never submit", async (t) => {
  const { page, challenge, submissions } = await openPage(t);
  await page.goto(formUrl + "#consultation/support%20private", { waitUntil: "networkidle" });
  assert.equal(await challenge.inputValue(), "");
  await page.goto(formUrl + "#consultation/automation");
  await page.reload({ waitUntil: "networkidle" });
  assert.match(await challenge.inputValue(), /automat/i);
  assert.deepEqual(submissions, []);
});

test("a phone opens the draft at the editable task", async (t) => {
  const { page } = await openPage(t);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(formUrl + "#consultation/support", { waitUntil: "networkidle" });
  await page.waitForFunction(() => {
    const task = document.querySelector("#consultation textarea").getBoundingClientRect();
    return task.top >= 0 && task.bottom <= innerHeight;
  }, null, { timeout: 3000 });
});

test("the light consultation card has dark text on light surfaces", async (t) => {
  const { page } = await openPage(t);
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(formUrl + "#consultation/support", { waitUntil: "networkidle" });
  const colors = await page.locator("#consultation .lead-card").evaluate((card) => {
    const style = (selector) => getComputedStyle(card.querySelector(selector));
    return {
      title: style(".section-title").webkitTextFillColor,
      subtitle: style(".lead-subtitle").color,
      label: style(".form-field span").color,
      panel: style(".lead-side-panel div").backgroundColor,
    };
  });
  assert.deepEqual(colors, {
    title: "rgb(15, 23, 42)",
    subtitle: "rgb(71, 85, 105)",
    label: "rgb(15, 23, 42)",
    panel: "rgb(248, 250, 252)",
  });
});
