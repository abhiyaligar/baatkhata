import { describe, expect, it } from "vitest";
import { EXTRACTION_SCHEMA } from "../lib/agent/extract";

describe("EXTRACTION_SCHEMA", () => {
  it("expresses null with anyOf instead of a type array", () => {
    const violations: string[] = [];
    walk(EXTRACTION_SCHEMA, "$", violations);
    expect(violations).toEqual([]);
  });
});

function walk(node: unknown, path: string, violations: string[]): void {
  if (Array.isArray(node)) {
    node.forEach((item, index) => walk(item, `${path}[${index}]`, violations));
    return;
  }
  if (!node || typeof node !== "object") return;
  for (const [key, value] of Object.entries(node)) {
    if (key === "type" && Array.isArray(value)) {
      violations.push(`${path}.type`);
    }
    walk(value, `${path}.${key}`, violations);
  }
}
