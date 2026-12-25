import { useAndroidBack } from "../app/useAndroidBack";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  type CSSProperties,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type RefObject,
  type TextareaHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown, CircleCheck, CircleX, Info, LoaderCircle, TriangleAlert, X, type LucideIcon } from "lucide-react";

type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "danger-solid";

const buttonVariant: Record<ButtonVariant, string> = {
  primary: "bg-accent text-accent-fg hover:bg-accent-hover",
  secondary: "bg-surface-muted text-fg hover:bg-neutral-subtle",
  ghost: "text-fg hover:bg-neutral-subtle",
  danger: "bg-surface-muted text-danger hover:bg-danger-subtle",
  "danger-solid": "bg-danger text-danger-fg hover:bg-danger-hover",
};

const buttonSize: Record<"sm" | "md" | "lg", string> = {
  sm: "h-8 px-3",
  md: "h-9 px-3.5",
  lg: "h-10 px-4",
};

export function Button({
  variant = "secondary",
  size = "md",
  icon: Icon,
  className = "",
  type = "button",
  children,
  ref,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  icon?: LucideIcon;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      ref={ref}
      type={type}
      {...props}
      className={`inline-flex items-center justify-center gap-2 rounded-full text-sm font-medium whitespace-nowrap transition-[color,background-color,border-color,transform,box-shadow] duration-200 ease-standard max-md:min-h-11 active:scale-[0.98] active:brightness-95 disabled:cursor-not-allowed disabled:scale-100 disabled:border-transparent disabled:bg-neutral-subtle disabled:text-fg-muted ${buttonVariant[variant]} ${buttonSize[size]} ${className}`}
    >
      {Icon ? <Icon size={16} strokeWidth={1.75} aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

export function IconButton({
  label,
  icon: Icon,
  pressed,
  size = "md",
  variant = "ghost",
  id,
  className = "",
  "aria-expanded": expanded,
  "aria-controls": controls,
  onClick,
  disabled,
}: {
  label: string;
  icon: LucideIcon;
  pressed?: boolean;
  size?: "sm" | "md";
  variant?: "ghost" | "secondary";
  id?: string;
  className?: string;
  "aria-expanded"?: boolean;
  "aria-controls"?: string;
  onClick?: () => void;
  disabled?: boolean;
}) {
  const tone = variant === "secondary" ? "bg-surface-muted text-fg hover:bg-neutral-subtle" : "text-fg hover:bg-neutral-subtle";
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      id={id}
      aria-expanded={expanded}
      aria-controls={controls}
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={`inline-grid place-items-center rounded-full transition-colors duration-120 ease-standard max-md:min-h-11 max-md:min-w-11 disabled:cursor-not-allowed disabled:bg-neutral-subtle disabled:text-fg-muted ${size === "sm" ? "size-8" : "size-9"} ${tone} ${pressed ? "bg-neutral-subtle" : ""} ${className}`}
    >
      <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
    </button>
  );
}

// The label and the hint of a Field reach its control through this context, so the control gets the right name.
const FieldContext = createContext<{ id: string; describedBy?: string } | undefined>(undefined);

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <FieldContext.Provider value={{ id, describedBy: hint ? hintId : undefined }}>
      <div className="grid gap-1.5">
        <label htmlFor={id} className="text-sm font-medium text-fg">
          {label}
        </label>
        {children}
        {hint ? (
          <p id={hintId} className="text-small text-fg-muted">
            {hint}
          </p>
        ) : null}
      </div>
    </FieldContext.Provider>
  );
}

export function Input({
  leadingIcon: LeadingIcon,
  className = "",
  id,
  "aria-describedby": describedBy,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { leadingIcon?: LucideIcon }) {
  const field = useContext(FieldContext);
  const input = (
    <input
      {...props}
      id={id ?? field?.id}
      aria-describedby={describedBy ?? field?.describedBy}
      className={`h-9 w-full rounded-xl border border-line bg-surface-muted px-3 text-sm text-fg placeholder:text-fg-muted hover:border-accent-line disabled:bg-neutral-subtle disabled:text-fg-muted aria-[invalid=true]:border-danger max-md:min-h-11 max-md:text-base ${LeadingIcon ? "pl-9" : ""} ${className}`}
    />
  );
  if (!LeadingIcon) return input;
  return (
    <div className="relative">
      <LeadingIcon size={16} strokeWidth={1.75} aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-fg-muted" />
      {input}
    </div>
  );
}

export function Textarea({ className = "", id, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  const field = useContext(FieldContext);
  return (
    <textarea
      {...props}
      id={id ?? field?.id}
      aria-describedby={props["aria-describedby"] ?? field?.describedBy}
      className={`min-h-[120px] w-full resize-y rounded-xl border border-line bg-surface-muted px-3 py-2 text-sm text-fg placeholder:text-fg-muted hover:border-accent-line disabled:bg-neutral-subtle disabled:text-fg-muted aria-[invalid=true]:border-danger max-md:min-h-11 max-md:text-base ${className}`}
    />
  );
}

export function Checkbox({
  label,
  checked,
  onChange,
  disabled,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex min-h-9 items-center gap-2.5 text-sm text-fg has-[:disabled]:text-fg-muted max-md:min-h-11">
      <span className="relative inline-grid size-[18px] shrink-0">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onChange(event.target.checked)}
          className="peer size-[18px] appearance-none rounded-[4px] border border-line-strong bg-surface checked:border-accent checked:bg-accent disabled:bg-neutral-subtle"
        />
        <Check size={14} strokeWidth={2.25} aria-hidden="true" className="pointer-events-none absolute inset-0 m-auto hidden text-accent-fg peer-checked:block" />
      </span>
      {label}
    </label>
  );
}

export function Switch({
  checked,
  onChange,
  disabled,
  label,
  id,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  disabled?: boolean;
  label: string;
  id?: string;
}) {
  // The button is 44 px square, so the target is large enough on a phone. The visible track is drawn inside it, and a
  // label that points at the switch (htmlFor) toggles it too.
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="group inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus focus-visible:ring-offset-2 focus-visible:ring-offset-surface disabled:cursor-not-allowed disabled:opacity-50"
    >
      <span
        aria-hidden="true"
        className={`relative inline-flex h-6 w-11 items-center rounded-full border transition-[background-color,border-color] duration-200 ease-standard ${
          checked ? "border-accent bg-accent" : "border-line-strong bg-surface-muted"
        }`}
      >
        <span
          className={`pointer-events-none inline-block size-[18px] rounded-full bg-surface shadow-e1 transition-transform duration-200 ease-standard ${
            checked ? "translate-x-[21px]" : "translate-x-[3px]"
          }`}
        />
      </span>
    </button>
  );
}

type PillTone = "neutral" | "ok" | "warning" | "danger" | "unknown" | "accent";

const pillTone: Record<PillTone, string> = {
  neutral: "bg-neutral-subtle text-fg",
  ok: "bg-success-subtle text-success",
  warning: "bg-warning-subtle text-warning",
  danger: "bg-danger-subtle text-danger",
  unknown: "bg-neutral-subtle text-fg-muted",
  accent: "bg-accent-subtle text-accent-text",
};

export function Pill({ tone = "neutral", icon: Icon, children }: { tone?: PillTone; icon?: LucideIcon; children: ReactNode }) {
  return (
    <span className={`inline-flex h-[22px] items-center gap-1 rounded-md px-2 text-xs font-medium whitespace-nowrap ${pillTone[tone]}`}>
      {Icon ? <Icon size={12} strokeWidth={2} aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

type BannerTone = "info" | "success" | "warning" | "error";

const toneLook: Record<BannerTone, { icon: LucideIcon; color: string; surface: string }> = {
  info: { icon: Info, color: "text-accent-text", surface: "border-accent-line bg-accent-subtle" },
  success: { icon: CircleCheck, color: "text-success", surface: "border-success-line bg-success-subtle" },
  warning: { icon: TriangleAlert, color: "text-warning", surface: "border-warning-line bg-warning-subtle" },
  error: { icon: CircleX, color: "text-danger", surface: "border-danger-line bg-danger-subtle" },
};

export function Banner({ tone = "info", children, action }: { tone?: BannerTone; children: ReactNode; action?: ReactNode }) {
  const look = toneLook[tone];
  const Icon = look.icon;
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={`flex flex-wrap items-start gap-x-3 gap-y-2 rounded-lg border px-3 py-2.5 text-sm text-fg ${look.surface}`}
    >
      <div className="flex min-w-[min(100%,16rem)] flex-1 items-start gap-2.5">
        <Icon size={16} strokeWidth={1.75} aria-hidden="true" className={`mt-0.5 shrink-0 ${look.color}`} />
        <div className="min-w-0">{children}</div>
      </div>
      {action ? <div className="min-w-0 max-w-full">{action}</div> : null}
    </div>
  );
}

// Placeholder shapes that match what they stand in for, shimmering while the data loads. The label is announced once;
// the shapes themselves are hidden from assistive technology.
export function LoadingRows({ label, variant = "list" }: { label: string; variant?: "list" | "block" | "reader" }) {
  return (
    <div role="status" aria-live="polite" className="grid gap-4 p-4">
      <span className="sr-only">{label}</span>
      <div aria-hidden="true" className="grid gap-5">
        {variant === "list" ? (
          [0, 1, 2, 3, 4, 5].map((row) => (
            <div key={row} className="flex items-start gap-3 animate-fade-in" style={{ animationDelay: `${row * 60}ms` }}>
              <div className="skeleton size-8 shrink-0 rounded-full" />
              <div className="grid min-w-0 flex-1 gap-2">
                <div className="skeleton h-3 w-2/5 rounded" />
                <div className="skeleton h-3.5 w-[70%] rounded" />
                <div className="skeleton h-2.5 w-[90%] rounded" />
              </div>
            </div>
          ))
        ) : variant === "reader" ? (
          <div className="mx-auto grid w-full max-w-[760px] gap-6 animate-fade-in">
            <div className="skeleton h-6 w-3/5 rounded" />
            <div className="flex items-center gap-3">
              <div className="skeleton size-10 shrink-0 rounded-full" />
              <div className="grid flex-1 gap-2">
                <div className="skeleton h-3 w-1/3 rounded" />
                <div className="skeleton h-2.5 w-1/4 rounded" />
              </div>
            </div>
            <div className="grid gap-2.5">
              <div className="skeleton h-3.5 w-full rounded" />
              <div className="skeleton h-3.5 w-full rounded" />
              <div className="skeleton h-3.5 w-[85%] rounded" />
              <div className="skeleton h-3.5 w-2/5 rounded" />
            </div>
          </div>
        ) : (
          [0, 1, 2].map((row) => (
            <div key={row} className={`skeleton h-4 rounded ${row === 0 ? "w-full" : row === 1 ? "w-4/5" : "w-3/5"}`} />
          ))
        )}
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  icon: Icon,
  children,
}: {
  title: string;
  description?: string;
  icon?: LucideIcon;
  children?: ReactNode;
}) {
  return (
    <div className="mx-auto grid max-w-[360px] justify-items-center gap-2 px-6 py-12 text-center">
      {Icon ? (
        <span className="grid size-10 place-items-center rounded-full bg-neutral-subtle text-fg-muted">
          <Icon size={20} strokeWidth={1.75} aria-hidden="true" />
        </span>
      ) : null}
      <p className="text-sm font-semibold text-fg">{title}</p>
      {description ? <p className="text-small text-fg-muted">{description}</p> : null}
      {children ? <div className="mt-2">{children}</div> : null}
    </div>
  );
}

export function ErrorState({ title, detail, onRetry }: { title: string; detail: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="mx-auto grid max-w-[360px] justify-items-center gap-2 px-6 py-12 text-center">
      <span className="grid size-10 place-items-center rounded-full bg-danger-subtle text-danger">
        <CircleX size={20} strokeWidth={1.75} aria-hidden="true" />
      </span>
      <p className="text-sm font-semibold text-fg">{title}</p>
      <p className="text-small text-fg-muted">{detail}</p>
      {onRetry ? (
        <Button variant="secondary" size="sm" className="mt-2" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusables(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE));
}

// Keeps Tab and Shift+Tab inside the dialog, wrapping at both ends.
export function trapTab(event: KeyboardEvent, container: HTMLElement) {
  const items = focusables(container);
  if (items.length === 0) return;
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !container.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !container.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}

const dialogWidth: Record<"sm" | "md" | "lg", string> = {
  sm: "max-w-[440px]",
  md: "max-w-[560px]",
  lg: "max-w-[880px]",
};

export function Dialog({
  title,
  open,
  onClose,
  children,
  footer,
  size = "md",
  initialFocusRef,
}: {
  title: string;
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  size?: "sm" | "md" | "lg";
  initialFocusRef?: RefObject<HTMLElement | null>;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  useAndroidBack("dialog", open, onClose);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const panel = panelRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const body = bodyRef.current;
    const target =
      initialFocusRef?.current ?? (body ? focusables(body)[0] : undefined) ?? (panel ? focusables(panel)[0] : undefined);
    target?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRef.current();
      if (event.key === "Tab" && panel) trapTab(event, panel);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
      if (opener && document.contains(opener)) opener.focus();
      else document.getElementById("main")?.focus();
    };
  }, [open, initialFocusRef]);

  if (!open) return null;
  return createPortal(
    <div
      className={`fixed inset-0 z-50 grid animate-fade-in place-items-center bg-scrim p-4 ${size === "lg" ? "max-md:p-0" : ""}`}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) closeRef.current();
      }}
    >
      <section
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={`flex max-h-[calc(100dvh-32px)] w-full ${dialogWidth[size]} animate-enter flex-col rounded-2xl border border-line bg-surface-raised shadow-e3 ${
          size === "lg" ? "max-md:h-dvh max-md:max-h-none max-md:max-w-none max-md:rounded-none" : ""
        }`}
      >
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-line px-5">
          <h2 id={titleId} className="text-base font-semibold text-fg">
            {title}
          </h2>
          <IconButton label="Close" icon={X} onClick={() => closeRef.current()} />
        </header>
        <div ref={bodyRef} className="min-h-0 flex-1 overflow-y-auto p-5">
          {children}
        </div>
        {footer ? (
          <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t border-line px-5 py-3 md:flex-row-reverse md:justify-start">
            {footer}
          </footer>
        ) : null}
      </section>
    </div>,
    document.body,
  );
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  block,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  block?: boolean;
}) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const move = (index: number, step: number) => {
    const next = (index + step + options.length) % options.length;
    onChange(options[next].value);
    buttons.current[next]?.focus();
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={`${block ? "grid" : "inline-grid"} grid-flow-col auto-cols-fr rounded-md border border-line bg-surface-muted p-0.5`}
    >
      {options.map((option, index) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            ref={(node) => {
              buttons.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={selected}
            tabIndex={selected ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              if (event.key === "ArrowRight" || event.key === "ArrowDown") {
                event.preventDefault();
                move(index, 1);
              } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
                event.preventDefault();
                move(index, -1);
              }
            }}
            className={`h-8 rounded-[5px] px-3 text-sm transition-colors duration-120 ease-standard max-md:min-h-11 disabled:text-fg-muted ${
              selected ? "bg-surface font-semibold text-fg shadow-e1" : "text-fg-muted hover:text-fg"
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

// A custom list, not a native select, so it can be styled and read the same everywhere.
export function Listbox<T extends string | number>({
  label,
  value,
  options,
  onChange,
  disabled,
  placeholder = "Choose",
  layout = "stacked",
  hideLabel = false,
}: {
  label: string;
  value: T | undefined;
  options: { value: T; label: string; action?: boolean }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  placeholder?: string;
  layout?: "stacked" | "inline";
  // A row that already shows the label keeps it for screen readers only, so it is not drawn twice.
  hideLabel?: boolean;
}) {
  const id = useId();
  const labelId = `${id}-label`;
  const valueId = `${id}-value`;
  const optionId = (index: number) => `${id}-option-${index}`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const selectedIndex = options.findIndex((option) => option.value === value);
  const selected = selectedIndex >= 0 ? options[selectedIndex] : undefined;
  const inline = layout === "inline";
  const [menuPosition, setMenuPosition] = useState<CSSProperties>();
  useLayoutEffect(() => {
    const trigger = triggerRef.current;
    if (!open || !trigger || !trigger.closest("[data-settings-section]")) return;
    const container = trigger.closest("[data-settings-scroll]");
    const position = () => {
      const rect = trigger.getBoundingClientRect();
      const bounds = container?.getBoundingClientRect();
      const top = Math.max(0, bounds?.top ?? 0);
      const bottom = Math.min(window.innerHeight, bounds?.bottom ?? window.innerHeight);
      if (rect.bottom < top || rect.top > bottom) { setOpen(false); return; }
      const above = rect.top - top - 10;
      const below = bottom - rect.bottom - 10;
      const up = below < Math.min(240, options.length * 44 + 10) && above > below;
      setMenuPosition({
        top: up ? "auto" : "100%", bottom: up ? "100%" : "auto",
        marginBlock: 4, maxHeight: Math.max(0, Math.min(240, up ? above : below)),
      });
    };
    position();
    window.addEventListener("resize", position);
    container?.addEventListener("scroll", position);
    return () => {
      window.removeEventListener("resize", position);
      container?.removeEventListener("scroll", position);
    };
  }, [open, options.length]);

  const openMenu = () => {
    setActive(selectedIndex >= 0 ? selectedIndex : 0);
    setOpen(true);
  };
  const close = (returnFocus: boolean) => {
    setOpen(false);
    if (returnFocus) triggerRef.current?.focus();
  };
  useAndroidBack("menu", open, () => close(true));
  const choose = (next: T) => {
    onChange(next);
    close(true);
  };

  useEffect(() => {
    if (open) listRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (open) document.getElementById(optionId(active))?.scrollIntoView?.({ block: "nearest" });
  }, [active, open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  return (
    <div ref={rootRef} className={inline ? "relative flex w-full items-center gap-3" : "relative grid min-w-0 grid-cols-1 gap-1.5"}>
      <span id={labelId} className={hideLabel ? "sr-only" : inline ? "w-[72px] shrink-0 text-small text-fg-muted" : "text-sm font-medium text-fg"}>
        {label}
      </span>
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${labelId} ${valueId}`}
        disabled={disabled}
        onClick={() => (open ? close(true) : openMenu())}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!open) openMenu();
          }
        }}
        className={
          inline
            ? "flex min-w-0 flex-1 items-center justify-between gap-2 py-2 text-left text-sm text-fg disabled:text-fg-muted"
            : "flex h-9 min-w-0 w-full items-center justify-between gap-2 rounded-xl border border-line bg-surface-muted px-3 text-left text-sm text-fg hover:border-accent-line disabled:bg-neutral-subtle disabled:text-fg-muted max-md:min-h-11"
        }
      >
        <span id={valueId} className="truncate">
          {selected?.label ?? placeholder}
        </span>
        <ChevronDown size={16} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-fg-muted" />
      </button>
      {open ? (
        <ul
          ref={listRef}
          style={menuPosition}
          role="listbox"
          tabIndex={-1}
          aria-labelledby={labelId}
          aria-activedescendant={optionId(active)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setActive((index) => Math.min(index + 1, options.length - 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setActive((index) => Math.max(index - 1, 0));
            } else if (event.key === "Home") {
              event.preventDefault();
              setActive(0);
            } else if (event.key === "End") {
              event.preventDefault();
              setActive(options.length - 1);
            } else if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              const option = options[active];
              if (option) choose(option.value);
            } else if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              close(true);
            } else if (event.key === "Tab") {
              close(false);
            }
          }}
          className={`absolute top-full z-20 mt-1 max-h-60 overflow-auto rounded-xl border border-line bg-surface-raised p-1 shadow-e2 animate-enter ${
            inline ? "left-[84px] right-4" : "left-0 w-full"
          }`}
        >
          {options.map((option, index) => (
            <li
              key={String(option.value)}
              data-action={option.action || undefined}
              id={optionId(index)}
              role="option"
              aria-selected={index === selectedIndex}
              onMouseEnter={() => setActive(index)}
              onClick={() => choose(option.value)}
              className={`flex min-h-9 cursor-pointer items-center justify-between gap-2 rounded-lg px-3 text-sm text-fg max-md:min-h-11 ${
                index === active ? "bg-surface-muted" : ""
              }`}
            >
              <span className="break-all">{option.label}</span>
              {index === selectedIndex ? (
                <Check size={16} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-accent" />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function Spinner({ className = "", size = 16 }: { className?: string; size?: number }) {
  return <LoaderCircle size={size} strokeWidth={1.75} aria-hidden="true" className={`animate-spin ${className}`} />;
}

export function Avatar({ text, size = 32 }: { text: string; size?: 32 | 40 }) {
  return (
    <span
      aria-hidden="true"
      className={`grid shrink-0 place-items-center rounded-full bg-neutral-subtle text-xs font-semibold text-fg ${size === 40 ? "size-10" : "size-8"}`}
    >
      {text}
    </span>
  );
}

type ToastItem = { id: number; text: string; tone: BannerTone };

const ToastContext = createContext<{ setNoticeHost: (host: HTMLDivElement | null) => void; toast: (text: string, tone?: BannerTone) => void }>({
  setNoticeHost: () => undefined,
  toast: () => undefined,
});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const [host, setNoticeHost] = useState<HTMLDivElement | null>(null);
  const dismiss = useCallback((id: number) => setItems((current) => current.filter((item) => item.id !== id)), []);
  const toast = useCallback(
    (text: string, tone: BannerTone = "info") => {
      const id = Date.now() + Math.random();
      setItems((current) => [...current, { id, text, tone }]);
      window.setTimeout(() => dismiss(id), 4000);
    },
    [dismiss],
  );
  const notices = (
      <div
        aria-live="polite"
        className={host ? "grid max-h-24 gap-1 overflow-y-auto" : "pointer-events-none fixed inset-x-4 bottom-20 z-[60] grid gap-2 md:inset-x-auto md:right-6 md:bottom-6 md:w-[360px]"}
      >
        {items.map((item) => {
          const Icon = toneLook[item.tone].icon;
          return (
            <div
              key={item.id}
              className={host ? "mx-4 flex items-center gap-2 rounded-xl bg-surface-muted pl-3 pr-1 text-small text-fg" : "pointer-events-auto flex items-start gap-3 rounded-xl border border-line bg-surface-raised py-3 pl-3.5 pr-2 text-sm text-fg shadow-e2 animate-slide-up"}
            >
              <Icon size={16} strokeWidth={1.75} aria-hidden="true" className={`mt-0.5 shrink-0 ${toneLook[item.tone].color}`} />
              <span className="min-w-0 flex-1 pt-px">{item.text}</span>
              <IconButton label="Dismiss" icon={X} onClick={() => dismiss(item.id)} />
            </div>
          );
        })}
      </div>
  );
  return (
    <ToastContext.Provider value={{ toast, setNoticeHost }}>
      {children}
      {host ? createPortal(notices, host) : notices}
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
