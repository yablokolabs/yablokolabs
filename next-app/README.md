This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://nextjs.org/docs/app/api-reference/cli/create-next-app).

## Getting Started

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.tsx`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Public site guide

The [manifest](public/agent-manifest.json) describes a guide run by the calling site.
It has no access to Gnani, visitor information or form submission. Keep the published
[service directory](public/bridge/bridge-actions.js) and the
[guide](public/yabloko_site_guide.network.json) in sync with the public pages.

- The [bridge](public/bridge/action-bridge.html) accepts one `get_services` read per
  connection from any HTTP or HTTPS origin. It takes an empty object and returns
  service names, descriptions and links. It makes no provider calls.
- The local `draft_consultation` action returns a fixed task and a review link.
  Visitors can also open `/ai-agents#consultation/support`, `#consultation/knowledge`
  or `#consultation/automation` on the AI Agents page. The form fills only an empty
  task field. Visitors enter contact details, edit the draft and select
  **Request Consultation** to send it. Keep free text and contact details out of URLs.

## Tests

```bash
npx playwright install chromium  # once for the browser tests
npm run build   # required first — tests read the static export in out/
npm test
```

The suite includes these checks on the exported site and its assistant.

- `tests/agent-manifest.test.mjs`, `tests/guide-bridge.test.mjs` and
  `tests/consultation-draft.test.mjs` check the published tools, cross-origin
  access and visitor review in Chromium. Form submissions are intercepted locally.
- `tests/assistant-topics.test.mjs` checks which use cases qualify for a Gnani suggestion.
- `tests/assistant-reasoning.test.mjs` runs the widget in Chromium against the local export.
  It checks that conversational questions stay out of the consultation summary.
  It intercepts network requests to check the topic labels, lead summary and error recovery
  without submitting a lead or using a live API key.
- `tests/governance-content.test.mjs` guards the standards claims on `/ai-agents`. Yabloko Labs holds no ISO
  certifications, so the shipped page must never assert one. The suite fails the build if certification-implying
  wording appears, if a promised standard goes missing, if the unpublished ISO/IEC TS 25570 is mentioned without
  being qualified as emerging, or if the research DOI stops resolving.
- `tests/prerender.test.mjs` guards server rendering. Wrapping `{children}` in a component loaded with
  `dynamic(..., { ssr: false })` silently strips every page down to an empty shell with no crawlable markup and no
  JSON-LD. The suite fails if the export stops shipping rendered HTML.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deployment

The [Pages workflow](../.github/workflows/nextjs-gh-pages.yml) builds and tests the
static export in `out/` and publishes it to GitHub Pages at [yablokolabs.com](https://yablokolabs.com).

The [assistant Worker](../workers/assistant/README.md) deploys separately. For complex requests,
the widget sends only predefined topic labels to the Worker. If it cannot get a suggestion,
the contact form continues normally. Keep `GNANI_API_KEY` out of the static build.
