import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseChats, upsertChat } from "../lib/owner-ai-chats";

const panels = readFileSync("app/owner/panels.tsx", "utf8");
const page = readFileSync("app/owner/page.tsx", "utf8");

describe("instant answer marker and chips (UI contract)", () => {
  it("renders the marker only for instant assistant turns", () => {
    expect(panels).toContain('turn.role === "assistant" && turn.instant === true');
    expect(panels).toContain("Instant answer");
  });

  it("renders server suggestions as chips that send their text as a normal message", () => {
    expect(panels).toContain("turn.suggestions.map");
    expect(panels).toContain("onSend(chip.text, null)");
    expect(panels).toContain("od-assistant-suggest-chip");
  });

  it("reads instant and suggestions from the assistant response", () => {
    expect(page).toContain("root?.instant === true");
    expect(page).toContain("mapSuggestions(root?.suggestions)");
  });

  it("shows the AI routing card in the Health tab with the in-memory note", () => {
    expect(page).toContain("<AiRoutingCard />");
    expect(panels).toContain("/api/owner/ai-routing-stats");
    expect(panels).toContain("reset when the server restarts");
  });
});

describe("stored chats with instant fields", () => {
  it("round-trips instant and suggestions, and old turns without them still load", () => {
    const chip = { label: "Last 7 days", text: "sales last 7 days" };
    const saved = upsertChat(
      [],
      "c1",
      [
        { id: "u1", role: "user", content: "sales" },
        { id: "a1", role: "assistant", content: "Today ...", instant: true, suggestions: [chip] },
      ],
      1,
    );
    const back = parseChats(JSON.stringify(saved));
    expect(back[0]!.turns[1]).toMatchObject({ instant: true, suggestions: [chip] });

    const old = JSON.stringify([{ id: "c0", title: "old", updatedAt: 1, turns: [{ id: "a", role: "assistant", content: "hi", tools: [] }] }]);
    const parsed = parseChats(old);
    expect(parsed).toHaveLength(1);
    expect(parsed[0]!.turns[0]!.instant).toBeUndefined();
  });
});
