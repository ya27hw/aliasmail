import { useEffect, useState, useSyncExternalStore } from "react";
import { useCompose } from "../app/compose";
import { flushQueuedSends, subscribeOutbox, undoSend, waitingSends } from "../lib/outbox";
import { Button } from "./ui";

// The sends waiting out their undo window. Undo takes one back into a compose window, with its text as it was.
export function UndoSendBar() {
  const waiting = useSyncExternalStore(subscribeOutbox, waitingSends, waitingSends);
  const { openCompose } = useCompose();
  const [now, setNow] = useState(() => Date.now());
  const pending = waiting.length > 0;

  // The countdown ticks while a send waits.
  useEffect(() => {
    if (!pending) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, [pending]);

  // Closing or reloading the app sends what is still waiting, so that closing it does not lose a message.
  useEffect(() => {
    window.addEventListener("pagehide", flushQueuedSends);
    return () => window.removeEventListener("pagehide", flushQueuedSends);
  }, []);

  if (!pending) return null;
  return (
    <div role="status" aria-live="polite" className="fixed bottom-4 left-4 z-40 grid gap-2 max-md:right-3 max-md:left-3">
      {waiting.slice(0, 3).map((item) => {
        const seconds = Math.max(0, Math.ceil((item.due - now) / 1000));
        return (
          <div
            key={item.id}
            className="flex items-center gap-3 rounded-lg border border-line bg-surface-raised px-4 py-2.5 text-sm text-fg shadow-e3"
          >
            <span className="tabular-nums">{`Sending in ${seconds} s`}</span>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                const draft = undoSend(item.id);
                if (draft) openCompose({ ...draft, restored: true });
              }}
            >
              Undo
            </Button>
          </div>
        );
      })}
    </div>
  );
}
