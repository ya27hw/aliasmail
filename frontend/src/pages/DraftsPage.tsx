import { useQueryClient } from "@tanstack/react-query";
import { FileText, Trash2 } from "lucide-react";
import { isDraftSending, subscribeOutbox, waitingSends } from "../lib/outbox";
import { useState, useSyncExternalStore } from "react";
import { isTauri } from "../api/client";
import { api } from "../api/endpoints";
import { keys, useDraftsQuery } from "../api/queries";
import type { Draft } from "../api/types";
import { useCompose } from "../app/compose";
import { Button, Dialog, EmptyState, ErrorState, IconButton, LoadingRows, useToast } from "../components/ui";
import { formatTime } from "../lib/format";
import { addressesOf } from "../lib/recipients";

// The drafts kept in the desktop app. Opening one returns it to the compose window as the same draft, so saving it again
// updates it, and sending it removes it.
export function DraftsPage() {
  const desktop = isTauri();
  useSyncExternalStore(subscribeOutbox, waitingSends);
  const drafts = useDraftsQuery(desktop);
  const { openCompose, isDraftOpen } = useCompose();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [removing, setRemoving] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState(false);

  const open = (draft: Draft) => {
    if (deleting || isDraftSending(draft.id)) return;
    openCompose({
      draftId: draft.id,
      restored: true,
      to: addressesOf(draft.to),
      cc: addressesOf(draft.cc),
      bcc: addressesOf(draft.bcc),
      subject: draft.subject,
      body: draft.body_text,
      bodyHtml: draft.body_html || undefined,
      accountId: draft.account_id ?? undefined,
      aliasId: draft.alias_id ?? undefined,
    });
  };

  const remove = async (draft: Draft) => {
    if (isDraftSending(draft.id) || isDraftOpen(draft.id)) {
      toast("This draft is in use. Try again when it is closed or finished sending.", "error");
      setRemoving(null);
      return;
    }
    setDeleting(true);
    try {
      await api.deleteDraft(draft.id);
      await queryClient.invalidateQueries({ queryKey: keys.drafts });
      toast("Draft deleted.", "success");
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : "The draft was not deleted.", "error");
    } finally {
      setDeleting(false);
      setRemoving(null);
    }
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto grid w-full max-w-[880px] gap-6 px-4 py-6 lg:px-8 lg:py-8">
        <div className="grid gap-1">
          <h2 className="text-xl font-semibold text-fg">Drafts</h2>
          <p className="text-small text-fg-muted">Messages you have started and saved. They stay on this computer.</p>
        </div>

        {!desktop ? (
          <EmptyState icon={FileText} title="Drafts are kept in the desktop app." />
        ) : drafts.isPending ? (
          <LoadingRows variant="list" label="Loading drafts…" />
        ) : drafts.isError ? (
          <ErrorState title="Couldn't load drafts." detail={drafts.error.message} onRetry={() => void drafts.refetch()} />
        ) : (drafts.data ?? []).length === 0 ? (
          <EmptyState icon={FileText} title="No drafts." description="Save a message from the compose window to continue writing here later." />
        ) : (
          <ul aria-label="Drafts" className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
            {(drafts.data ?? []).map((draft) => {
              const subject = draft.subject || "(no subject)";
              const to = addressesOf(draft.to).join(", ") || "No recipient yet";
              return (
                <li key={draft.id} className="flex items-center gap-2 px-4 py-3">
                  <button type="button" disabled={isDraftSending(draft.id)} onClick={() => open(draft)} className="focus-inset grid min-w-0 flex-1 gap-0.5 text-left">
                    <span className="truncate text-sm font-medium text-fg">{subject}</span>
                    <span className="truncate text-small text-fg-muted">{to}</span>
                    <span className="text-small text-fg-muted tabular-nums">{isDraftSending(draft.id) ? "Sending…" : `Saved ${formatTime(draft.updated_at)}`}</span>
                  </button>
                  <IconButton label={`Delete draft: ${subject}`} icon={Trash2} disabled={isDraftOpen(draft.id) || isDraftSending(draft.id)} onClick={() => setRemoving(draft)} />
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <Dialog
        title="Delete this draft?"
        open={removing !== null}
        onClose={() => { if (!deleting) setRemoving(null); }}
        size="sm"
        footer={
          <>
            <Button variant="primary" disabled={deleting} onClick={() => removing && void remove(removing)}>
              Delete draft
            </Button>
            <Button disabled={deleting} onClick={() => setRemoving(null)}>Keep it</Button>
          </>
        }
      >
        <p className="text-sm text-fg">The draft is removed from this computer. A message already sent is not affected.</p>
      </Dialog>
    </div>
  );
}
