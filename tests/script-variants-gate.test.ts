import { describe, expect, it } from "vitest";
import { gateVariant, stripOutputSizes, stripSizes } from "../lib/agent/script-variants-gate";

// Real production dry-run output from the old translate-based generator.
const BAD: Array<[string, string]> = [
  ["MTR Toor Dal 1kg", "ಟಿಆರ್‌ಟಿಆರ್ ಟಾವರ್ ಡಲ್ 1ಕೆಜಿ"],
  ["MTR Toor Dal 1kg", "மெட்ரோ ரயில் துறை"],
  ["MTR Toor Dal 1kg", "1 కిలోగ్రాము 100 గ్రాములు."],
  ["MTR Toor Dal 1kg", "ഇംഗ്ലീഷ് വിലാസം 1kg"],
  ["Mother Dairy Milk 1L", "ತಾಯಿಯ ಹಾಲು 1 ಲೀಟರ್"],
  ["Mother Dairy Milk 1L", "தாய் பால் 1 லிட்டர்"],
  ["Mother Dairy Milk 1L", "അമ്മയുടെ പാല്‍ 1 ലിറ്റര്‍"],
  ["Mother Dairy Milk 1L", "తల్లి డాయ్రీ పాలు 1 లీటర్"],
  ["Madhur Sugar 1kg", "పెద్ద చక్కెర 1 కిలోగ్రాము"],
  ["Madhur Sugar 1kg", "മധുരം 1 കിലോ"],
  ["Tata Tea Gold 250g", "தாதா தேநீர்"],
  ["Dove Beauty Bar", "ಡೋವ್ ಸುಂದರತೆ ಪಟ್ಟಿಕೆName"],
  ["Dove Beauty Bar", "డొవ్ బ్యూటీ బార్Comment"],
  ["Sunfeast Yippee 12-pack", "12- ప్యాక్"],
  ["Fortune Sunflower Oil 1L", "சூரியகாந்தி எண்ணெய்"],
  ["Daawat Traditional Basmati 1kg", "பாரம்பரிய பஸ்மாட்டி"],
  ["Daawat Traditional Basmati 1kg", "ദാവത്ത് പതിവ് ബസ്മതി 1 കിലോ"],
  ["Tata Sampann Toor Dal 1kg", "టాటా షాంపాన్ రాయల్ డాల్ 1 కిలోగ్రాము"],
  ["Tata Sampann Toor Dal 1kg", "தாத்தா சாம்பான் தோர் தல்"],
  ["Amul Taaza milk 1L", "1.అమల్ తజా పాలు"],
];

const GOOD: Array<[string, string]> = [
  ["Maggi 12-pack", "மாக்கி 12-பக்க"],
  ["Maggi 12-pack", "മാഗ്ഗി 12-പാക്ക്"],
  ["Amul Taaza milk 1L", "அமுல் தசா பால் 1 லிட்டர்"],
  ["Amul Taaza milk 1L", "അമുല്‍ തസാ പാല്‍ 1 ലിറ്റര്‍"],
  ["Engine Mustard Oil 1L", "எஞ்சின் முஸ்தர்ட் எண்ணெய் 1 லிட்டர்"],
  ["Engine Mustard Oil 1L", "ఇంజన్ ముస్టర్డ్ ఆయిల్ 1 లీటర్"],
  ["Sunfeast Yippee 12-pack", "ಸನ್ಫೆಸ್ಟ್ ಯಿಪ್ಪೀ 12- ಪ್ಯಾಕ್"],
  ["Sunfeast Yippee 12-pack", "சன்ஃபீஸ்ட் யிப்பி 12-பக்க"],
  ["Sunfeast Yippee 12-pack", "സണ്‍ഫീസ്റ്റ് യിപ്പി 12-പാക്ക്"],
  ["Fortune Sunflower Oil 1L", "ఫోర్చ్యూన్ సన్ఫ్లవర్ ఆయిల్ 1L"],
  ["Fortune Sunflower Oil 1L", "ഫോര്‍ച്യൂണ്‍ സണ്‍ഫ്ലവര്‍ ഓയില്‍ 1 ലിറ്റര്‍"],
  ["India Gate Classic Rice 1kg", "இந்தியா கேட் கிளாசிக் அரிசி 1 கிலோ"],
  ["India Gate Classic Rice 1kg", "ఇండియా గేట్స్ క్లాసిక్ రైస్ 1 కిలో"],
  ["India Gate Classic Rice 1kg", "ഇന്ത്യ ഗേറ്റ് ക്ളാസിക് അരി 1 കിലോ"],
  ["Daawat Traditional Basmati 1kg", "డావాట్ ట్రాడిషనల్ బాస్మతి 1 కిలోగ్రాము"],
  ["Lux soap", "லக்ஸ் சோப்பு"],
  ["Lux soap", "లక్స్ సోప్"],
  ["Lux soap", "ലക്സ് സോപ്പ്"],
  ["Dove Beauty Bar", "டோவ் பியூட்டி பார்"],
  ["Dove Beauty Bar", "ഡോവ് ബ്യൂട്ടി ബാര്‍"],
  ["Tata Tea Gold 250g", "టాటా టీ గోల్డ్ 250గ్రా"],
  ["Tata Tea Gold 250g", "ടാറ്റ ചായ ഗോള്‍ഡ്"],
];

// Borderline in the brief: a translated adjective ("traditional"). Rejecting it is the safer side.
const BORDERLINE_REJECTED: Array<[string, string]> = [
  ["Daawat Traditional Basmati 1kg", "ದವಾತ್ ಸಾಂಪ್ರದಾಯಿಕ ಬಾಸ್ಮತಿ 1 ಕೆಜಿ"],
];
// Known misses of the gate (false rejects, the safe side): odd spellings of the brand's consonants.
const KNOWN_MISSES: Array<[string, string]> = [
  ["Maggi 12-pack", "మాగ్జి 12-ప్యాక్"],
  ["Engine Mustard Oil 1L", "എഞ്ചിന്‍ മസ്താഡ് ഓയില്‍ 1 ലിറ്റര്‍"],
];
const BORDERLINE_OK: Array<[string, string]> = [["Madhur Sugar 1kg", "மதுர் சர்க்கரை 1 கிலோ"]];

describe("script variant gate", () => {
  it.each(BAD)("rejects %s -> %s", (name, variant) => {
    expect(gateVariant(variant, name).ok).toBe(false);
  });

  it.each(GOOD)("accepts %s -> %s", (name, variant) => {
    const res = gateVariant(variant, name);
    expect({ ok: res.ok, sim: res.similarity, reason: res.reason }).toMatchObject({ ok: true });
    expect(/\d/.test(res.text)).toBe(false);
  });

  it.each(KNOWN_MISSES)("known false reject %s -> %s", (name, variant) => {
    expect(gateVariant(variant, name).ok).toBe(false);
  });

  it.each(BORDERLINE_OK)("accepts borderline %s -> %s", (name, variant) => {
    expect(gateVariant(variant, name).ok).toBe(true);
  });

  it.each(BORDERLINE_REJECTED)("rejects borderline %s -> %s", (name, variant) => {
    expect(gateVariant(variant, name).ok).toBe(false);
  });

  it("strips sizes from input and output", () => {
    expect(stripSizes("Tata Tea Gold 250g")).toBe("Tata Tea Gold");
    expect(stripSizes("Maggi 12-pack")).toBe("Maggi");
    expect(stripSizes("Aashirvaad Atta 5 kg")).toBe("Aashirvaad Atta");
    expect(stripOutputSizes("అమల్ పాలు 1 లీటర్")).toBe("అమల్ పాలు");
    expect(stripOutputSizes("மாக்கி 12-பக்க")).toBe("மாக்கி");
  });

  it("rejects empty, Latin-only and wrong shapes", () => {
    expect(gateVariant("", "Lux soap").ok).toBe(false);
    expect(gateVariant("Lux soap", "Lux soap").ok).toBe(false);
    expect(gateVariant("లక్స్ సోప్ లక్స్ సోప్ లక్స్ సోప్", "Lux soap").ok).toBe(false);
  });
});
