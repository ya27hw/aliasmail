import type { ReactNode } from "react";
import { ChevronLeft } from "lucide-react";
import { Button } from "./ui";

// The action row above an open message. Back shows below 640 px, or always when the reading pane is off. Actions keep
// their names for screen readers, and the narrow ones drop their words to fit a phone width.
export function ReadingToolbar({
  backLabel,
  backId,
  onBack,
  alwaysBack = false,
  children,
}: {
  backLabel: string;
  backId?: string;
  onBack: () => void;
  // With the reading pane off, the list and the message take turns at every width, so Back always shows.
  alwaysBack?: boolean;
  children?: ReactNode;
}) {
  return (
    <div className={`reading-toolbar flex min-h-14 min-w-0 shrink-0 flex-wrap items-center gap-1.5 border-b border-line px-3 py-2 sm:gap-2 sm:px-6 ${!children && !alwaysBack ? "sm:hidden" : ""}`}>
      <Button
        id={backId}
        variant="ghost"
        size="sm"
        icon={ChevronLeft}
        aria-label={backLabel}
        className={alwaysBack ? "shrink-0" : "shrink-0 sm:hidden"}
        onClick={onBack}
      >
        Back
      </Button>
      {children}
    </div>
  );
}
