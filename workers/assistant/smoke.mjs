import { suggest } from "./src/gnani.mjs";

const key = process.env.GNANI_API_KEY;
if (!key) throw new Error("Missing Gnani API key");

// A single fixed, bounded request. Never print provider content or transport errors.
const result = await suggest(["ticket routing", "human review"], key).catch(() => null);
if (!result) throw new Error("Gnani smoke check failed. Activation stopped.");
