import { readFileSync, writeFileSync } from "fs";
import { extractOrder, normalizeSpokenList } from "../lib/agent/extract.ts";
import { detectLanguage } from "../lib/languages.ts";

const cases = JSON.parse(readFileSync("/tmp/lang-audit/cases.json", "utf8"));

function score(caseId, lines) {
  const gloss = lines.map((l) => `${l.gloss || ""} ${l.phrase}`).join(" | ");
  const checks = [];
  if (caseId === "hinglish-dal") {
    checks.push(["dal", /dal|toor|अरहर/i.test(gloss)]);
    checks.push(["rice", /rice|chawal|चावल/i.test(gloss)]);
    return checks;
  }
  const needsColgateAtta = ![
    "kanglish",
    "kn",
    "hinglish-oil",
    "hinglish-maggi",
  ].includes(caseId);
  if (needsColgateAtta) {
    checks.push(["colgate", /colgate|कोलगेट|ಕಾಲ್ಗೇಟ್|కోల్గేట్|கால்கேட்|കോൾഗേറ്റ്|কোলগেট|કોલગેટ|ਕੋਲਗੇਟ|کولگیٹ/i.test(gloss)]);
    checks.push(["atta", /atta|aata|आटा|ಆಟಾ|ಆಟ್ಟಾ|అట్టా|அட்டா|അട്ട|আটা|આટા|ਆਟਾ|آٹا/i.test(gloss)]);
  }
  if (caseId === "kanglish" || caseId === "kn" || caseId === "hinglish-oil") {
    checks.push(["lux", /lux|sabun|soap|ಸೋಪ್/i.test(gloss)]);
    checks.push(["sunflower/oil", /sunflower|oil|सूरजमुखी|तेल/i.test(gloss)]);
  }
  if (caseId === "hinglish-maggi") {
    checks.push(["maggi", /maggi|मैगी/i.test(gloss)]);
    checks.push(["brush", /brush|toothbrush|टूथब्रश/i.test(gloss)]);
  }
  return checks;
}

const results = [];
for (const c of cases) {
  const detected = detectLanguage(c.text);
  const norm = normalizeSpokenList(c.text);
  let extraction = null;
  let error = null;
  try {
    extraction = await extractOrder(c.text);
  } catch (e) {
    error = e instanceof Error ? e.message : String(e);
  }
  const lines = extraction?.lines || [];
  const checks = score(c.id, lines);
  const failedChecks = checks.filter(([, ok]) => !ok).map(([name]) => name);
  const langOk = detected === c.lang;
  const ok = !error && lines.length >= 2 && failedChecks.length === 0 && langOk;
  const row = {
    id: c.id,
    expectLang: c.lang,
    detected,
    norm,
    lineCount: lines.length,
    lines: lines.map((l) => ({ qty: l.qty, gloss: l.gloss, phrase: l.phrase })),
    failedChecks,
    langOk,
    error,
    ok,
  };
  results.push(row);
  console.log(
    `${ok ? "PASS" : "FAIL"} ${c.id} detect=${detected} expect=${c.lang} lines=${lines.length} failed=${failedChecks.join(",") || "-"} err=${error || "-"}`,
  );
  if (!ok) console.log("   lines", JSON.stringify(lines));
  if (!langOk) console.log("   lang mismatch");
  if (norm !== c.text.replace(/\s+/g, " ").trim()) console.log("   norm:", norm);
}

writeFileSync("/tmp/lang-audit/results.json", JSON.stringify(results, null, 2));
const failed = results.filter((r) => !r.ok);
console.log(`\nSUMMARY ${results.length - failed.length}/${results.length} pass, ${failed.length} fail`);
console.log("FAIL_IDS", failed.map((r) => r.id).join(", ") || "(none)");
