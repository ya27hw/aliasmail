import { useRef, useState, type ReactNode, type KeyboardEvent } from "react";
import { Check, CircleX, X } from "lucide-react";
import { chipLabel, type Chip, type ChipState } from "../lib/recipients";
import { Spinner } from "./ui";

const chipTone: Record<ChipState, string> = {
  creating: "bg-neutral-subtle text-fg",
  ready: "bg-accent-subtle text-accent-text",
  reused: "bg-accent-subtle text-accent-text",
  refused: "bg-danger-subtle text-danger",
  invalid: "bg-danger-subtle text-danger",
};

export function chipStateText(chip: Chip): string {
  switch (chip.state) {
    case "creating":
      return "Creating…";
    case "ready":
      return chip.reverse ? `Ready · ${chip.reverse}` : "Ready";
    case "reused":
      return chip.reverse ? `Reused · ${chip.reverse}` : "Reused";
    case "refused":
      return `Refused: ${chip.reason ?? "SimpleLogin refused this address"}`;
    case "invalid":
      return "Not an address";
  }
}

export function RecipientField({
  label,
  chips,
  onAdd,
  onRemove,
  autoFocus = false,
  onDraftChange,
  onTyping,
  actions,
}: {
  label: string;
  chips: Chip[];
  onAdd: (text: string) => void;
  onRemove: (id: string) => void;
  autoFocus?: boolean;
  onDraftChange?: () => void;
  onTyping?: (value: string) => void;
  actions?: ReactNode;
}) {
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const inputId = `recipients-${label.toLowerCase()}`;

  const commit = () => {
    const text = draft.trim();
    if (text) {
      onAdd(text);
      setDraft("");
      onTyping?.("");
    }
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter" || event.key === ",") {
      event.preventDefault();
      commit();
    } else if (event.key === "Backspace" && draft === "" && chips.length > 0) {
      onRemove(chips[chips.length - 1].id);
    }
  };

  return (
    <div
      className="compose-address flex min-h-12 flex-wrap items-center gap-2 py-2"
      onClick={(event) => {
        // Clicking the empty space of the row focuses the input.
        if (event.target === event.currentTarget) inputRef.current?.focus();
      }}
    >
      <label htmlFor={inputId} className="shrink-0 pr-1 text-small text-fg-muted">
        {label}
      </label>
      {chips.length > 0 ? (
        <ul aria-label={`${label} recipients`} className="flex min-w-0 flex-wrap gap-1.5">
          {chips.map((chip) => (
            <li
              key={chip.id}
              className={`flex min-h-7 max-w-full items-center gap-1.5 rounded-full px-2 text-small max-md:min-h-11 ${chipTone[chip.state]}`}
            >
              {chip.state === "creating" ? <Spinner size={14} /> : null}
              {chip.state === "ready" || chip.state === "reused" ? (
                <Check size={14} strokeWidth={1.75} aria-hidden="true" />
              ) : null}
              {chip.state === "refused" || chip.state === "invalid" ? (
                <CircleX size={14} strokeWidth={1.75} aria-hidden="true" />
              ) : null}
              <span className="min-w-0 break-all font-medium" title={chip.address}>{chipLabel(chip)}</span>
              <span className="min-w-0 truncate" title={chipStateText(chip)}>
                {chip.state === "ready" || chip.state === "reused" ? "Ready" : chipStateText(chip)}
              </span>
              <button
                type="button"
                aria-label={`Remove ${chip.address}`}
                onClick={() => onRemove(chip.id)}
                className="grid size-5 shrink-0 place-items-center rounded-sm hover:bg-surface max-md:min-h-11 max-md:min-w-11"
              >
                <X size={14} strokeWidth={1.75} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <input
        id={inputId}
        inputMode="email"
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
        ref={inputRef}
        autoFocus={autoFocus}
        value={draft}
        onChange={(event) => { setDraft(event.target.value); onTyping?.(event.target.value); onDraftChange?.(); }}
        onKeyDown={onKeyDown}
        onBlur={commit}
        placeholder={chips.length ? "Add another" : "Add recipients"}
        className="focus-inset min-w-[120px] flex-1 bg-transparent py-1 text-sm text-fg placeholder:text-fg-muted max-md:text-base"
      />
      {actions}
    </div>
  );
}
