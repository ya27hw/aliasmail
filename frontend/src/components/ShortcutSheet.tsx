import { SHORTCUTS } from "../lib/shortcuts";
import { Banner, Dialog } from "./ui";

// The keyboard shortcuts, opened with ? or the header button. It says so when the keys are turned off in Settings.
export function ShortcutSheet({ open, enabled, onClose }: { open: boolean; enabled: boolean; onClose: () => void }) {
  return (
    <Dialog title="Keyboard shortcuts" open={open} size="md" onClose={onClose}>
      <div className="grid gap-4">
        {enabled ? null : <Banner tone="info">Shortcuts are off. Turn them on in Settings, under Keyboard.</Banner>}
        <dl className="grid">
          {SHORTCUTS.map((shortcut) => (
            <div
              key={shortcut.action}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 border-b border-line py-2.5 last:border-b-0"
            >
              <dt className="text-sm text-fg">{shortcut.action}</dt>
              <dd>
                <kbd className="rounded border border-line bg-surface-muted px-1.5 py-0.5 font-mono text-small text-fg">
                  {shortcut.keys}
                </kbd>
              </dd>
            </div>
          ))}
        </dl>
      </div>
    </Dialog>
  );
}
