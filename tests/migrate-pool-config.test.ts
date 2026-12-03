import { describe, expect, it } from "vitest";
import { CONNECT_TIMEOUT_MS, poolConfig } from "../scripts/migrate.mjs";

describe("migrate poolConfig", () => {
  it("sets a connection timeout so boot cannot hang forever", () => {
    const config = poolConfig(
      "postgres://user:pass@baatkhata-db:5432/baatkhata",
    );
    expect(config.connectionTimeoutMillis).toBe(CONNECT_TIMEOUT_MS);
    expect(CONNECT_TIMEOUT_MS).toBeGreaterThan(0);
    expect(config.ssl).toBeUndefined();
  });

  it("strips sslmode=require and keeps rejectUnauthorized false", () => {
    const config = poolConfig(
      "postgres://user:pass@host/db?sslmode=require",
    );
    expect(config.connectionString).not.toContain("sslmode=");
    expect(config.ssl).toEqual({ rejectUnauthorized: false });
    expect(config.connectionTimeoutMillis).toBe(CONNECT_TIMEOUT_MS);
  });
});
