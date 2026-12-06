/**
 * Counter progress phrases in the customer's reply language. The "SIE · <Model name>" prefix is never translated;
 * only the phrase after it is. Non-English phrases NEED NATIVE-SPEAKER REVIEW before they are treated as final.
 */
import type { LanguageId } from "./languages";
import { sieLabel } from "./model-display";
import { isTemplateLanguage, type TemplateLanguage } from "./reply-templates";

export type CounterStage = "reading" | "items" | "still_reading" | "matching" | "reply";

export const COUNTER_STAGES: readonly CounterStage[] = ["reading", "items", "still_reading", "matching", "reply"];

const PHRASES: Record<TemplateLanguage, Record<CounterStage, string>> = {
  en: {
    reading: "is reading the list…",
    items: "is pulling out the items…",
    still_reading: "is still reading the list…",
    matching: "is matching the shelf…",
    reply: "is checking the reply…",
  },
  // NEEDS NATIVE-SPEAKER REVIEW (every language below).
  hinglish: {
    reading: "list padh raha hai…",
    items: "items nikaal raha hai…",
    still_reading: "abhi bhi list padh raha hai…",
    matching: "shelf se match kar raha hai…",
    reply: "reply check kar raha hai…",
  },
  hi: {
    reading: "सूची पढ़ रहा है…",
    items: "आइटम निकाल रहा है…",
    still_reading: "अभी भी सूची पढ़ रहा है…",
    matching: "शेल्फ से मिला रहा है…",
    reply: "जवाब जाँच रहा है…",
  },
  kn: {
    reading: "ಪಟ್ಟಿ ಓದುತ್ತಿದೆ…",
    items: "ಐಟಂಗಳನ್ನು ಹೊರತೆಗೆಯುತ್ತಿದೆ…",
    still_reading: "ಇನ್ನೂ ಪಟ್ಟಿ ಓದುತ್ತಿದೆ…",
    matching: "ಶೆಲ್ಫ್‌ಗೆ ಹೊಂದಿಸುತ್ತಿದೆ…",
    reply: "ಉತ್ತರ ಪರಿಶೀಲಿಸುತ್ತಿದೆ…",
  },
  kanglish: {
    reading: "list odtha ide…",
    items: "items thegiyuttha ide…",
    still_reading: "innu list odtha ide…",
    matching: "shelf jothe match madtha ide…",
    reply: "reply check madtha ide…",
  },
  ta: {
    reading: "பட்டியலைப் படிக்கிறது…",
    items: "பொருட்களை எடுக்கிறது…",
    still_reading: "இன்னும் பட்டியலைப் படிக்கிறது…",
    matching: "அலமாரியுடன் பொருத்துகிறது…",
    reply: "பதிலைச் சரிபார்க்கிறது…",
  },
  tanglish: {
    reading: "list padikkudhu…",
    items: "items edukkudhu…",
    still_reading: "innum list padikkudhu…",
    matching: "shelf oda match pannudhu…",
    reply: "reply check pannudhu…",
  },
  te: {
    reading: "జాబితాను చదువుతోంది…",
    items: "వస్తువులను తీస్తోంది…",
    still_reading: "ఇంకా జాబితాను చదువుతోంది…",
    matching: "షెల్ఫ్‌తో సరిపోల్చుతోంది…",
    reply: "సమాధానాన్ని తనిఖీ చేస్తోంది…",
  },
  telgish: {
    reading: "list chaduvutondi…",
    items: "items teestondi…",
    still_reading: "inka list chaduvutondi…",
    matching: "shelf tho match chestondi…",
    reply: "reply check chestondi…",
  },
  ml: {
    reading: "ലിസ്റ്റ് വായിക്കുന്നു…",
    items: "ഇനങ്ങൾ എടുക്കുന്നു…",
    still_reading: "ഇപ്പോഴും ലിസ്റ്റ് വായിക്കുന്നു…",
    matching: "ഷെൽഫുമായി ഒത്തുനോക്കുന്നു…",
    reply: "മറുപടി പരിശോധിക്കുന്നു…",
  },
  malayalish: {
    reading: "list vaayikkunnu…",
    items: "items edukkunnu…",
    still_reading: "ippozhum list vaayikkunnu…",
    matching: "shelf-mayi match cheyyunnu…",
    reply: "reply check cheyyunnu…",
  },
};

export function isCounterStage(value: string | undefined): value is CounterStage {
  return Boolean(value) && (COUNTER_STAGES as readonly string[]).includes(value as string);
}

/** "SIE · <Model> <phrase in the customer's language>". Languages without their own copy get Hinglish, like replies. */
export function counterStatusLabel(stage: CounterStage, language: LanguageId, modelId: string): string {
  const table = isTemplateLanguage(language) ? PHRASES[language] : PHRASES.hinglish;
  return sieLabel(modelId, table[stage]);
}
