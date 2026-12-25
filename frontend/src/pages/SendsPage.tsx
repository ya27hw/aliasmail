import { useAndroidBack } from "../app/useAndroidBack";
import { useState } from "react";
import { CircleCheck, Copy, Pencil, Search, Send as SendIcon, ShieldAlert, Trash2 } from "lucide-react";
import { useCompose, type ComposePrefill } from "../app/compose";
import { matches, useSearch } from "../app/search";
import { useSendsQuery } from "../api/queries";
import type { Recipient, Send } from "../api/types";
import { ListHeader, MailLayout } from "../components/MailLayout";
import { ReadingToolbar } from "../components/ReadingToolbar";
import { Banner, Button, EmptyState, ErrorState, LoadingRows, Pill } from "../components/ui";
import { formatListTime } from "../lib/format";

function recipientText(recipient: Recipient): string {
  return recipient.name ? `${recipient.name} <${recipient.email}>` : recipient.email;
}

function prefillOf(send: Send): ComposePrefill {
  const pick = (kind: Recipient["kind"]) => send.recipients.filter((r) => r.kind === kind).map(recipientText);
  return {
    restored: true,
    to: pick("to"),
    cc: pick("cc"),
    bcc: pick("bcc"),
    subject: send.subject,
    body: send.body,
    accountId: send.account_id ?? undefined,
    aliasId: send.sl_alias_id,
  };
}

const kindLabel: Record<Recipient["kind"], string> = { to: "To", cc: "Cc", bcc: "Bcc" };

function statusPills(send: Send) {
  const pills = [];
  if (send.status === "sent") pills.push(<Pill key="sent" tone="ok">Sent</Pill>);
  if (send.status === "partial") pills.push(<Pill key="partial" tone="warning">Partly sent</Pill>);
  if (send.status === "unknown") pills.push(<Pill key="unknown" tone="unknown">Delivery unknown</Pill>);
  if (send.status === "failed") pills.push(<Pill key="failed" tone="danger">Not sent</Pill>);
  if (send.insecure) pills.push(<Pill key="plain" tone="warning" icon={ShieldAlert}>Unencrypted</Pill>);
  return pills;
}

export function SendsPage({ mode }: { mode: "sent" | "not-sent" }) {
  const sends = useSendsQuery();
  const { openCompose } = useCompose();
  const { query } = useSearch();
  const [selected, setSelected] = useState<number | null>(null);
  const [discarded, setDiscarded] = useState<number[]>([]);

  const wanted = (send: Send) => (mode === "sent" ? send.status !== "failed" : send.status === "failed");
  const modeRows = (sends.data ?? []).filter(wanted).filter((send) => !discarded.includes(send.id));
  const rows = modeRows.filter((send) => matches(query, send.subject, send.from_address, ...send.recipients.map((r) => r.email)));
  const chosen = rows.find((send) => send.id === selected) ?? null;
  useAndroidBack("reader", chosen !== null, () => setSelected(null));
  const loading = mode === "sent" ? "Loading sent mail…" : "Loading failed sends…";
  const title = mode === "sent" ? "Sent" : "Not sent";

  const header = <ListHeader title={title} />;

  const list = (
    <>
      {sends.isPending ? <LoadingRows label={loading} /> : null}
      {sends.isError ? (
        <ErrorState title={`Couldn't load ${title}.`} detail={sends.error.message} onRetry={() => void sends.refetch()} />
      ) : null}
      {sends.data && modeRows.length === 0 ? (
        mode === "sent" ? (
          <EmptyState icon={SendIcon} title="Nothing has been sent yet." description="Messages you send will appear here with their delivery status." />
        ) : (
          <EmptyState icon={CircleCheck} title="No failed sends. Nothing waits here." />
        )
      ) : null}
      {modeRows.length > 0 && rows.length === 0 ? <EmptyState icon={Search} title="No messages match your search." /> : null}
      {rows.length > 0 ? (
        <ul className="divide-y divide-line">
          {rows.map((send) => {
            const isChosen = chosen?.id === send.id;
            return (
              <li key={send.id}>
                <button
                  type="button"
                  onClick={() => setSelected(send.id)}
                  aria-current={isChosen ? "true" : undefined}
                  className={`focus-inset grid w-full gap-1.5 px-4 py-3 text-left transition-colors duration-120 ease-standard hover:bg-surface-muted ${
                    isChosen ? "bg-accent-subtle shadow-[inset_3px_0_0_var(--accent)]" : ""
                  }`}
                >
                  <span className="flex min-w-0 items-baseline gap-2 text-sm">
                    <span className="min-w-0 truncate font-medium text-fg">{send.recipients.map((r) => r.name || r.email).join(", ")}</span>
                    <span className="ml-auto shrink-0 text-small text-fg-muted tabular-nums">{formatListTime(send.created_at)}</span>
                  </span>
                  <span className="truncate text-sm text-fg">{send.subject || "(no subject)"}</span>
                  <span className="flex flex-wrap gap-1.5">{statusPills(send)}</span>
                </button>
              </li>
            );
          })}
        </ul>
      ) : null}
    </>
  );

  const reading = (
    <>
      {chosen === null ? <EmptyState icon={SendIcon} title="Choose a message to see its recipients." /> : null}
      {chosen ? (
        <>
          <ReadingToolbar backLabel={`Back to ${title}`} onBack={() => setSelected(null)}>
            {mode === "sent" ? (
              <Button size="sm" icon={Copy} onClick={() => openCompose(prefillOf(chosen))}>
                Reuse as new message
              </Button>
            ) : (
              <>
                <Button variant="primary" size="sm" icon={Pencil} onClick={() => openCompose(prefillOf(chosen))}>
                  Edit and send again
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  icon={Trash2}
                  title="Hide this message until the app restarts. Nothing is deleted."
                  onClick={() => {
                    setDiscarded((current) => [...current, chosen.id]);
                    setSelected(null);
                  }}
                >
                  Hide
                </Button>
              </>
            )}
          </ReadingToolbar>
          <article className="mx-auto grid w-full min-w-0 grid-cols-1 [overflow-wrap:anywhere] max-w-[760px] gap-4 px-4 py-5 sm:px-6">
            <h3 className="text-xl font-semibold text-fg">{chosen.subject || "(no subject)"}</h3>
            {chosen.status === "partial" ? (
              <Banner tone="warning">Partly sent. Some recipients may already have received this message. Reusing it for everyone may send duplicates; review the recipients below.</Banner>
            ) : null}
            {chosen.status === "unknown" ? (
              <Banner tone="warning">Delivery unknown. Check your Sent folder before you send it again.</Banner>
            ) : null}
            {chosen.status === "failed" ? (
              <Banner tone="error">Not sent. {chosen.error || "The server gave no reason."}</Banner>
            ) : null}
            {chosen.insecure ? <Banner tone="warning">Sent without encryption (plain SMTP).</Banner> : null}
            <p className="text-sm text-fg">
              From: {chosen.from_address}
              {chosen.alias_email ? <span className="text-small text-fg-muted"> (via {chosen.alias_email})</span> : null}
            </p>
            <ul aria-label="Recipients" className="grid divide-y divide-line overflow-hidden rounded-lg border border-line">
              {chosen.recipients.map((recipient, index) => (
                <li key={`${recipient.kind}-${index}`} className="grid gap-0.5 px-3 py-2.5">
                  <span className="text-sm text-fg">
                    <span className="font-semibold">{kindLabel[recipient.kind]}: </span>
                    {recipientText(recipient)}
                  </span>
                  <span className="text-small text-fg-muted">
                    Sent as <span className="font-mono">{recipient.reverse_alias_address || "(no alias)"}</span>
                  </span>
                  {recipient.error ? <span className="text-small text-danger">{recipient.error}</span> : null}
                </li>
              ))}
            </ul>
            <hr className="border-line" />
            <pre className="max-w-[72ch] font-sans text-reading break-words whitespace-pre-wrap text-fg">{chosen.body}</pre>
          </article>
        </>
      ) : null}
    </>
  );

  return (
    <MailLayout
      header={header}
      listLabel={`${title} messages`}
      list={list}
      reading={reading}
      showReading={chosen !== null}
    />
  );
}

export function SentPage() {
  return <SendsPage mode="sent" />;
}

export function NotSentPage() {
  return <SendsPage mode="not-sent" />;
}
