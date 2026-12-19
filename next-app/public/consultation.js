const templates = {
  support: "I want an AI agent to answer common customer questions and pass complex cases to our support team.",
  knowledge: "I want an AI agent to search our internal documents and cite the sources it uses.",
  automation: "I want an AI agent to automate a recurring business task and flag exceptions for review.",
};

export const topics = Object.keys(templates);

export function consultationDraft(topic) {
  if (typeof topic !== "string" || !Object.hasOwn(templates, topic)) return null;
  return {
    challenge: templates[topic],
    url: "https://yablokolabs.com/ai-agents#consultation/" + topic,
  };
}
