import { test, before } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "fs";
import { join } from "path";
import { JSDOM } from "jsdom";

// A statically exported marketing site must ship crawlable markup, not an empty
// shell that only paints once JavaScript has run. These tests read the exported
// files exactly as a crawler would receive them.
const PAGES = {
  home: join(process.cwd(), "out", "index.html"),
  aiAgents: join(process.cwd(), "out", "ai-agents.html"),
};

const html = {};

before(() => {
  for (const [name, path] of Object.entries(PAGES)) {
    if (!existsSync(path)) {
      throw new Error(`Built page not found at ${path}. Run "npm run build" before "npm test".`);
    }
    html[name] = readFileSync(path, "utf8");
  }
});

test("exported pages ship rendered markup, not an empty shell", () => {
  for (const [name, contents] of Object.entries(html)) {
    const sectionCount = (contents.match(/<section/g) ?? []).length;
    assert.ok(
      sectionCount > 0,
      `${name} contains no <section> elements in its exported HTML, ` +
        `which means the page body is not server-rendered and crawlers receive an empty shell.`,
    );
  }
});

test("the AI Agents page ships its headline copy as crawlable text", () => {
  assert.match(
    html.aiAgents,
    /<h1[^>]*>[^<]*Custom AI Agents/,
    "The h1 is not present as rendered HTML in the exported page.",
  );
});

test("structured data reaches the exported HTML as a real script tag", () => {
  const scripts = html.aiAgents.match(/<script type="application\/ld\+json">/g) ?? [];
  assert.ok(
    scripts.length >= 2,
    `Expected the Service and research JSON-LD blocks as script tags in the exported HTML, found ${scripts.length}. ` +
      `Structured data that only exists in the client payload is unreliable for search engines.`,
  );
  assert.ok(
    html.aiAgents.includes("SoftwareSourceCode"),
    "The standards research JSON-LD is missing from the exported HTML.",
  );
});

test("AI agent offers express the advertised monthly starting prices", () => {
  const { document } = new JSDOM(html.aiAgents).window;
  const cards = [...document.querySelectorAll(".pricing-card")];
  assert.ok(cards.length > 0, "Expected visible pricing cards");

  const service = [...document.querySelectorAll('script[type="application/ld+json"]')]
    .map(block => JSON.parse(block.textContent))
    .find(block => block["@type"] === "Service");
  assert.equal(service.offers.length, cards.length);
  for (const card of cards) {
    const name = card.querySelector(".pricing-badge").textContent.trim();
    const heading = card.querySelector("h3").textContent.trim();
    const match = /^From £([\d,]+)\/month$/.exec(heading);
    assert.ok(match, heading);
    const offer = service.offers.find(item => item.name === name);
    assert.ok(offer, `Missing named offer for ${name}`);
    assert.equal(offer.price, undefined, "A starting price cannot promise a fixed fee");
    const specification = offer.priceSpecification;
    assert.equal(specification.price, undefined);
    assert.equal(Number(specification.minPrice), Number(match[1].replaceAll(",", "")));
    assert.equal(specification.priceCurrency, "GBP");
    assert.equal(specification.referenceQuantity.value, 1);
    assert.equal(specification.referenceQuantity.unitCode, "MON");
    assert.ok(card.closest("#pricing"), "The pricing link must lead to the cards");
  }
});
