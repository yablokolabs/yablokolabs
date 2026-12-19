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

## Pilot limits

The Worker accepts browser requests from `https://yablokolabs.com` and
`https://www.yablokolabs.com`. Cloudflare applies an approximate limit of
five requests per IP per minute at each location.

One SQLite-backed Durable Object tracks attempts across both origins and all
locations. Set both limits in [wrangler.toml](wrangler.toml).

| Variable | Pilot value | Maximum |
| --- | --- | --- |
| `GNANI_DAILY_LIMIT` | `"10"` | 10 public attempts per UTC day |
| `GNANI_TOTAL_LIMIT` | `"50"` | 50 attempts over the pilot, including activation checks |

Both values must be positive integers within these limits. Missing or invalid
settings block calls. The Worker reserves a slot before every provider request.
Failures and timeouts consume the slot. The total persists across restarts and
deployments and never resets automatically. These limits count attempts.
Check credit coverage separately with Gnani.

## Production setup

Suggestions are off by default. Pushes and pull requests run tests only.
In GitHub **Settings → Environments**, restrict `assistant-production` to
`main` and require reviewer approval. Scope the Actions secrets to this
environment where possible.

- `CLOUDFLARE_ACCOUNT_ID` identifies the account hosting the Worker.
- `CLOUDFLARE_API_TOKEN` needs access to deploy the Worker and its Durable
  Object. Restrict the token to that account and grant Workers Routes Write
  only for the `yablokolabs.com` zone to manage `assistant.yablokolabs.com`.
- `GNANI_API_KEY` is the website key. Keep it in the Worker secret binding
  and out of the static site build.

## Enable or disable suggestions

Run **Actions → [Assistant Worker](../../.github/workflows/assistant.yml) →
Run workflow** on `main`.

Select **disable** (the default) to stop new provider calls. This requires
no Gnani key or website deployment. The form stays available.

Before selecting **enable**, verify with Gnani that the website key can use
[`evon-v3.5`](https://docs.gnani.ai/api/LLM/chat-completions) on existing
credits with no overage charges. GitHub cannot verify these account settings.
Select the confirmation checkbox only after verification.

1. The workflow tests the consultation fallback with synthetic data and no
   real lead submission.
2. It deploys a locked Worker with a digest of a random, single-use token.
   The workflow sends up to ten authenticated `HEAD /activate` checks over
   at most two minutes while DNS and TLS become available. It waits two
   seconds after the first failure and doubles the wait up to 16 seconds.
   If no check returns HTTP 204, activation stops without calling Gnani.
3. One authenticated `POST /activate` reserves a slot in the shared ledger.
   The Worker calls Gnani once using fixed topics. Only a successful check
   unlocks public suggestions. A failed provider check leaves the Worker locked.

Never retry the POST. If activation status is uncertain, run **disable**
before a new approved attempt. Diagnose failures from the workflow stage
and sanitized code. Never log credentials, tokens or provider responses.

| Code | What to check |
| --- | --- |
| `CONFIG`, `LIMIT`, `STORAGE` | Pilot settings, remaining attempts and Durable Object availability |
| `HTTP_401`, `HTTP_403`, `HTTP_429` | Website key access and Gnani quota |
| `DNS` | Whether the Worker hostname resolves |
| `TLS` | Certificate provisioning and validity for the Worker hostname |
| `CONNECT` | Whether the runner can connect to the Worker |
| `TIMEOUT`, `NETWORK` | Connectivity and response time at the reported stage |
| `TRUNCATED`, `INVALID_RESPONSE` | Token limits and the documented response format |

## Tests

Run from the repository root with Node.js 22.23 or later. These tests use
local SQLite and test responses for Gnani. They need no credentials.

```bash
node --test workers/assistant/test/*.test.mjs next-app/tests/assistant-topics.test.mjs
```

The [browser tests](../../next-app/README.md#tests) also verify form submission
when the Worker is absent, times out, rejects a request or reaches its limit.
