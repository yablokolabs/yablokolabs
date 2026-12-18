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

The Worker accepts the HTTPS origins `yablokolabs.com` and `www.yablokolabs.com`.
Cloudflare applies an approximate limit of five requests per IP per minute at each
location. The Worker returns only
the final suggestion. If a request times out, exceeds the limit or fails, the
assistant continues to the name prompt. The original description goes to
Formspree when the visitor selects **Send my request**. The suggestion stays
out of the submission.

## Deployment

Set these repository Actions secrets for the [Worker workflow](../../.github/workflows/assistant.yml).

- `GNANI_API_KEY` authenticates requests to Gnani. Keep it in the Worker secret
  binding and out of the Next.js build.
- `CLOUDFLARE_ACCOUNT_ID` identifies the account that hosts the `yablokolabs.com` zone.
- `CLOUDFLARE_API_TOKEN` must allow deployment of the Worker and its custom
  domain, `assistant.yablokolabs.com`.

The workflow runs unit tests on matching pull requests and pushes to `main`.
After tests pass, it deploys on a matching push to `main` or a manual run on
`main`. The deployment binds `GNANI_API_KEY` as a Worker secret.

## Tests

Run the topic and Worker tests from the repository root with Node.js 22.
They use test responses for Gnani and require no credentials.

```bash
node --test next-app/tests/assistant-topics.test.mjs workers/assistant/test/worker.test.mjs
```

The [website tests](../../next-app/README.md#tests) cover the browser flow.
