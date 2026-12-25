import { Mail, Send } from "lucide-react";
import type { ThreadItem } from "../api/types";
import { formatTime } from "../lib/format";

// The conversation the open message belongs to, oldest first. A received message opens when its card is pressed. A sent
// message is listed for the record, because it lives in the Sent list.
export function ThreadCards({ items, onOpen }: { items: ThreadItem[]; onOpen: (id: number) => void }) {
  return (
    <section aria-label="Conversation" className="grid gap-2">
      <h4 className="text-small font-semibold text-fg-muted">Conversation · {items.length} messages</h4>
      <ol className="grid gap-2">
        {items.map((item) => {
          const body = (
            <>
              <span className="flex min-w-0 items-center gap-2 text-small text-fg-muted">
                {item.kind === "sent" ? (
                  <Send size={13} strokeWidth={1.75} aria-hidden="true" />
                ) : (
                  <Mail size={13} strokeWidth={1.75} aria-hidden="true" />
                )}
                <span className="truncate">{item.kind === "sent" ? "You sent" : item.from}</span>
                <span className="ml-auto shrink-0 tabular-nums">{formatTime(item.date)}</span>
              </span>
              <span className={`truncate text-sm ${item.seen ? "text-fg" : "font-semibold text-fg"}`}>
                {item.subject || "(no subject)"}
              </span>
              <span className="line-clamp-2 text-small text-fg-muted">{item.snippet}</span>
            </>
          );
          const classes = `grid gap-1 rounded-lg border px-3 py-2.5 text-left ${
            item.current ? "border-accent-line bg-accent-subtle" : "border-line bg-surface"
          }`;
          return (
            <li key={`${item.kind}-${item.id}`}>
              {item.kind === "received" && !item.current ? (
                <button type="button" className={`focus-inset w-full hover:bg-surface-muted ${classes}`} onClick={() => onOpen(item.id)}>
                  {body}
                </button>
              ) : (
                <div className={classes}>{body}</div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
