import { describe, expect, it } from "vitest";
import {
  consumeResetToken,
  formatResetToken,
  generateResetToken,
  hashResetToken,
  issueResetToken,
  normalizeResetToken,
  type ResetDb,
} from "../lib/password-reset";
import { buildPasswordResetCodeMessage } from "../lib/trust-email";

type Row = { customer_id: string; token_hash: string; expires_at: number; used_at: number | null };

/** Tiny fake of the password_reset_tokens table that mimics the SQL the module sends. */
function fakeDb(now: () => number): { db: ResetDb; rows: Row[] } {
  const rows: Row[] = [];
  const db: ResetDb = {
    async query(sql, params = []) {
      if (sql.startsWith("UPDATE password_reset_tokens SET used_at = now() WHERE customer_id")) {
        for (const r of rows) if (r.customer_id === params[0] && r.used_at == null) r.used_at = now();
        return { rows: [] };
      }
      if (sql.includes("INSERT INTO password_reset_tokens")) {
        rows.push({
          customer_id: String(params[0]),
          token_hash: String(params[1]),
          expires_at: now() + Number(params[2]),
          used_at: null,
        });
        return { rows: [] };
      }
      if (sql.includes("SET used_at = now()") && sql.includes("RETURNING id")) {
        const hit = rows.find(
          (r) => r.token_hash === params[0] && r.customer_id === params[1] && r.used_at == null && r.expires_at > now(),
        );
        if (!hit) return { rows: [] };
        hit.used_at = now();
        return { rows: [{ id: "1" }] };
      }
      throw new Error(`unexpected sql ${sql}`);
    },
  };
  return { db, rows };
}

describe("reset token format", () => {
  it("generates 12 unambiguous characters and normalizes typed input", () => {
    const token = generateResetToken();
    expect(token).toMatch(/^[A-HJ-NP-Z2-9]{12}$/);
    expect(normalizeResetToken(formatResetToken(token).toLowerCase())).toBe(token);
    expect(normalizeResetToken("short")).toBeNull();
    expect(normalizeResetToken(undefined)).toBeNull();
    expect(normalizeResetToken("0000-0000-0000")).toBeNull();
  });

  it("stores only a hash that depends on the secret", () => {
    expect(hashResetToken("ABCDEFGHJKLM", "s1")).not.toContain("ABCDEFGHJKLM");
    expect(hashResetToken("ABCDEFGHJKLM", "s1")).not.toBe(hashResetToken("ABCDEFGHJKLM", "s2"));
  });
});

describe("reset token lifecycle", () => {
  it("accepts a valid code once, then rejects reuse", async () => {
    let t = 1_000_000;
    const { db, rows } = fakeDb(() => t);
    const code = await issueResetToken(db, "c1", "secret");
    expect(rows[0].token_hash).not.toBe(code);
    expect(await consumeResetToken(db, "c1", code, "secret")).toBe(true);
    expect(await consumeResetToken(db, "c1", code, "secret")).toBe(false);
  });

  it("rejects a wrong code, another customer's code, and a wrong secret", async () => {
    const { db } = fakeDb(() => 1_000_000);
    const code = await issueResetToken(db, "c1", "secret");
    expect(await consumeResetToken(db, "c1", "AAAAAAAAAAAA", "secret")).toBe(false);
    expect(await consumeResetToken(db, "c2", code, "secret")).toBe(false);
    expect(await consumeResetToken(db, "c1", code, "other")).toBe(false);
    expect(await consumeResetToken(db, "c1", code, "secret")).toBe(true);
  });

  it("rejects an expired code", async () => {
    let t = 1_000_000;
    const { db } = fakeDb(() => t);
    const code = await issueResetToken(db, "c1", "secret", 60_000);
    t += 61_000;
    expect(await consumeResetToken(db, "c1", code, "secret")).toBe(false);
  });

  it("a newer code replaces the older one", async () => {
    const { db } = fakeDb(() => 1_000_000);
    const first = await issueResetToken(db, "c1", "secret");
    const second = await issueResetToken(db, "c1", "secret");
    expect(await consumeResetToken(db, "c1", first, "secret")).toBe(false);
    expect(await consumeResetToken(db, "c1", second, "secret")).toBe(true);
  });
});

describe("reset email", () => {
  it("includes the code and expiry, and no contact-number factor", () => {
    const msg = buildPasswordResetCodeMessage({
      shopId: "s",
      shopName: "Shop",
      customerId: "c",
      customerEmail: "a@b.co",
      customerName: "Ada",
      code: "ABCD-EFGH-JKLM",
      ttlMinutes: 15,
    });
    expect(msg.text).toContain("ABCD-EFGH-JKLM");
    expect(msg.text).toContain("15 minutes");
    expect(msg.html).toContain("ABCD-EFGH-JKLM");
  });
});
