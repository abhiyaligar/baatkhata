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
};

const LOOKUP = new Map<string, string>();
for (const [english, words] of Object.entries(GENERIC_WORDS)) {
  for (const word of words) LOOKUP.set(word.normalize("NFC"), english);
}

/** "sunflower tel" -> "sunflower oil", "பால்" -> "milk". Anything else is returned unchanged. */
export function canonicalGenericPhrase(phrase: string): string {
  return phrase
    .split(/\s+/)
    .map((word) => LOOKUP.get(word.toLowerCase().normalize("NFC")) ?? word)
    .join(" ");
}
