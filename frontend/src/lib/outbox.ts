// The sends that are waiting out their undo window. A send waits here rather than in the compose window, so closing the
// window does not cancel it. Undo takes it back as a draft, which the compose window opens again.

export type Draft = {
  accountId: number;
  aliasId: number;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  // The plain-text version, and the HTML version when the message has formatting.
  body: string;
  bodyHtml?: string;
  // The saved draft this send came from, which is removed once the message has gone out.
  draftId?: number;
};

export type Waiting = { id: number; draft: Draft; due: number };

type Entry = Waiting & { timer: number; deliver: (draft: Draft) => Promise<void> };

let nextId = 1;
let entries: Entry[] = [];
const delivering = new Set<Entry>();

export function isDraftSending(id: number): boolean {
  return [...entries, ...delivering].some((entry) => entry.draft.draftId === id);
}

const listeners = new Set<() => void>();

function publish(next: Entry[]): void {
  entries = next;
  listeners.forEach((listener) => listener());
}

// Calls the listener when the waiting sends change. The React hook for this store subscribes through it.
export function subscribeOutbox(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// The waiting sends. The list changes only when a send is queued, sent or taken back.
export function waitingSends(): readonly Waiting[] {
  return entries;
}

async function send(id: number): Promise<void> {
  const entry = entries.find((item) => item.id === id);
  if (!entry) return;
  window.clearTimeout(entry.timer);
  delivering.add(entry);
  publish(entries.filter((item) => item.id !== id));
  try {
    await entry.deliver(entry.draft);
  } finally {
    delivering.delete(entry);
    publish([...entries]);
  }
}

// Queues a send. It goes out after the seconds have passed, unless it is taken back first.
export function queueSend(draft: Draft, seconds: number, deliver: (draft: Draft) => Promise<void>): number {
  const id = nextId;
  nextId += 1;
  const timer = window.setTimeout(() => void send(id), seconds * 1000);
  publish([...entries, { id, draft, due: Date.now() + seconds * 1000, timer, deliver }]);
  return id;
}

// Takes a queued send back. Its draft is returned, so the message can be edited again.
export function undoSend(id: number): Draft | null {
  const entry = entries.find((item) => item.id === id);
  if (!entry) return null;
  window.clearTimeout(entry.timer);
  publish(entries.filter((item) => item.id !== id));
  return entry.draft;
}

// Sends everything still queued now. The app calls this when it is closing, so that no mail is lost.
export function flushQueuedSends(): void {
  for (const entry of entries) void send(entry.id);
}
