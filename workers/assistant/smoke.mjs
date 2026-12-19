const endpoint = "https://assistant.yablokolabs.com/activate";
const token = process.env.ACTIVATION_TOKEN;
if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("Invalid activation token.");

const codes = new Set([
  "HTTP_400", "HTTP_401", "HTTP_402", "HTTP_403", "HTTP_404", "HTTP_422", "HTTP_429",
  "HTTP_5XX", "HTTP_OTHER", "REDIRECT", "NETWORK", "TIMEOUT", "INVALID_JSON",
  "INVALID_RESPONSE", "TRUNCATED", "FILTERED", "EMPTY", "TOO_LONG",
  "LIMIT", "REPLAY", "CONFIG", "STORAGE",
]);

async function check(method) {
  const signal = AbortSignal.timeout(method === "HEAD" ? 4000 : 15000);
  try {
    const response = await fetch(endpoint, {
      method,
      headers: { Authorization: `Bearer ${token}` },
      signal,
      redirect: "manual",
    });
    if (response.status === 204) return null;
    if (response.status >= 300 && response.status < 400) return "REDIRECT";
    if (method === "HEAD") {
      if (response.status >= 500) return "HTTP_5XX";
      const code = `HTTP_${response.status}`;
      return codes.has(code) ? code : "HTTP_OTHER";
    }
    const body = await response.json();
    return codes.has(body?.code) ? body.code : "UNKNOWN";
  } catch (error) {
    if (signal.aborted || error?.name === "TimeoutError") return "TIMEOUT";
    return error instanceof SyntaxError ? "UNKNOWN" : "NETWORK";
  }
}

// Wait for the new deployment. Only POST can consume a provider reservation.
for (let attempt = 1; ; attempt++) {
  const code = await check("HEAD");
  if (!code) break;
  if (attempt === 8) throw new Error(`Worker readiness failed (${code}).`);
  await new Promise((resolve) => setTimeout(resolve, 2000));
}
const code = await check("POST");
if (code) throw new Error(`Gnani smoke check failed (${code}).`);
