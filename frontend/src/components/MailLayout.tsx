import { useState, type CSSProperties, type ReactNode } from "react";

// Two panes. From 640 px both show side by side. Below it, one of them shows: the reading pane once a row is chosen.
// With the reading pane turned off in the settings, one of them shows at every width.
export function MailLayout({
  header,
  listLabel,
  list,
  reading,
  showReading,
  sideBySide = true,
}: {
  header: ReactNode;
  listLabel: string;
  list: ReactNode;
  reading: ReactNode;
  showReading: boolean;
  sideBySide?: boolean;
}) {
  const [width, setWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem("mail.listWidth"));
      if (saved >= 288 && saved <= 520) return saved;
    } catch { /* Use the default when storage is unavailable. */ }
    return 336;
  });
  const resize = (value: number) => {
    const next = Math.round(Math.min(520, Math.max(288, value)));
    setWidth(next);
    try { localStorage.setItem("mail.listWidth", String(next)); } catch { /* Session only. */ }
  };
  return (
    <div className="flex min-h-0 flex-1">
      <div
        style={{ "--list-width": `${width}px` } as CSSProperties}
        className={`${showReading ? (sideBySide ? "hidden sm:flex" : "hidden") : "flex"} min-h-0 w-full flex-col overflow-y-auto bg-surface ${sideBySide ? "sm:w-[min(var(--list-width),max(288px,calc(100%_-_344px)),55%)] sm:shrink-0" : ""}`}
      >
        {header}
        <section aria-label={listLabel} className="flex min-h-32 flex-1 flex-col overflow-x-hidden overflow-y-auto">
          {list}
        </section>
      </div>
      {sideBySide ? (
        <div
          role="separator"
          aria-label="Resize message list"
          aria-orientation="vertical"
          aria-valuemin={288}
          aria-valuemax={520}
          aria-valuenow={width}
          tabIndex={0}
          title="Drag or use arrow keys to resize. Double-click to reset."
          className="relative z-10 -mx-1 hidden w-[9px] pointer-coarse:-mx-3 pointer-coarse:w-[25px] shrink-0 cursor-col-resize touch-none items-center justify-center sm:flex before:h-full before:w-px before:bg-line hover:before:w-0.5 hover:before:bg-accent focus-visible:before:bg-accent"
          onPointerDown={(e) => {
            if (e.button !== 0) return;
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const parent = e.currentTarget.parentElement!;
            resize(Math.min(e.clientX - parent.getBoundingClientRect().left, parent.clientWidth * 0.55, parent.clientWidth - 344));
          }}
          onDoubleClick={() => resize(336)}
          onKeyDown={(e) => {
            if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
            e.preventDefault();
            resize(width + (e.key === "ArrowRight" ? 16 : -16));
          }}
        />
      ) : null}
      <div className={`${showReading ? "flex" : sideBySide ? "hidden sm:flex" : "hidden"} min-h-0 min-w-0 flex-1 flex-col bg-surface`}>
        <section aria-label="Reading pane" className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
          {reading}
        </section>
      </div>
    </div>
  );
}

export function ListHeader({
  title,
  meta,
  actions,
}: {
  title: string;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="grid gap-2 border-b border-line px-4 pt-4 pb-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-xl font-semibold text-fg">{title}</h2>
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </div>
      {meta ? <div className="truncate text-small text-fg-muted">{meta}</div> : null}
    </div>
  );
}
