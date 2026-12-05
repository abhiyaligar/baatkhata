/**
 * Soft SIE check. Lists served models and warns when a configured id is not served.
 * With --warm, also sends one tiny request to the embed, rerank, chat (primary and fallback) and guard models to load them.
 * --warm-media also warms whisper and OCR.
 * Never prints secret values and never exits non-zero for a missing model.
 *
 * Usage: SIE_API_KEY=… npm run doctor:sie [-- --warm [--warm-media]]
 */
import { models, whisperChain } from "../lib/config/models";
import { missingConfiguredModels, warmUp } from "../lib/sie";
import { warmTargets } from "../lib/sie-warmup";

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

  if (checked) {
    // Voice tries these in order (lib/agent/read.ts). At least one must be served.
    const whisperMissing = new Set((await missingConfiguredModels([...whisperChain])).missing);
    for (const id of whisperChain) console.log(`sie: whisper ${id}: ${whisperMissing.has(id) ? "NOT served" : "served"}`);
    if (whisperChain.every((id) => whisperMissing.has(id))) console.log("sie: WARN no whisper model is served, voice notes will fail");
  }

  if (process.argv.includes("--warm")) {
    const results = await warmUp(warmTargets({ media: process.argv.includes("--warm-media") }));
    for (const r of results) console.log(`sie: warm ${r.ok ? "ok" : `failed (${r.error})`}: ${r.model} ${r.ms}ms`);
  }
}

main().catch((err) => {
  console.log(`sie: doctor error: ${err instanceof Error ? err.message : "unknown"}`);
});
