import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isDraftSending, flushQueuedSends, queueSend, undoSend, waitingSends, type Draft } from "./outbox";

const draft: Draft = { accountId: 1, aliasId: 7, to: ["mom@x.com"], cc: [], bcc: [], subject: "Hi", body: "Hello" };

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  for (const item of waitingSends()) undoSend(item.id);
  vi.useRealTimers();
});

describe("outbox", () => {
  it("sends a queued message once its delay has passed", () => {
    const deliver = vi.fn(async (_draft: Draft) => undefined);
    queueSend(draft, 5, deliver);
    vi.advanceTimersByTime(4999);
    expect(deliver).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(deliver).toHaveBeenCalledWith(draft);
    expect(waitingSends()).toHaveLength(0);
  });

  it("takes a message back before its delay, and gives back the draft", () => {
    const deliver = vi.fn(async (_draft: Draft) => undefined);
    const id = queueSend(draft, 5, deliver);
    expect(waitingSends()).toHaveLength(1);
    expect(undoSend(id)).toEqual(draft);
    vi.advanceTimersByTime(10_000);
    expect(deliver).not.toHaveBeenCalled();
    expect(waitingSends()).toHaveLength(0);
  });

  it("sends everything still queued when it is flushed", () => {
    const deliver = vi.fn(async (_draft: Draft) => undefined);
    queueSend(draft, 30, deliver);
    queueSend({ ...draft, subject: "Second" }, 30, deliver);
    flushQueuedSends();
    expect(deliver).toHaveBeenCalledTimes(2);
    expect(waitingSends()).toHaveLength(0);
  });
});

it("protects a saved draft through delivery and releases it on undo or completion", async () => {
  const saved = { ...draft, draftId: 42 };
  const first = queueSend(saved, 5, async () => {});
  expect(isDraftSending(42)).toBe(true);
  expect(undoSend(first)).toEqual(saved);
  expect(isDraftSending(42)).toBe(false);
  let finish!: () => void;
  queueSend(saved, 5, () => new Promise<void>((resolve) => { finish = resolve; }));
  flushQueuedSends();
  expect(isDraftSending(42)).toBe(true);
  finish();
  await Promise.resolve();
  expect(isDraftSending(42)).toBe(false);
});
