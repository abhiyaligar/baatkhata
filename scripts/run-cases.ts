/**
 * Replay the five demo cases against the live database + SIE.
 * This is the proof script from docs/demo-cases.md.
 *
 * Requires DATABASE_URL and SIE_API_KEY.
 * Run `npx tsx scripts/seed.ts` first so embeddings exist.
 *
 * Usage: npx tsx scripts/run-cases.ts
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createChatThread } from "../lib/chats";
import { getPool } from "../lib/db";
import {
  handleInbound,
  payOrder,
  runReorders,
  updateAutonomy,
  getOrder,
  type MediaFile,
} from "../lib/orders";

const SHOP_ID = "11111111-1111-4111-8111-111111111111";
const CUSTOMER = "Ramesh";
const FIXTURES = path.join(process.cwd(), "fixtures");

type CaseResult = {
  case: string;
  ok: boolean;
  detail: string;
};

type CaseScope = {
  customerId: string;
  chatThreadId: string;
};

let caseScope: CaseScope | null = null;

async function main(): Promise<void> {
  requireEnv("DATABASE_URL");
  requireEnv("SIE_API_KEY");
  caseScope = await ensureCaseScope();

  const results: CaseResult[] = [];
  results.push(await case1());
  results.push(await case2());
  results.push(await case3());
  results.push(await case4());
  results.push(await case5());

  const failed = results.filter((row) => !row.ok);
  console.log(JSON.stringify({ results, failed: failed.length }, null, 2));
  if (failed.length > 0) {
    process.exitCode = 1;
  }
}

async function ensureCaseScope(): Promise<CaseScope> {
  const existing = await getPool().query(
    `SELECT id FROM customers
     WHERE shop_id = $1 AND email = 'cases@baatkhata.local'
     LIMIT 1`,
    [SHOP_ID],
  );
  let customerId: string;
  if (existing.rows.length > 0) {
    customerId = String(existing.rows[0].id);
  } else {
    const inserted = await getPool().query(
      `INSERT INTO customers (shop_id, name, language, email, password_hash)
       VALUES ($1, $2, 'hinglish', 'cases@baatkhata.local', 'scrypt$cases$unused')
       RETURNING id`,
      [SHOP_ID, CUSTOMER],
    );
    customerId = String(inserted.rows[0].id);
  }
  const thread = await createChatThread(customerId, SHOP_ID, "Demo cases");
  return { customerId, chatThreadId: thread.id };
}

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is missing. Set it before running scripts/run-cases.ts.`);
  }
  return value;
}

async function case1(): Promise<CaseResult> {
  const name = "case-01";
  try {
    const text = (await readFile(path.join(FIXTURES, "case-01.txt"), "utf8")).trim();
    const started = await inboundText(`${CUSTOMER}\n${text}`);
    const orderId = String(started.order_id);
    const order = await ensureAwaitingPayment(orderId, started);
    const lines = asLines(order);
    assertDecision(lines, "colgate", "accept");
    assertDecision(lines, "atta", "accept");
    const paid = await payOrder(orderId, "counter");
    const status = String((paid.order as { status?: string } | undefined)?.status ?? "");
    if (status !== "held_for_counter") {
      throw new Error(`expected held_for_counter, got ${status}`);
    }
    return { case: name, ok: true, detail: `order ${orderId} held_for_counter` };
  } catch (err) {
    return fail(name, err);
  }
}

async function case2(): Promise<CaseResult> {
  const name = "case-02";
  try {
    const audio = await mediaFile("case-02.wav", "audio/wav");
    const started = await inboundMedia({ audio });
    let orderId = String(started.order_id);
    let order = await getOrder(orderId);
    if (!order) throw new Error("order missing after voice inbound");
    if (String(order.status) === "needs_name") {
      const continued = await inboundText(CUSTOMER, orderId);
      orderId = String(continued.order_id);
      order = await ensureAwaitingPayment(orderId, continued);
    } else {
      order = await ensureAwaitingPayment(orderId, started);
    }
    const lines = asLines(order);
    const maggi = lines.find((line) => /maggi/i.test(String(line.raw_phrase ?? "")));
    if (!maggi) throw new Error("Maggi line missing after voice match");
    if (String(maggi.decision) !== "accept") {
      throw new Error(`Maggi decision was ${maggi.decision}`);
    }
    if (String(maggi.sku) !== "MAGGI-12") {
      throw new Error(`Maggi matched ${maggi.sku}, expected MAGGI-12`);
    }
    const rawText = String(order.raw_text ?? "");
    if (!rawText.trim()) throw new Error("raw_text empty; expected Whisper transcript");
    return { case: name, ok: true, detail: `matched MAGGI-12; raw_text=${rawText.slice(0, 80)}` };
  } catch (err) {
    return fail(name, err);
  }
}

async function case3(): Promise<CaseResult> {
  const name = "case-03";
  try {
    const image = await mediaFile("case-03.jpg", "image/jpeg");
    const started = await inboundMedia({ image });
    let orderId = String(started.order_id);
    let order = await getOrder(orderId);
    if (!order) throw new Error("order missing after image inbound");
    if (String(order.status) === "needs_name") {
      const continued = await inboundText(CUSTOMER, orderId);
      orderId = String(continued.order_id);
      order = (await getOrder(orderId)) as NonNullable<Awaited<ReturnType<typeof getOrder>>>;
    }
    const lines = asLines(order);
    const oil = lines.find((line) => /^oil$/i.test(String(line.raw_phrase ?? "").trim()));
    if (!oil) throw new Error("oil line missing");
    if (String(oil.decision) !== "ask") {
      throw new Error(`oil decision was ${oil.decision}, expected ask`);
    }
    if (oil.sku) throw new Error(`oil ask line must not pick a SKU, got ${oil.sku}`);
    return { case: name, ok: true, detail: `order ${orderId} asked about oil` };
  } catch (err) {
    return fail(name, err);
  }
}

async function case4(): Promise<CaseResult> {
  const name = "case-04";
  try {
    const text = (await readFile(path.join(FIXTURES, "case-04.txt"), "utf8")).trim();
    const started = await inboundText(`${CUSTOMER}\n${text}`);
    const orderId = String(started.order_id);
    const order = await ensureAwaitingPayment(orderId, started);
    const lines = asLines(order);
    const dal = lines.find((line) => /dal|toor/i.test(String(line.raw_phrase ?? "")));
    const rice = lines.find((line) => /chawal|rice/i.test(String(line.raw_phrase ?? "")));
    if (!dal || !rice) throw new Error("dal or rice line missing");
    if (String(dal.decision) !== "part_fill") throw new Error(`dal was ${dal.decision}`);
    if (Number(dal.fulfilled_qty) !== 4) throw new Error(`dal fulfilled ${dal.fulfilled_qty}`);
    if (String(rice.decision) !== "hold") throw new Error(`rice was ${rice.decision}`);
    if (Number(rice.fulfilled_qty) !== 0) throw new Error(`rice fulfilled ${rice.fulfilled_qty}`);
    return { case: name, ok: true, detail: `order ${orderId} part_fill+hold` };
  } catch (err) {
    return fail(name, err);
  }
}

async function case5(): Promise<CaseResult> {
  const name = "case-05";
  try {
    await updateAutonomy({
      shopId: SHOP_ID,
      enabled: true,
      supplierId: null,
      maxPaise: 5000,
      minConfidence: 0.9,
    });
    const drafts = await runReorders(SHOP_ID);
    const brush = drafts.find((row) => String(row.sku) === "BRUSH");
    const biscuit = drafts.find((row) => String(row.sku) === "BISCUIT");
    const soap = drafts.find((row) => String(row.sku) === "SOAP-LUX");
    if (!brush) throw new Error("BRUSH draft missing");
    if (String(brush.status) !== "pending_owner") {
      throw new Error(`BRUSH status ${brush.status}`);
    }
    if (!String(brush.explanation ?? "").toLowerCase().includes("cover")) {
      throw new Error("BRUSH explanation missing days of cover");
    }
    if (!biscuit) throw new Error("BISCUIT draft missing");
    if (String(biscuit.status) !== "auto_created") {
      throw new Error(`BISCUIT status ${biscuit.status}, expected auto_created`);
    }
    if (!soap) throw new Error("SOAP-LUX draft missing");
    if (String(soap.status) !== "pending_owner") {
      throw new Error(`SOAP-LUX status ${soap.status}`);
    }
    if (!(Number(soap.confidence) < 0.7)) {
      throw new Error(`SOAP-LUX confidence ${soap.confidence} should be under 0.7`);
    }
    await updateAutonomy({
      shopId: SHOP_ID,
      enabled: false,
      supplierId: null,
      maxPaise: 20000,
      minConfidence: 0.9,
    });
    return {
      case: name,
      ok: true,
      detail: "BRUSH pending_owner, BISCUIT auto_created, SOAP-LUX blocked",
    };
  } catch (err) {
    try {
      await updateAutonomy({
        shopId: SHOP_ID,
        enabled: false,
        supplierId: null,
        maxPaise: 20000,
        minConfidence: 0.9,
      });
    } catch {
      // keep original failure
    }
    return fail(name, err);
  }
}

async function inboundText(text: string, orderId: string | null = null) {
  if (!caseScope) throw new Error("case chat scope was not initialized");
  return handleInbound({
    shopId: SHOP_ID,
    text,
    audio: null,
    image: null,
    orderId,
    customerId: caseScope.customerId,
    chatThreadId: caseScope.chatThreadId,
  });
}

async function inboundMedia(input: { audio?: MediaFile; image?: MediaFile }) {
  if (!caseScope) throw new Error("case chat scope was not initialized");
  return handleInbound({
    shopId: SHOP_ID,
    text: null,
    audio: input.audio ?? null,
    image: input.image ?? null,
    orderId: null,
    customerId: caseScope.customerId,
    chatThreadId: caseScope.chatThreadId,
  });
}

async function ensureAwaitingPayment(
  orderId: string,
  inbound: Record<string, unknown>,
): Promise<NonNullable<Awaited<ReturnType<typeof getOrder>>>> {
  let order = await getOrder(orderId);
  if (!order) throw new Error("order missing");
  if (String(order.status) === "needs_name") {
    const continued = await inboundText(CUSTOMER, orderId);
    order = await getOrder(String(continued.order_id));
  }
  if (!order) throw new Error("order missing after name");
  if (String(order.status) === "confirming_done") {
    const closed = await inboundText("no", orderId);
    order = await getOrder(String(closed.order_id ?? orderId));
  }
  if (!order) throw new Error("order missing after close-bill");
  if (String(order.status) !== "awaiting_payment_choice") {
    throw new Error(
      `expected awaiting_payment_choice, got ${order.status}: ${String(inbound.message ?? "")}`,
    );
  }
  return order;
}

function asLines(order: { lines?: unknown } | null): Array<Record<string, unknown>> {
  const lines = order?.lines;
  if (!Array.isArray(lines)) return [];
  return lines as Array<Record<string, unknown>>;
}

function assertDecision(
  lines: Array<Record<string, unknown>>,
  needle: string,
  decision: string,
): void {
  const line = lines.find((row) => String(row.raw_phrase ?? "").toLowerCase().includes(needle));
  if (!line) throw new Error(`line containing ${needle} missing`);
  if (String(line.decision) !== decision) {
    throw new Error(`${needle} decision was ${line.decision}, expected ${decision}`);
  }
}

async function mediaFile(name: string, mime: string): Promise<MediaFile> {
  const bytes = await readFile(path.join(FIXTURES, name));
  return { bytes, filename: name, mime };
}

function fail(name: string, err: unknown): CaseResult {
  return {
    case: name,
    ok: false,
    detail: err instanceof Error ? err.message : String(err),
  };
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
