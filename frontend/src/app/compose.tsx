import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from "react";

export type ComposePrefill = {
  // Set by the app each time a window opens, so that a second window starts fresh.
  id?: number;
  // A message taken back from its undo window. Its text already has its signature, so none is added again.
  restored?: boolean;
  // What the message is: a new one, a reply or a forward. It decides which signature settings apply.
  kind?: "new" | "reply" | "forward";
  to?: string[];
  cc?: string[];
  bcc?: string[];
  subject?: string;
  // The plain-text body, and the HTML body when the message has formatting. The HTML wins when both are given.
  body?: string;
  bodyHtml?: string;
  // The saved draft this window is editing, so saving updates it and sending removes it.
  draftId?: number;
  // The quoted original of a reply, or the forwarded message's headers and body. The text starts below the cursor.
  quote?: string;
  accountId?: number;
  aliasId?: number;
};

type ComposeContextValue = {
  compose: ComposePrefill | null;
  openCompose: (prefill?: ComposePrefill) => void;
  closeCompose: () => void;
  setActiveDraftId: (id: number) => void;
  isDraftOpen: (id: number) => boolean;
};

const ComposeContext = createContext<ComposeContextValue>({
  compose: null,
  openCompose: () => undefined,
  closeCompose: () => undefined,
  setActiveDraftId: () => undefined,
  isDraftOpen: () => false,
});

export function ComposeProvider({ children }: { children: ReactNode }) {
  const [compose, setCompose] = useState<ComposePrefill | null>(null);
  const opener = useRef<HTMLElement | null>(null);
  const openings = useRef(0);
  const current = useRef<ComposePrefill | null>(null);
  const pending = useRef<ComposePrefill[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  // The element that had focus when the window opened gets focus back when the window closes.
  const openCompose = useCallback((prefill: ComposePrefill = {}) => {
    openings.current += 1;
    const next = { ...prefill, id: openings.current };
    if (current.current) {
      if (next.draftId !== undefined && (current.current.draftId === next.draftId || pending.current.some((item) => item.draftId === next.draftId))) return;
      pending.current.push(next);
      setPendingCount(pending.current.length);
      return;
    }
    current.current = next;
    const active = document.activeElement;
    opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
    setCompose(next);
  }, []);
  const closeCompose = useCallback(() => {
    const next = pending.current.shift() ?? null;
    current.current = next;
    setPendingCount(pending.current.length);
    setCompose(next);
    if (next) return;
    const restore = () => {
      const target = opener.current;
      if (target && document.contains(target)) target.focus();
      else document.getElementById("main")?.focus();
    };
    if (typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(restore);
    else restore();
  }, []);
  const setActiveDraftId = useCallback((id: number) => {
    if (!current.current) return;
    current.current = { ...current.current, draftId: id };
    setCompose(current.current);
  }, []);
  const isDraftOpen = useCallback((id: number) => current.current?.draftId === id || pending.current.some((item) => item.draftId === id), []);
  const value = useMemo(() => ({ compose, openCompose, closeCompose, setActiveDraftId, isDraftOpen }), [compose, openCompose, closeCompose, setActiveDraftId, isDraftOpen]);
  return <ComposeContext.Provider value={value}>{children}{pendingCount > 0 ? <div role="status" className="pointer-events-none fixed bottom-2 right-2 z-40 rounded-md border border-line bg-surface-raised px-2 py-1 text-small text-fg shadow-e3">{pendingCount} message{pendingCount === 1 ? "" : "s"} waiting. Finish or close the current message to open {pendingCount === 1 ? "it" : "them"}.</div> : null}</ComposeContext.Provider>;
}

export function useCompose() {
  return useContext(ComposeContext);
}
