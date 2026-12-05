/**
 * Generic product words in every script the shop hears, mapped to the English word the catalogue answers to.
 * Orders get this from the extraction model's normalised phrase; read-only questions run on rules alone, so
 * "பால் இருக்கா?" or "tel hai kya?" use this table instead. Only whole words are replaced.
 */
const GENERIC_WORDS: Record<string, string[]> = {
  milk: [
    "milk", "doodh", "dudh", "dood", "haal", "haalu", "paal", "paalu", "palu", "paalum",
    "दूध", "ಹಾಲು", "பால்", "పాలు", "പാൽ", "പാല്",
  ],
  oil: ["oil", "tel", "tail", "ennai", "enne", "ennei", "nune", "तेल", "ಎಣ್ಣೆ", "எண்ணெய்", "నూనె", "എണ്ണ"],
  rice: ["rice", "chawal", "chaawal", "akki", "arisi", "biyyam", "ari", "चावल", "ಅಕ್ಕಿ", "அரிசி", "బియ్యం", "അരി"],
  soap: ["soap", "sabun", "saban", "sabbu", "साबुन", "ಸಾಬೂನು", "சோப்பு", "సబ్బు", "സോപ്പ്"],
  dal: ["dal", "daal", "bele", "paruppu", "pappu", "parippu", "दाल", "ಬೇಳೆ", "பருப்பு", "పప్పు", "പരിപ്പ്"],
  tea: ["tea", "chai", "chay", "चाय", "ಚಹಾ", "டீ", "టీ", "ചായ"],
  sugar: ["sugar", "chini", "cheeni", "sakkare", "sakkarai", "panchadara", "चीनी", "ಸಕ್ಕರೆ", "சர்க்கரை", "చక్కెర", "പഞ്ചസാര"],
  atta: ["atta", "aata", "aatta", "आटा", "ಆಟಾ", "ಹಿಟ್ಟು", "மாவு", "పిండి", "മാവ്"],
  salt: ["salt", "namak", "uppu", "upputhu", "नमक", "ಉಪ್ಪು", "உப்பு", "ఉప్పు", "ഉപ്പ്"],
  ghee: ["ghee", "ghi", "tuppa", "thuppa", "neyyi", "nei", "neyy", "घी", "ತುಪ್ಪ", "நெய்", "నెయ్యి", "നെയ്യ്"],
  butter: ["butter", "makhan", "makkhan", "benne", "venna", "मक्खन", "ಬೆಣ್ಣೆ", "வெண்ணெய்", "వెన్న", "വെണ്ണ"],
  curd: ["curd", "dahi", "mosaru", "thayir", "perugu", "दही", "ಮೊಸರು", "தயிர்", "పెరుగు", "തൈര്"],
  eggs: ["egg", "eggs", "anda", "ande", "motte", "mutta", "muttai", "guddu", "अंडा", "अंडे", "ಮೊಟ್ಟೆ", "முட்டை", "గుడ్డు", "മുട്ട"],
  bread: ["bread", "ब्रेड", "ಬ್ರೆಡ್", "பிரட்", "బ్రెడ్", "ബ്രെഡ്"],
  coffee: ["coffee", "kaapi", "kapi", "kofi", "कॉफी", "ಕಾಫಿ", "காபி", "కాఫీ", "കാപ്പി"],
  biscuit: ["biscuit", "biscuits", "biskut", "biskit", "बिस्किट", "ಬಿಸ್ಕೆಟ್", "பிஸ்கட்", "బిస్కెట్", "ബിസ്കറ്റ്"],
  chips: ["chips", "chip", "wafers", "चिप्स", "ಚಿಪ್ಸ್", "சிப்ஸ்", "చిప్స్", "ചിപ്സ്"],
  colddrink: ["colddrink", "softdrink"],
  water: ["water", "paani", "pani", "neeru", "thanni", "neellu", "पानी", "ನೀರು", "தண்ணீர்", "నీళ్ళు", "വെള്ളം"],
  shampoo: ["shampoo", "shampu", "शैम्पू", "ಶಾಂಪೂ", "ஷாம்பு", "షాంపూ", "ഷാംപൂ"],
  detergent: ["detergent", "डिटर्जेंट", "ಡಿಟರ್ಜೆಂಟ್"],
  toothpaste: ["toothpaste", "manjan", "टूथपेस्ट", "ಟೂತ್ಪೇಸ್ಟ್", "பற்பசை"],
};

const LOOKUP = new Map<string, string>();
for (const [english, words] of Object.entries(GENERIC_WORDS)) {
  for (const word of words) LOOKUP.set(word.normalize("NFC"), english);
}

/** The English category a single word stands for ("namak" -> "salt", "ಆಟಾ" -> "atta"), or null. */
export function genericCategory(word: string): string | null {
  return LOOKUP.get(word.toLowerCase().normalize("NFC")) ?? null;
}

/** "sunflower tel" -> "sunflower oil", "பால்" -> "milk". Anything else is returned unchanged. */
export function canonicalGenericPhrase(phrase: string): string {
  return phrase
    .split(/\s+/)
    .map((word) => LOOKUP.get(word.toLowerCase().normalize("NFC")) ?? word)
    .join(" ");
}
