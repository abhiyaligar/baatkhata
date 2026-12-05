import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { models, chatFallbacks, whisperChain } from "../lib/config/models";
import {
  keepWarmMinutes,
  keepWarmTargets,
  startWarmUp,
  warmTargets,
  warmUpEnabled,
} from "../lib/sie-warmup";

const okResult = [{ model: "m", ok: true, ms: 5 }];
const prodEnv = { SIE_API_KEY: "k", NODE_ENV: "production" } as unknown as NodeJS.ProcessEnv;

describe("warm-up targets", () => {
  it("covers chat primary, chat fallback, embed, rerank and guard by default", () => {
    expect(warmTargets()).toEqual({
      embed: models.embed,
      rerank: models.rerank,
      chat: [models.chat, ...chatFallbacks],
      guard: models.guard,
    });
  });
  it("adds whisper and OCR only when media is requested", () => {
    expect(warmTargets().whisper).toBeUndefined();
    expect(warmTargets().ocr).toBeUndefined();
    expect(warmTargets({ media: true }).ocr).toBe(models.ocr);
    expect(warmTargets({ media: true }).whisper).toEqual([...whisperChain]);
  });
  it("keep-warm is chat primary, embed and rerank", () => {
    expect(keepWarmTargets()).toEqual({ embed: models.embed, rerank: models.rerank, chat: models.chat });
  });
});

describe("boot warm-up gating", () => {
  it("is skipped without a key, with SIE_WARM_UP=0, and under tests", () => {
    expect(warmUpEnabled({ NODE_ENV: "production" } as unknown as NodeJS.ProcessEnv)).toBe(false);
    expect(warmUpEnabled({ ...prodEnv, SIE_WARM_UP: "0" })).toBe(false);
    expect(warmUpEnabled({ ...prodEnv, NODE_ENV: "test" })).toBe(false);
    expect(warmUpEnabled(prodEnv)).toBe(true);
  });
  it("parses SIE_KEEP_WARM_MINUTES, off by default", () => {
    expect(keepWarmMinutes({} as NodeJS.ProcessEnv)).toBe(0);
    expect(keepWarmMinutes({ SIE_KEEP_WARM_MINUTES: "0" } as unknown as NodeJS.ProcessEnv)).toBe(0);
    expect(keepWarmMinutes({ SIE_KEEP_WARM_MINUTES: "x" } as unknown as NodeJS.ProcessEnv)).toBe(0);
    expect(keepWarmMinutes({ SIE_KEEP_WARM_MINUTES: "10" } as unknown as NodeJS.ProcessEnv)).toBe(10);
  });
});

describe("startWarmUp", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("does not schedule anything without a key or with SIE_WARM_UP=0", async () => {
    const warm = vi.fn().mockResolvedValue(okResult);
    startWarmUp({ NODE_ENV: "production" } as unknown as NodeJS.ProcessEnv, { warm, log: vi.fn() }, 10);
    startWarmUp({ ...prodEnv, SIE_WARM_UP: "0" }, { warm, log: vi.fn() }, 10);
    await vi.advanceTimersByTimeAsync(1000);
    expect(warm).not.toHaveBeenCalled();
  });

  it("runs once after the delay and logs one line per model", async () => {
    const warm = vi.fn().mockResolvedValue([
      { model: "a", ok: true, ms: 12 },
      { model: "b", ok: false, ms: 7, error: "boom" },
    ]);
    const log = vi.fn();
    startWarmUp(prodEnv, { warm, log }, 100);
    expect(warm).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(warm).toHaveBeenCalledTimes(1);
    expect(log.mock.calls.map((c) => c[0])).toEqual(["sie warm-up: a ok 12ms", "sie warm-up: b fail 7ms"]);
    expect(log.mock.calls.join(" ")).not.toContain("boom");
  });

  it("does not throw when warm-up rejects", async () => {
    const warm = vi.fn().mockRejectedValue(new Error("down"));
    const log = vi.fn();
    startWarmUp(prodEnv, { warm, log }, 10);
    await vi.advanceTimersByTimeAsync(10);
    expect(log).toHaveBeenCalledWith("sie warm-up: error");
  });

  it("keep-warm reschedules, skips overlapping runs and unrefs timers", async () => {
    let release: () => void = () => {};
    const warm = vi
      .fn()
      .mockResolvedValueOnce(okResult)
      .mockImplementationOnce(() => new Promise((r) => (release = () => r(okResult))))
      .mockResolvedValue(okResult);
    const unref = vi.spyOn(globalThis, "setInterval");
    const stop = startWarmUp({ ...prodEnv, SIE_KEEP_WARM_MINUTES: "1" }, { warm, log: vi.fn() }, 10);
    expect(unref).toHaveBeenCalledWith(expect.any(Function), 60_000);
    await vi.advanceTimersByTimeAsync(10);
    expect(warm).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(warm).toHaveBeenCalledTimes(2);
    expect(warm.mock.calls[1][0]).toEqual(keepWarmTargets());
    await vi.advanceTimersByTimeAsync(60_000);
    expect(warm).toHaveBeenCalledTimes(2); // previous run still in flight
    release();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(warm).toHaveBeenCalledTimes(3);
    stop();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(warm).toHaveBeenCalledTimes(3);
  });

  it("unrefs both timers", () => {
    const refs: string[] = [];
    const fake = (name: string) => ({ unref: () => void refs.push(name) }) as unknown as NodeJS.Timeout;
    vi.spyOn(globalThis, "setTimeout").mockImplementation((() => fake("timeout")) as never);
    vi.spyOn(globalThis, "setInterval").mockImplementation((() => fake("interval")) as never);
    startWarmUp({ ...prodEnv, SIE_KEEP_WARM_MINUTES: "5" }, { warm: vi.fn(), log: vi.fn() }, 10);
    expect(refs).toEqual(["timeout", "interval"]);
    vi.restoreAllMocks();
  });
});
