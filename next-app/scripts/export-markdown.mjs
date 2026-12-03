import { readFileSync, writeFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const read = path => readFileSync(path, "utf8");
const sitemap = new JSDOM(read("out/sitemap.xml"), { contentType: "text/xml" }).window.document;
const pages = [];
const links = [];

function markdown(node, base) {
  if (node.nodeType === 3) return node.textContent.replace(/\s+/g, " ");
  if (node.nodeType !== 1) return "";
  const tag = node.localName;
  if (node.matches("svg,script,style,nav,form,button,template,[hidden],[aria-hidden=true],.blog-diagram-status,.blog-diagram-zoom")) return "";
  if (tag === "pre") return "\n\n````\n" + node.textContent.trimEnd() + "\n````\n\n";
  if (tag === "img") return node.alt;
  if (tag === "br") return "\n";
  const text = [...node.childNodes].map(child => {
    const rendered = markdown(child, base);
    return child.matches?.("a, span, strong, time, small") && child.previousSibling?.nodeType === 1
      ? " " + rendered
      : rendered;
  }).join("");
  const value = text.trim();
  if (!value) return text;
  if (/^h[1-6]$/.test(tag)) return "\n\n" + "#".repeat(Number(tag[1])) + " " + value + "\n\n";
  if (tag === "a" && node.hasAttribute("href")) return `[${value}](${new URL(node.getAttribute("href"), base).href})`;
  if (tag === "code") return "`" + value + "`";
  if (tag === "li") return (node.parentElement.localName === "ol" ? "1. " : "- ") + value + "\n";
  if (tag === "tr") {
    const cells = [...node.cells].map(cell => markdown(cell, base).trim().replace(/\s+/g, " ").replaceAll("|", "\\|"));
    const header = node.querySelector("th") ? "| " + cells.map(() => "---").join(" | ") + " |\n" : "";
    return "| " + cells.join(" | ") + " |\n" + header;
  }
  if (node.matches("article,section,div,p,header,footer,ul,ol,figure,figcaption,summary,aside,table")) return "\n\n" + value + "\n\n";
  if (node.classList.contains("block")) return " " + value;
  return text;
}

for (const loc of sitemap.querySelectorAll("loc")) {
  const url = new URL(loc.textContent);
  const stem = url.pathname.slice(1) || "index";
  const doc = new JSDOM(read(`out/${stem}.html`)).window.document;
  const selector = stem === "index" ? "main, article, section, footer" : "main, article, section";
  const content = [...doc.querySelectorAll(selector)]
    .filter(node => !node.parentElement.closest("main, article, section"))
    .map(node => markdown(node, url)).join("\n");
  if (!content.includes("# ")) throw new Error(`Missing page content for ${url}`);
  const page = content.replace(/\n[ \t]+\n/g, "\n\n").replace(/\n{3,}/g, "\n\n").trim() + `\n\nSource: ${url.href}\n`;
  writeFileSync(`out/${stem}.md`, page);
  pages.push(page.trim());
  links.push(`- [${doc.title}](${url.origin}/${stem}.md)`);
}

writeFileSync("out/llms-full.txt", "# Yabloko Labs\n\n" + pages.join("\n\n---\n\n") + "\n");
writeFileSync("out/llms.txt", read("public/llms.txt").trimEnd() + "\n\n## Markdown pages\n\n" + links.join("\n") + "\n");
