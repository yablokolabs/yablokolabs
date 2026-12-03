import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { JSDOM } from "jsdom";

function structuredFacts(page, type) {
  const html = readFileSync(`out/${page}.html`, "utf8");
  const document = new JSDOM(html).window.document;
  return [...document.querySelectorAll('script[type="application/ld+json"]')]
    .flatMap(script => JSON.parse(script.textContent))
    .filter(node => node["@type"] === type);
}

test("course workload gives the weekly range across the six-week cohort", () => {
  const [course] = structuredFacts("cohort", "Course");
  assert.match(course.hasCourseInstance.courseWorkload, /10[–-]12 hours (?:a|per) week/i);
  assert.match(course.hasCourseInstance.courseWorkload, /six weeks/i);
});

test("course pricing distinguishes paid participation from free registration", () => {
  const [course] = structuredFacts("cohort", "Course");
  assert.match(course.description, /paid pilot/i);
  assert.match(course.description, /(?:registration|registering interest) is free/i);
});

test("remote job postings accept applications worldwide", () => {
  const jobs = structuredFacts("careers", "JobPosting");
  assert.equal(jobs.length, 2);
  for (const job of jobs) {
    assert.equal(job.jobLocationType, "TELECOMMUTE");
    assert.equal(job.applicantLocationRequirements, undefined);
    assert.match(job.description, /worldwide/i);
  }
});
