export async function suggest(topics, key) {
  const response = await fetch("https://api.vachana.ai/v1/chat/completions", {
    method: "POST",
    redirect: "manual",
    signal: AbortSignal.timeout(6500),
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "evon-v3.5",
      enable_thinking: true,
      reasoning_budget: 512,
      max_tokens: 768,
      messages: [
        {
          role: "system",
          content: "Help a Yabloko Labs visitor plan a business AI agent. Suggest one workflow and explain one design trade-off across the listed topics. Use at most two short plain-text sentences. Do not ask questions, give prices, promise services, or request personal data.",
        },
        { role: "user", content: topics.join(", ") },
      ],
    }),
  });
  if (!response.ok) return null;
  const choice = (await response.json()).choices?.[0];
  const content = choice?.message?.content;
  if (choice?.finish_reason !== "stop" || typeof content !== "string" || content.length > 600) return null;
  return content.trim();
}
