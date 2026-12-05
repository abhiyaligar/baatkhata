import { describe, expect, it } from "vitest";
import { gateExistingAlias, gateVariant } from "../lib/agent/script-variants-gate";

// Render dry run: aliases the generation gate added and the existing-alias gate then removed.
const FLIP_FLOP: Array<[string, string]> = [
  ["Colgate Soft Toothbrush", "కోల్గేట్ సాఫ్ట్ టూత్ బ్రష్"],
  ["Oral-B CrissCross Toothbrush", "ஓரல்-பி கிரிஸ்கிராஸ் டூத் பிரஷ்"],
  ["India Gate Classic Rice 1kg", "ఇండియా గేట్ క్లాసిక్ రైస్"],
];

// Names with generated variants that the generator accepts (or accepted in production).
const PAIRS: Array<[string, string]> = [
  ...FLIP_FLOP,
  ["Oral-B CrissCross Toothbrush", "ఓరల్ బి క్రిస్ క్రాస్ టూత్ బ్రష్"],
  ["Tata Sampann Toor Dal 1kg", "టాటా సంపన్న తూర్ దాల్"],
  ["Colgate Soft Toothbrush", "கோல்கேட் சாஃப்ட் டூத் பிரஷ்"],
  ["Colgate Soft Toothbrush", "കോൾഗേറ്റ് സോഫ്റ്റ് ടൂത്ത്ബ്രഷ്"],
  ["Oral-B CrissCross Toothbrush", "ഓറൽ ബി ക്രിസ്ക്രോസ് ടൂത്ത്ബ്രഷ്"],
  ["India Gate Classic Rice 1kg", "இந்தியா கேட் கிளாசிக் ரைஸ்"],
  ["India Gate Classic Rice 1kg", "ಇಂಡಿಯಾ ಗೇಟ್ ಕ್ಲಾಸಿಕ್ ರೈಸ್"],
  ["India Gate Classic Rice 1kg", "ഇന്ത്യ ഗേറ്റ് ക്ലാസിക് റൈസ്"],
  ["India Gate Classic Rice 1kg", "இந்தியா கேட் கிளாசிக் அரிசி 1 கிலோ"],
  ["Tata Sampann Toor Dal 1kg", "டாடா சம்பன்ன தூர் தால்"],
  ["Tata Sampann Toor Dal 1kg", "ടാറ്റ സമ്പന്ന തൂർ ദാൽ"],
  ["Amul Taaza milk 1L", "அமுல் தசா பால் 1 லிட்டர்"],
  ["Engine Mustard Oil 1L", "ఇంజన్ ముస్టర్డ్ ఆయిల్ 1 లీటర్"],
  ["Fortune Sunflower Oil 1L", "ഫോര്ച്യൂണ് സണ്ഫ്ലവര് ഓയില് 1 ലിറ്റര്"],
  ["Lux Soap", "லக்ஸ் சோப்பு"],
  ["Lux Soap", "లక్స్ సోప్"],
  ["Maggi Noodles", "మ్యాగీ నూడిల్స్"],
  ["Colgate Toothpaste", "కోల్గేట్ టూత్ పేస్ట్"],
  ["Parle Biscuit", "பார்லே பிஸ்கட்"],
  ["Tata Tea Gold 250g", "టాటా టీ గోల్డ్"],
];

describe("gateVariant and gateExistingAlias agree", () => {
  it("keeps the three flip-flop aliases", () => {
    for (const [name, alias] of FLIP_FLOP) {
      expect(gateVariant(alias, name).ok, `${name} / ${alias}`).toBe(true);
      expect(gateExistingAlias(alias, name).ok, `${name} / ${alias}`).toBe(true);
    }
  });

  it("every alias the generation gate accepts also passes the existing-alias gate", () => {
    for (const [name, alias] of PAIRS) {
      const generated = gateVariant(alias, name);
      if (!generated.ok) continue;
      const saved = gateExistingAlias(generated.text, name);
      expect(saved.ok, `${name} / ${alias}: ${saved.reason}`).toBe(true);
    }
  });

  it("accepts the split-word and Telugu spellings that were rejected", () => {
    expect(gateVariant("ఓరల్ బి క్రిస్ క్రాస్ టూత్ బ్రష్", "Oral-B CrissCross Toothbrush").ok).toBe(true);
    expect(gateVariant("టాటా సంపన్న తూర్ దాల్", "Tata Sampann Toor Dal 1kg").ok).toBe(true);
  });

  it("still removes translated or invented words", () => {
    expect(gateExistingAlias("ಮೆಟರ್ ಟೂರ್ ಡಲ್", "MTR Toor Dal 1kg").ok).toBe(false);
    expect(gateExistingAlias("టూత్ పౌడర్", "Colgate Soft Toothbrush").ok).toBe(false);
  });
});
