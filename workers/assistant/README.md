# Yabloko Labs Assistant — Gnani fallback

The [assistant](../../next-app/app/components/AiAgentAssistant.tsx) asks for one
design suggestion when it detects a complex business workflow. The browser
classifies the description locally using [fixed topics](../../next-app/app/components/assistantTopics.mjs).
Simple descriptions continue through the form without a model call.

## Request and response

The browser sends a JSON body to `POST https://assistant.yablokolabs.com/suggest`.

```json
{"topics":["ticket routing","batch processing","real-time processing"]}
```

The Worker checks the list again. It accepts two to six distinct labels,
including at least one workflow. It rejects extra fields and free text.
Only the labels and a fixed prompt go to Gnani's Vachana API. The visitor's
description, contact details and chat history stay out of the model request.

The Worker returns only the final suggestion. If suggestions are off, a limit
is reached, or the Worker or provider is unavailable, the assistant continues
to the name prompt. Visitors can still submit the form. **Send my request**
sends the original description and contact details to Formspree and excludes
the suggestion.

## Public request limits

The Worker allows the HTTPS origins `yablokolabs.com` and `www.yablokolabs.com`.
Cloudflare applies an approximate limit of five requests per IP per minute at
each location. One SQLite-backed Durable Object enforces two daily limits across
all locations and both origins. Each UTC day allows **1,000 attempts per IP**
and **10,000 attempts in total**. The Worker reserves both slots before
calling Gnani. Failed calls consume their slots. If the reservation fails,
the Worker skips Gnani.

## Deployment

**Suggestions are off by default.** Matching pull requests and pushes run
tests only. The [Worker workflow](../../.github/workflows/assistant.yml)
deploys manually from `main` after tests pass.

In GitHub, configure the `assistant-production` environment under **Settings →
Environments**. Set required reviewers and restrict deployment to `main`.
The workflow names the environment but does not create these protection rules.

Set the Actions secrets `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` for
the Worker, its Durable Object and the custom domain `assistant.yablokolabs.com`.
Set `GNANI_API_KEY` for activation. Keep secrets out of the GitHub Pages build.

In **Actions → Assistant Worker → Run workflow**, select `main` and a mode.

- **enable** makes one billable Gnani smoke check with fixed topics, separate
  from the public daily limits. A failed check stops deployment. Start a new
  manual run to retry. A successful check allows deployment with the key as
  a Worker secret and `GNANI_ENABLED=true`.
- **disable** deploys `GNANI_ENABLED=false` without calling Gnani or requiring
  its key. This stops new provider calls without redeploying the website.

## Tests

Run from the repository root with Node.js 22.23 or later. These tests use
local SQLite and test responses for Gnani. They need no credentials.

```bash
node --test workers/assistant/test/*.test.mjs next-app/tests/assistant-topics.test.mjs
```

The [browser tests](../../next-app/README.md#tests) also verify form submission
when the Worker is absent, times out, rejects a request or reaches its limit.
