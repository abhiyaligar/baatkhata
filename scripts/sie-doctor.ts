/**
 * Soft SIE check. Lists served models and warns when a configured id is not served.
 * With --warm, also sends one tiny request to the embed, rerank and chat models to load them.
 * Never prints secret values and never exits non-zero for a missing model.
 *
 * Usage: SIE_API_KEY=… npm run doctor:sie [-- --warm]
 */
import { models } from "../lib/config/models";
import { missingConfiguredModels, warmUp } from "../lib/sie";

async function main(): Promise<void> {
  if (!process.env.SIE_API_KEY?.trim()) {
    console.log("sie: skipped (SIE_API_KEY is not set)");
    return;
  }
  const configured = Object.values(models);
  const { missing, checked } = await missingConfiguredModels(configured);
  if (!checked) console.log("sie: could not list models (listModels failed)");
  else if (missing.length === 0) console.log("sie: all configured models are listed");
  else for (const id of missing) console.log(`sie: WARN configured model not listed: ${id}`);

  if (process.argv.includes("--warm")) {
    const results = await warmUp({ embed: models.embed, rerank: models.rerank, chat: models.chat });
    for (const r of results) console.log(`sie: warm ${r.ok ? "ok" : `failed (${r.error})`}: ${r.model}`);
  }
}

main().catch((err) => {
  console.log(`sie: doctor error: ${err instanceof Error ? err.message : "unknown"}`);
});
