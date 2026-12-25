import { useStorageQuery } from "../api/queries";
import { formatBytes, plural } from "../lib/format";

// What the desktop app keeps on this computer, at the foot of the sidebar. Nothing here is sent anywhere.
export function StorageFoot() {
  const storage = useStorageQuery(true);
  if (!storage.data) return null;
  const { database_bytes, messages, drafts } = storage.data;
  return (
    <div className="mt-auto grid gap-0.5 border-t border-line px-3 pt-3 text-small text-fg-muted">
      <p className="font-medium text-fg">{formatBytes(database_bytes)} on this computer</p>
      <p className="tabular-nums">
        {messages} {plural(messages, "message", "messages")} · {drafts} {plural(drafts, "draft", "drafts")}
      </p>
    </div>
  );
}
