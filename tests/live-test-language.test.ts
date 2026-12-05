/**
 * Transcript tests for live-test issues 4 (reply language at the start of a chat), 5 (Latin-script Tamil,
 * Telugu and Malayalam lines) and 10 (language mixing in templates). Drives lib/orders.ts handleInbound on
 * PGlite with the SIE mocked. See tests/helpers/transcript.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { resetOrders, sql, startChat } from "./helpers/transcript";
import { detectMessageLanguage } from "../lib/reply-language";
import { normalizeSpokenList } from "../lib/agent/extract";
import { parseListByRules } from "../lib/agent/rule-parse";
import { templatesFor, type TemplateLanguage } from "../lib/reply-templates";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock(await orig()));

async function orders() {
  return (await import("../lib/orders")) as unknown as { handleInbound: Parameters<typeof startChat>[0] };
}

beforeEach(resetOrders);

const HINGLISH_REPLY = /Theek hai/;
const KANGLISH_REPLY = /Sari —|Innu enadru/;

describe("issue 4: a new chat starts from the saved default language", () => {
  it.each(["3 lux soap", "2 parle g de do", "do parle g dedo", "2 lux soap chahiye bhaiya"])(
    "%s answers in the saved Hinglish default",
    async (text) => {
      const { handleInbound } = await orders();
      const chat = await startChat(handleInbound, { language: "hinglish" });
      const turn = await chat.say(text);
      expect(turn.reply).toMatch(HINGLISH_REPLY);
      expect(turn.reply).not.toMatch(KANGLISH_REPLY);
    },
  );

  it("a Kanglish list in an earlier chat does not change the next chat or the saved default", async () => {
    const { handleInbound } = await orders();
    // A signed-in customer without an email (legacy row): the old SQL wrote the turn language to customers.language.
    const chat = await startChat(handleInbound, { language: "hinglish", email: false });
    const kn = await chat.say("eradu maggi mattu ondu haalu beku");
    expect(kn.reply).toMatch(KANGLISH_REPLY);
    expect((await sql(`SELECT language FROM customers WHERE id = $1`, [chat.scope!.customerId]))[0]!.language).toBe("hinglish");
    const next = await chat.say("3 lux soap", { fresh: true });
    expect(next.reply).toMatch(HINGLISH_REPLY);
    const bare = await chat.say("2 parle g de do", { fresh: true });
    expect(bare.reply).toMatch(HINGLISH_REPLY);
  });

  it("a Hinglish default is never rewritten by a Tamil or Kannada turn", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound, { language: "hinglish" });
    await chat.say("ಎರಡು ಮ್ಯಾಗಿ");
    await chat.say("rendu maggi oru paal venum", { fresh: true });
    expect((await sql(`SELECT language FROM customers WHERE id = $1`, [chat.scope!.customerId]))[0]!.language).toBe("hinglish");
  });

  it("a customer with a saved language but no saved name still gets that language", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound, { language: "kanglish", name: "" });
    const turn = await chat.say("3 lux soap");
    expect(turn.status).toBe("needs_name");
    expect(turn.reply).toMatch(/Namaskara/);
  });

  it("a confidently different first message still wins over the saved default", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound, { language: "hinglish" });
    const turn = await chat.say("eradu maggi mattu ondu haalu beku");
    expect(turn.reply).toMatch(KANGLISH_REPLY);
  });

  it("Hinglish markers decide the language, English names and bare yes do not", () => {
    for (const text of ["2 parle g de do", "do parle g dedo", "lux soap do na", "2 soap chahiye", "ek maggi bhi", "2 maggi aur 1 lux", "teen soap kar do", "lux wala soap", "bhaiya 2 maggi"]) {
      expect(detectMessageLanguage(text), text).toEqual({ language: "hinglish", confident: true });
    }
    expect(detectMessageLanguage("3 lux soap").confident).toBe(false);
    expect(detectMessageLanguage("ok").confident).toBe(false);
  });
});

describe("issue 5: Latin-script Tamil, Telugu and Malayalam lines keep every item", () => {
  it.each([
    "rendu maggi oru paal venum",
    "rendu maggi oka paalu kavali",
    "randu maggi oru paal venam",
    "eradu maggi mattu ondu haalu beku",
    "2 maggi aur 1 milk",
    "2 maggi aur 1 dudh",
    "2 maggi aur 1 doodh",
  ])("%s gives 2 Maggi and 1 Amul milk", async (text) => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say(text);
    expect(turn.cart).toEqual(["2 x Maggi 12-pack (accept)", "1 x Amul Taaza milk 1L (accept)"]);
    expect(turn.status).toBe("confirming_done");
  });

  it("native-script milk words normalise to milk", () => {
    for (const word of ["பால்", "పాలు", "പാൽ", "ಹಾಲು", "दूध", "paal", "paalu", "haalu", "dudh", "doodh"]) {
      expect(normalizeSpokenList(`2 maggi ${word}`), word).toMatch(/milk/);
    }
  });

  it("a count after a product word starts a new line, but pack sizes and weights do not", () => {
    const lines = (text: string) => parseListByRules(normalizeSpokenList(text)).lines.map((line) => [line.phrase, line.qty]);
    expect(lines("rendu maggi oru paal venum")).toEqual([["maggi", 2], ["milk", 1]]);
    expect(lines("2 maggi 12 pack")).toEqual([["maggi 12 pack", 2]]);
    expect(lines("2 atta 5 kg")).toEqual([["atta 5 kg", 2]]);
  });

  it("bare milk keeps auto-picking Amul, and the 2 maggi aur 1 milk then bas flow bills", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const first = await chat.say("2 maggi aur 1 milk");
    expect(first.cart).toEqual(["2 x Maggi 12-pack (accept)", "1 x Amul Taaza milk 1L (accept)"]);
    const closed = await chat.say("bas");
    expect(closed.status).toBe("awaiting_payment_choice");
    expect(closed.cart).toEqual(["2 x Maggi 12-pack (accept)", "1 x Amul Taaza milk 1L (accept)"]);
  });

  it("an unknown word is asked about, never dropped silently", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound);
    const turn = await chat.say("rendu maggi oru zzqxv venum");
    expect(turn.status).toBe("needs_clarification");
    expect(turn.cart).toEqual(["2 x Maggi 12-pack (accept)", "1 x zzqxv (no_match)"]);
    expect(turn.reply).toContain("zzqxv");
  });
});

describe("issue 10: templates do not mix languages", () => {
  const LANGUAGES: TemplateLanguage[] = ["en", "hinglish", "hi", "kn", "kanglish", "ta", "tanglish", "te", "telgish", "ml", "malayalish"];
  // Whole English words that must not appear in a non-English template. Loanwords the shop uses in every
  // language (bill, counter, UPI, qty, stock, item, list, total, line, pack, order, hold, open, ready, pay,
  // pickup, payment, catalogue, message, draft, cancel, paid, mark, confirm) are not on this list.
  const ENGLISH = new Set([
    "the", "and", "or", "you", "your", "we", "what", "would", "like", "today", "please", "just", "how", "many", "more",
    "anything", "else", "shall", "make", "say", "reply", "choose", "select", "remove", "add", "change", "skip", "instead",
    "try", "when", "not", "was", "is", "are", "still", "can", "also", "tell", "send", "again", "if", "want", "need",
    "each", "asked", "okay", "noted", "got", "it", "out", "of", "found", "right", "now", "there", "this", "that", "for",
    "with", "have", "has", "will", "up", "pick", "nothing", "needs", "here", "bill's",
    // Read-only counter answers: "available", "price" and "rate" have native words in every table. "stock" and
    // "order" stay loanwords ("stock alli 6 ide", "Order ge serisala?").
    "available", "price", "prices", "rate",
  ]);
  const ALLOWED: Partial<Record<TemplateLanguage, string[]>> = {
    // "Item add/remove" is the shop's own wording in Hinglish ("add/remove karo").
    // "rate" is everyday Hindi-in-Latin for a price ("Maggi ka rate").
    hinglish: ["add", "remove", "rate"],
  };
  const samples = (t: ReturnType<typeof templatesFor>): string[] => [
    ...Object.entries(t)
      .filter(([, value]) => typeof value === "string")
      .map(([, value]) => value as string),
    t.askListHints(["Maggi", "Atta"]),
    t.askQty("PHRASE"),
    t.askRename("PHRASE"),
    t.askWhich("PHRASE", ["Maggi", "Lux soap"]),
    t.askConfirm("PHRASE", "Maggi"),
    t.softPrefix("LIST"),
    t.softHold("2", "NAME"),
    t.softPart("1", "NAME", "2"),
    t.lineHold("2", "NAME", ["ALT"]),
    t.linePart("2", "NAME", "1", "₹10.00", "₹10.00"),
    t.lineAccept("2", "NAME", "₹48.00", "₹96.00"),
    t.skippedLine("PHRASE"),
    t.botCancelDone(1),
    t.qStockIn("NAME", "6", "₹48.00"),
    t.qStockOut("NAME", ["ALT"]),
    t.qNotFound("PHRASE"),
    t.qPrice("NAME", "₹48.00", "kg"),
    t.qOptions("stock", ["ROW"]),
    t.qOptions("price", ["ROW"]),
    t.qOrderStatus("bill", "₹96.00"),
    t.qUdhaar("₹10.00"),
    t.qHours("9 to 9"),
    t.fulfilDelivery("ADDR"),
  ];
  const words = (text: string) => (text.toLowerCase().match(/[a-z']+/g) ?? []);

  it.each(LANGUAGES.filter((language) => language !== "en"))("%s has no English words", (language) => {
    const allowed = new Set(ALLOWED[language] ?? []);
    const leaks: string[] = [];
    for (const sample of samples(templatesFor(language))) {
      for (const word of words(sample)) {
        if (ENGLISH.has(word) && !allowed.has(word)) leaks.push(`${word}: ${sample}`);
      }
    }
    expect(leaks).toEqual([]);
  });

  it("the check catches English leakage (the old Hinglish copy fails it)", () => {
    const old = 'Counter pe doge ya UPI? Add/remove, qty change, OOS skip, ya "uske jagah …" substitute likh do.';
    expect(words(old).filter((word) => ENGLISH.has(word))).toEqual(["add", "remove", "change", "skip"]);
  });

  it("every language prices a bill line as qty name × unit price = line total", () => {
    for (const language of LANGUAGES) {
      expect(templatesFor(language).lineAccept("2", "Maggi 12-pack", "₹48.00", "₹96.00")).toBe("2 Maggi 12-pack × ₹48.00 = ₹96.00" + (language === "hi" ? "।" : "."));
    }
  });

  it("a Hinglish bill and hold reply stay in Hinglish end to end", async () => {
    const { handleInbound } = await orders();
    const chat = await startChat(handleInbound, { language: "hinglish" });
    await chat.say("2 maggi aur 1 amul milk");
    const bill = await chat.say("bas");
    expect(bill.reply).toContain("2 Maggi 12-pack × ₹48.00 = ₹96.00");
    expect(bill.reply).toContain("Total ₹156.00");
    for (const word of words(bill.reply)) expect(ENGLISH.has(word) && !["add", "remove"].includes(word), `${word} in: ${bill.reply}`).toBe(false);
    const held = await chat.say("counter");
    for (const word of words(held.reply)) expect(ENGLISH.has(word), `${word} in: ${held.reply}`).toBe(false);
  });
});
