import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const read = path => readFileSync(`out/${path}`, "utf8");

test("the machine-readable index and full text expose every public page's Markdown", () => {
  const index = read("llms.txt");
  const full = read("llms-full.txt");
  assert.ok(index.includes("(https://yablokolabs.com/llms-full.txt)"));
  const sitemap = new JSDOM(read("sitemap.xml"), { contentType: "text/xml" }).window.document;
  for (const loc of sitemap.querySelectorAll("loc")) {
    const url = new URL(loc.textContent);
    const page = url.pathname.slice(1) || "index";
    const markdown = read(page + ".md").trim();
    const html = new JSDOM(read(page + ".html")).window.document;
    const h1 = html.querySelector("h1");
    for (const block of h1.querySelectorAll(".block")) block.prepend(" ");
    const heading = h1.textContent.replace(/\s+/g, " ").trim();
    assert.ok(markdown.includes(heading), page);
    assert.ok(markdown.includes(url.href), page);
    assert.ok(index.includes(`(${url.origin}/${page}.md)`), page);
    assert.ok(full.includes(markdown), page);
  }
  assert.match(read("ai-agents.md"), /From £1,499\/month/);
  assert.match(read("cohort.md"), /paid pilot/);
  assert.match(read("careers.md"), /worldwide/i);
});
