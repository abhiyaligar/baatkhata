import { beforeEach, describe, expect, it, vi } from "vitest";
import { SHOP_ID, resetOrders, sql, startChat } from "./helpers/transcript";

vi.mock("../lib/db", async () => (await import("./helpers/transcript")).dbMock());
vi.mock("../lib/sie", async (orig) => (await import("./helpers/transcript")).sieMock(await orig()));

type Inbound = Parameters<typeof startChat>[0];
async function inbound(): Promise<Inbound> {
  return ((await import("../lib/orders")) as unknown as { handleInbound: Inbound }).handleInbound;
}

async function customerRow(id: string) {
  return (await sql(`SELECT language, language_locked FROM customers WHERE id = $1`, [id]))[0]!;
}

beforeEach(async () => {
  await resetOrders();
});

describe("handleInbound /language", () => {
  it("answers in the chosen language, saves the lock and creates no order", async () => {
    const chat = await startChat(await inbound());
    const turn = await chat.say("/language kannada");
    expect(turn.raw.command).toBe("language");
    expect(turn.raw.language).toBe("kn");
    expect(turn.raw.language_locked).toBe(true);
    expect(turn.reply).toMatch(/ಕನ್ನಡ/);
    expect(turn.raw.order).toBeUndefined();
    expect(await customerRow(chat.scope!.customerId)).toMatchObject({ language: "kn", language_locked: true });
    expect(await sql(`SELECT id FROM orders`)).toHaveLength(0);
  });

  it("keeps the chosen language when later messages are written in English", async () => {
    const chat = await startChat(await inbound());
    await chat.say("/language kannada");
    const turn = await chat.say("2 maggi", { fresh: true });
    expect(turn.raw.language).toBe("kn");
  });

  it("/language auto clears the lock and keeps the saved language", async () => {
    const chat = await startChat(await inbound());
    await chat.say("/language tamil");
    const turn = await chat.say("/language auto");
    expect(turn.raw.language_locked).toBe(false);
    expect(await customerRow(chat.scope!.customerId)).toMatchObject({ language: "ta", language_locked: false });
  });

  it("an unknown name lists the languages and changes nothing", async () => {
    const chat = await startChat(await inbound(), { language: "hinglish" });
    const turn = await chat.say("/language klingon");
    expect(turn.reply).toMatch(/kannada/i);
    expect(await customerRow(chat.scope!.customerId)).toMatchObject({ language: "hinglish", language_locked: false });
  });

  it("a guest gets a reply but nothing is stored", async () => {
    const chat = await startChat(await inbound(), { signedIn: false });
    const turn = await chat.say("/language kannada");
    expect(turn.raw.command).toBe("language");
    expect(turn.raw.language).toBe("kn");
    expect(await sql(`SELECT id FROM customers WHERE shop_id = $1`, [SHOP_ID])).toHaveLength(0);
  });

  it("saving the owner language in Settings does not set the lock", async () => {
    const { updateShopOwnerLanguage } = (await import("../lib/orders")) as unknown as {
      updateShopOwnerLanguage: (shopId: string, language: string) => Promise<unknown>;
    };
    await sql(`UPDATE shops SET owner_language_locked = false WHERE id = $1`, [SHOP_ID]);
    await updateShopOwnerLanguage(SHOP_ID, "kn");
    const row = (await sql(`SELECT owner_language, owner_language_locked FROM shops WHERE id = $1`, [SHOP_ID]))[0]!;
    expect(row).toMatchObject({ owner_language: "kn", owner_language_locked: false });
  });
});
