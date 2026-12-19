// Store only local classifications. Provider text and causes never enter diagnostics.
const failures = new WeakMap();

function failure(code) {
  const error = new Error(code);
  failures.set(error, code);
  return error;
}

export function failureCode(error) {
  return failures.get(error) ?? "UNKNOWN";
}

function httpFailure(status) {
  if ([400, 401, 402, 403, 404, 422, 429].includes(status)) return failure(`HTTP_${status}`);
  if (status >= 500 && status < 600) return failure("HTTP_5XX");
  if (status >= 300 && status < 400) return failure("REDIRECT");
  return failure("HTTP_OTHER");
}

async function request(topics, key, signal) {
  return fetch("https://api.vachana.ai/v1/chat/completions", {
    method: "POST",
    redirect: "manual",
    signal,
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "evon-v3.5",
      enable_thinking: true,
      reasoning_budget: 512,
      max_tokens: 2048,
      messages: [
        {
          role: "system",
          content: "Help a Yabloko Labs visitor plan a business AI agent. Suggest one workflow and explain one design trade-off across the listed topics. Use at most two short plain-text sentences. Do not ask questions, give prices, promise services, or request personal data.",
        },
        { role: "user", content: topics.join(", ") },
      ],
    }),
  });
}

export async function suggest(topics, key) {
  const signal = AbortSignal.timeout(6500);
  const transportFailure = (error) => {
    if (signal.aborted || error?.name === "TimeoutError") throw failure("TIMEOUT");
    throw failure("NETWORK");
  };
  const response = await request(topics, key, signal).catch(transportFailure);
  if (!response.ok) throw httpFailure(response.status);

  const body = await response.json().catch((error) => {
    if (error instanceof SyntaxError) throw failure("INVALID_JSON");
    transportFailure(error);
  });
  const choice = body?.choices?.[0];
  if (choice?.finish_reason === "length") throw failure("TRUNCATED");
  if (choice?.finish_reason === "content_filter") throw failure("FILTERED");
  const content = choice?.message?.content;
  if (choice?.finish_reason !== "stop" || typeof content !== "string") throw failure("INVALID_RESPONSE");
  if (content.length > 600) throw failure("TOO_LONG");
  const suggestion = content.trim();
  if (!suggestion) throw failure("EMPTY");
  return suggestion;
}
