const endpoint = "https://assistant.yablokolabs.com/activate";
const token = process.env.ACTIVATION_TOKEN;
if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("Invalid activation token.");

const codes = new Set([
  "HTTP_400", "HTTP_401", "HTTP_402", "HTTP_403", "HTTP_404", "HTTP_422", "HTTP_429",
  "HTTP_5XX", "HTTP_OTHER", "REDIRECT", "NETWORK", "TIMEOUT", "INVALID_JSON",
  "INVALID_RESPONSE", "TRUNCATED", "FILTERED", "EMPTY", "TOO_LONG",
  "LIMIT", "REPLAY", "CONFIG", "STORAGE",
]);

function transportFailure(error) {
  const code = error?.cause?.code ?? error?.code;
  if (["ENOTFOUND", "EAI_AGAIN"].includes(code)) return "DNS";
  if ([
    "ERR_TLS_CERT_ALTNAME_INVALID", "CERT_HAS_EXPIRED", "CERT_NOT_YET_VALID",
    "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
    "ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE", "ERR_SSL_WRONG_VERSION_NUMBER",
  ].includes(code)) return "TLS";
  if ([
    "ECONNRESET", "ECONNREFUSED", "ETIMEDOUT", "ENETUNREACH", "EHOSTUNREACH",
    "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_SOCKET",
  ].includes(code)) return "CONNECT";
  return "NETWORK";
}

const headTimeout = 4000;

async function check(method) {
  const signal = AbortSignal.timeout(method === "HEAD" ? headTimeout : 15000);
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
    return error instanceof SyntaxError ? "UNKNOWN" : transportFailure(error);
  }
}

// Allow time for the new hostname and certificate. Only POST can consume a reservation.
const deadline = performance.now() + 120_000;
let delay = 2000;
for (let attempt = 1; ; attempt++) {
  const code = await check("HEAD");
  if (!code) break;
  if (attempt === 10 || performance.now() + delay + headTimeout > deadline) {
    throw new Error(`Worker readiness failed (${code}).`);
  }
  await new Promise((resolve) => setTimeout(resolve, delay));
  delay = Math.min(delay * 2, 16_000);
}
const code = await check("POST");
if (code) throw new Error(`Gnani smoke check failed (${code}).`);
