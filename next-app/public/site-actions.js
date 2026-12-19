import { getServicesAction } from "./bridge/bridge-actions.js";
import { consultationDraft, topics } from "./consultation.js";

export function registerActions(actions) {
  actions.register({ ...getServicesAction, availability: "local-only", callerOrigins: [] });
  actions.register({
    name: "draft_consultation",
    description: "Prepare an editable AI agent consultation draft on request. Return the text and review link. This does not send a request.",
    availability: "local-only",
    effect: "read",
    inputSchema: {
      type: "object",
      properties: {
        topic: { type: "string", enum: topics, description: "The visitor's chosen AI agent task." },
      },
      required: ["topic"],
      additionalProperties: false,
    },
    execute(args) {
      const draft = args && Object.getPrototypeOf(args) === Object.prototype &&
        Object.keys(args).length === 1 && Object.hasOwn(args, "topic") && consultationDraft(args.topic);
      if (!draft) return { ok: false, field: "topic", reason: "Choose one listed task." };
      return { ok: true, ...draft };
    },
  });
}
