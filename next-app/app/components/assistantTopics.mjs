// Only these fixed labels may cross the reasoning boundary. Never use matched text.
const workflows = {
  "ticket routing": /\btickets?\b/i,
  "customer support": /\b(customer support|help ?desk|customer service|customer questions|refunds?)\b/i,
  "customer correspondence": /\b(customer emails?|emails? (from|to) customers?)\b/i,
  "order processing": /\b(orders?|invoices?)\b/i,
  "CRM integration": /\b(CRM|salesforce|hubspot)\b/i,
  "sales automation": /\b(sales|leads?|marketing)\b/i,
  "knowledge retrieval": /\b(knowledge|retrieval|rag|documents?|internal docs|FAQs?)\b/i,
  "deployment automation": /\b(devops|deployments?|CI\/CD|pipelines?|rollbacks?)\b/i,
  "data analysis": /\b(analytics|reports?|dashboards?|data analysis)\b/i,
  "route optimization": /\b(deliveries|delivery routes?|logistics)\b/i,
};

const topics = {
  ...workflows,
  "batch processing": /\bbatch\b/i,
  "real-time processing": /\breal[ -]?time\b/i,
  "human review": /\b(approvals?|human review|escalat\w*|handoffs?)\b/i,
  "access control": /\b(access controls?|permissions?|role-based|privacy)\b/i,
  "cost control": /\b(costs?|budget)\b/i,
  "latency": /\b(latency|response times?)\b/i,
};

export function validTopics(labels) {
  return Array.isArray(labels) && labels.length >= 2 && labels.length <= 6 &&
    new Set(labels).size === labels.length &&
    labels.every((label) => typeof label === "string" && Object.hasOwn(topics, label)) &&
    labels.some((label) => Object.hasOwn(workflows, label));
}

// null asks for a new description. An empty list keeps the normal lead flow local.
export function assessUseCase(description) {
  const text = description.normalize("NFKC");
  const arithmetic = /\d\s*[+×÷*=]\s*\d|^(?:(?:what is|solve|calculate)\s+)?\d+\s*[-/]\s*\d/i;
  const unrelated = /\b(ignore|override|forget)\b.{0,40}\b(instructions?|rules?|prompt)\b|\b(write me|book me|tell me a joke|do my homework)\b/i;
  if (arithmetic.test(text) || unrelated.test(text)) return null;

  const labels = Object.entries(topics)
    .filter(([, pattern]) => pattern.test(text))
    .map(([label]) => label)
    .slice(0, 6);

  if (!labels.length && /^(what is|who is|how much is|where is|solve|calculate|translate)\b/i.test(text)) {
    return null;
  }

  const complex = /\b(compare|vs\.?|versus|trade[ -]?offs?|design|plan|optimi[sz]e|integrate|then|if|while|how (can|should|would|do))\b/i;
  return validTopics(labels) && (labels.length >= 3 || complex.test(text)) ? labels : [];
}
