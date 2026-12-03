import { describe, expect, it } from "vitest";
import { fallbackBody, languageMatches, type ReplyFacts } from "../lib/agent/reply";
import { detectLanguage, nativeTag, readingDirection, toAsciiDigits, type LanguageId } from "../lib/languages";

const SAMPLES: Array<[string, LanguageId]> = [
  ["2 लाल कोलगेट और 1 आटा 5 किलो", "hi"],
  ["2 colgate lal, 1 atta 5kg", "hinglish"],
  ["2 ಕಾಲ್ಗೇಟ್ ರೆಡ್ ಬೇಕು", "kn"],
  ["2 colgate red beku", "kanglish"],
  ["2 కోల్గేట్ రెడ్ కావాలి", "te"],
  ["2 colgate red kavali", "telgish"],
  ["2 കോൾഗേറ്റ് റെഡ് വേണം", "ml"],
  ["2 colgate red venam", "malayalish"],
  ["2 கால்கேட் ரெட் வேணும்", "ta"],
  ["2 colgate red venum", "tanglish"],
  ["oru colgate red venumna pinne atta 5kg", "tanglish"],
  ["oru lux soap venumna appuram sunflower oil", "tanglish"],
  ["2 कोलगेट रेड पाहिजे", "mr"],
  ["2 colgate red pahije", "marathish"],
  ["2 কোলগেট রেড লাগবে", "bn"],
  ["2 colgate red lagbe", "banglish"],
  ["2 કોલગેટ રેડ જોઈએ", "gu"],
  ["2 colgate red joie", "gujlish"],
  ["2 ਕੋਲਗੇਟ ਰੈਡ ਚਾਹੀਦਾ", "pa"],
  ["2 colgate red chahida", "punglish"],
  ["2 କୋଲଗେଟ ରେଡ ଦରକାର", "or"],
  ["2 colgate red darkar", "odlish"],
  ["মোৰ কলগেট ৰেড লাগিব", "as"],
  ["2 کولگیٹ ریڈ چاہیے", "ur"],
  ["2 colgate red zaroorat hai", "urdish"],
  ["2 कोल्गेट रेड चाहिन्छ", "ne"],
  ["2 colgate red chahinchha", "nepalish"],
  ["eutaa colgate red chahinchha ani atta", "nepalish"],
  ["2 कोलगेट रेड जाय", "kok"],
  ["mhaka 2 colgate red zai", "kokanish"],
  ["2 कोलगेट रेड अछि", "mai"],
  ["2 कोलगेट रेड दस्सो", "doi"],
  ["کولگیٹ ۄچھُ", "ks"],
  ["کولگیٽ ڄاڻايو", "sd"],
  ["द्वे कोलगेट रक्तम् इतिः फलम्ः", "sa"],
  ["ᱥᱟᱱᱛᱟᱞᱤ ᱠᱚᱞᱜᱮᱴ", "sat"],
  ["ꯃꯩꯇꯩꯂꯣꯟ ꯀꯣꯜꯒꯦꯠ", "mni"],
  ["2 कोलगेट जाबाय", "brx"],
];

describe("Indian language detection", () => {
  it.each(SAMPLES)("reads %s as %s", (text, language) => {
    expect(detectLanguage(text)).toBe(language);
  });

  it("does not treat कोलगेट as the Hindi word को", () => {
    expect(detectLanguage("द्वे कोलगेट रक्तम् इतिः फलम्ः")).toBe("sa");
    expect(detectLanguage("रक्तम् इतिः फलम्ः को देना है")).toBe("hi");
  });

  it("folds Indian digits to ASCII", () => {
    expect(toAsciiDigits("೨ ২ ੨ ૨ ୨ ௨ ౨ ൨ ٢ ۲ ᱒")).toBe("2 2 2 2 2 2 2 2 2 2 2");
  });

  it("keeps a factual reply in the customer's language", () => {
    const facts: ReplyFacts = {
      language: "kn",
      purpose: "payment_choice",
      totalPaise: 5500,
      lines: [
        {
          rawPhrase: "ಕಾಲ್ಗೇಟ್",
          sku: "COLGATE-RED",
          name: "Colgate Red 200g",
          qty: 1,
          fulfilledQty: 1,
          pricePaise: 5500,
          lineTotalPaise: 5500,
          decision: "accept",
        },
      ],
    };
    const body = fallbackBody(facts);
    expect(languageMatches(body, "kn")).toBe(true);
    expect(body).toContain("₹55.00");
    expect(body).toContain(nativeTag("kn"));
  });

  it("sets right-to-left only for a mostly Arabic reply", () => {
    expect(readingDirection("ایک کولگیٹ ریڈ (5500 روپے)۔ کل 5500 روپے۔ آپ کاؤنٹر یا UPI سے ادائیگی کریں؟")).toBe("rtl");
    expect(readingDirection("Total ₹55.00. Counter pe doge ya UPI? کاؤنٹر پر دیں گے یا UPI؟")).toBeUndefined();
  });
});
