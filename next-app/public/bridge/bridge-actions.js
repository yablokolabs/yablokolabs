export const getServicesAction = {
  name: "get_services",
  description: "List Yabloko Labs services, products and MCP servers with their public links.",
  effect: "read",
  availability: "bridge",
  callerOrigins: ["*"],
  inputSchema: { type: "object", properties: {}, additionalProperties: false },
  execute(args) {
    if (!args || Object.getPrototypeOf(args) !== Object.prototype || Object.keys(args).length) {
      throw new Error("get_services takes an empty object.");
    }
    return {
      services: [
        { name: "Custom AI agents", description: "Design, deployment and operation of AI agents for business workflows.", url: "https://yablokolabs.com/ai-agents" },
        { name: "Q-Router", description: "Delivery route optimisation with traffic prediction.", url: "https://router.yablokolabs.com" },
        { name: "Q-AdMix", description: "Ad spend optimisation.", url: "https://admix.yablokolabs.com" },
        { name: "Q-Porter", description: "Port and airport logistics optimisation.", url: "https://porter.yablokolabs.com" },
        { name: "Q-Consent", description: "Consent and compliance management.", url: "https://consent.yablokolabs.com" },
        { name: "Jñāpakam", description: "Persistent memory for AI agents.", url: "https://mcpize.com/mcp/jnaapakam" },
        { name: "TruthLens", description: "Local trust scoring and hallucination risk analysis for model outputs.", url: "https://mcpize.com/mcp/truthlens" },
        { name: "NexaCore", description: "High-dimensional hypervector computing.", url: "https://mcpize.com/mcp/nexa-core" },
        { name: "AI Consent", description: "EU AI Act classification and remediation planning.", url: "https://mcpize.com/mcp/ai-consent" },
        { name: "CallLens", description: "Quality checks for sales and support calls.", url: "https://mcpize.com/mcp/calllens" },
      ],
    };
  },
};

export function registerActions(actions) {
  actions.register(getServicesAction);
}
