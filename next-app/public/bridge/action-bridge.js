import { getServicesAction } from "./bridge-actions.js";

const protocol = "nsdeploy-actions-v1";
const peer = window.parent !== window ? window.parent : window.opener;
const { execute, callerOrigins, ...entry } = getServicesAction;
const fields = new Set(["id", "type", "name", "requestId", "args", "slyData"]);

function serve(port) {
  // The runtime opens a fresh frame for each execution.
  let served = false;
  window.addEventListener("pagehide", () => port.close(), { once: true });
  port.onmessage = ({ data }) => {
    const id = data?.id;
    if (!Number.isSafeInteger(id)) return;
    const deny = () => port.postMessage({ id, ok: false, error: "Invalid public read request." });
    if (data.type === "catalog" && Object.keys(data).length === 2) {
      port.postMessage({ id, ok: true, value: [entry] });
      return;
    }
    const { type, name, requestId, args, slyData = {} } = data;
    if (Object.keys(data).some((key) => !fields.has(key))) return deny();
    if (!slyData || Object.getPrototypeOf(slyData) !== Object.prototype || Object.keys(slyData).length) return deny();
    if (served || type !== "execute" || name !== entry.name ||
        typeof requestId !== "string" || !requestId || requestId.length > 200) {
      return deny();
    }
    try {
      const value = execute(args);
      served = true;
      port.postMessage({ id, ok: true, value });
    } catch {
      deny();
    }
  };
}

if (peer) {
  // Only the readiness signal is broadcast. Results stay on the transferred port.
  const ready = () => peer.postMessage({ protocol, type: "ready" }, "*");
  const timer = setInterval(ready, 250);
  const expiry = setTimeout(stop, 120_000);
  function stop() {
    clearInterval(timer);
    clearTimeout(expiry);
    window.removeEventListener("message", connect);
    window.removeEventListener("pagehide", stop);
  }
  function connect(event) {
    if (event.source !== peer || !/^https?:\/\//.test(event.origin) ||
        !(callerOrigins.includes("*") || callerOrigins.includes(event.origin)) ||
        event.data?.protocol !== protocol || event.data.type !== "connect" || event.ports.length !== 1) return;
    stop();
    serve(event.ports[0]);
  }
  window.addEventListener("pagehide", stop);
  window.addEventListener("message", connect);
  ready();
}
