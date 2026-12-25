import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { CircleCheck, CircleX, Inbox, MonitorSmartphone, Pencil, Plus, Send, ShieldAlert, Star, Trash2, UserRound } from "lucide-react";
import { api } from "../api/endpoints";
import { isTauri } from "../api/client";
import { keys, useAccountsQuery, useDevicesQuery } from "../api/queries";
import type { Account } from "../api/types";
import { formatTime } from "../lib/format";
import { Avatar, Banner, Button, Dialog, EmptyState, ErrorState, LoadingRows, Pill, useToast } from "../components/ui";
import { methodLabel } from "../components/ComposeWindow";
import { AccountForm } from "./AccountForm";

function receivingLine(account: Account): string {
  if (!account.imap.enabled) return "Receiving: off. Replies to this address don't reach the Inbox.";
  const security = account.imap.security === "ssl" ? "SSL/TLS" : account.imap.security === "starttls" ? "STARTTLS" : "plain";
  return `Receives: IMAP ${account.imap.host}, port ${account.imap.port}, ${security}`;
}

type Result = { ok: boolean; text: string };

export function AccountsPage() {
  const accounts = useAccountsQuery();
  const desktop = isTauri();
  const devices = useDevicesQuery(!desktop);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [editing, setEditing] = useState<Account | null>(null);
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Account | null>(null);
  const [results, setResults] = useState<Record<number, Result>>({});
  // One test runs per card at a time. The kind tells which button shows "Testing…".
  const [busy, setBusy] = useState<{ id: number; kind: "smtp" | "imap" } | null>(null);
  const [deviceError, setDeviceError] = useState("");
  // Set when the form opens from Turn on receiving, so its Show replies box starts on.
  const [receivingFirst, setReceivingFirst] = useState(false);
  const cancelRemoveRef = useRef<HTMLButtonElement>(null);

  const openEditor = (account: Account, receiving: boolean) => {
    setReceivingFirst(receiving);
    setEditing(account);
  };

  const testSending = async (account: Account) => {
    setBusy({ id: account.id, kind: "smtp" });
    try {
      const smtp = await api.testSmtp(account.id);
      setResults((current) => ({
        ...current,
        [account.id]: { ok: smtp.ok, text: `Sending: ${smtp.detail}${smtp.warning ? ` ${smtp.warning}` : ""}` },
      }));
      void queryClient.invalidateQueries({ queryKey: keys.accounts });
    } catch (caught) {
      setResults((current) => ({
        ...current,
        [account.id]: { ok: false, text: caught instanceof Error ? caught.message : "The test did not finish." },
      }));
    } finally {
      setBusy(null);
    }
  };

  const testReceiving = async (account: Account) => {
    setBusy({ id: account.id, kind: "imap" });
    try {
      const imap = await api.testImap(account.id);
      setResults((current) => ({
        ...current,
        [account.id]: { ok: imap.ok, text: `Receiving: ${imap.detail}${imap.warning ? ` ${imap.warning}` : ""}` },
      }));
      void queryClient.invalidateQueries({ queryKey: keys.accounts });
    } catch (caught) {
      setResults((current) => ({
        ...current,
        [account.id]: { ok: false, text: caught instanceof Error ? caught.message : "The test did not finish." },
      }));
    } finally {
      setBusy(null);
    }
  };

  const makeDefault = async (account: Account) => {
    try {
      await api.updateAccount(account.id, { is_default: true });
      void queryClient.invalidateQueries({ queryKey: keys.accounts });
      toast(`${account.email} is the default account.`, "success");
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : "The default was not changed.", "error");
    }
  };

  const remove = async () => {
    if (!removing) return;
    try {
      await api.deleteAccount(removing.id);
      void queryClient.invalidateQueries({ queryKey: keys.accounts });
      toast(`Removed ${removing.email} from this app.`, "success");
    } catch (caught) {
      toast(caught instanceof Error ? caught.message : "The account was not removed.", "error");
    } finally {
      setRemoving(null);
    }
  };

  const revoke = async (id: number) => {
    setDeviceError("");
    try {
      await api.revokeDevice(id);
      void queryClient.invalidateQueries({ queryKey: keys.devices });
    } catch (caught) {
      setDeviceError(caught instanceof Error ? caught.message : "The device was not revoked.");
    }
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto grid w-full max-w-[880px] gap-8 px-4 py-6 lg:px-8 lg:py-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="grid gap-1">
            <h2 className="text-xl font-semibold text-fg">Accounts</h2>
            <p className="text-small text-fg-muted">Manage the mailboxes you use to send and receive.</p>
          </div>
          <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>
            Add account
          </Button>
        </div>

        <section aria-labelledby="accounts-list" className="grid gap-3">
          <h3 id="accounts-list" className="text-base font-semibold text-fg">
            Sending accounts
          </h3>
          <p className="text-small text-fg-muted">Each account sends mail. Turn on receiving to read its replies in the Inbox.</p>
          {accounts.isPending ? <LoadingRows variant="block" label="Loading accounts…" /> : null}
          {accounts.isError ? (
            <ErrorState title="Couldn't load accounts." detail={accounts.error.message} onRetry={() => void accounts.refetch()} />
          ) : null}
          {accounts.data && accounts.data.length === 0 ? (
            <EmptyState icon={UserRound} title="No sending account yet." description="Add one to start sending." />
          ) : null}
          {accounts.data?.map((account) => {
            const plain = account.smtp.tls === "none";
            const result = results[account.id];
            const cardBusy = busy?.id === account.id;
            return (
              <article key={account.id} className="grid gap-3 rounded-lg border border-line bg-surface p-5 shadow-e1">
                <div className="flex flex-wrap items-center gap-2.5">
                  <Avatar text={account.email.slice(0, 2).toUpperCase()} />
                  <h4 className="min-w-0 break-all text-base font-semibold text-fg">{account.email}</h4>
                  {account.is_default ? <Pill tone="accent">Default</Pill> : null}
                  {plain ? (
                    <Pill tone="warning" icon={ShieldAlert}>
                      Unencrypted
                    </Pill>
                  ) : null}
                </div>
                <div className="grid gap-1 text-small text-fg">
                  <p>
                    Sends: {methodLabel(account)}, {account.smtp.host}, port {account.smtp.port}
                  </p>
                  <p>{receivingLine(account)}</p>
                </div>
                {account.last_test ? (
                  <p className="flex items-center gap-1.5 text-small text-fg-muted">
                    {account.last_test.ok ? (
                      <CircleCheck size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-success" />
                    ) : (
                      <CircleX size={14} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-danger" />
                    )}
                    Last test: {account.last_test.ok ? "passed" : "failed"}. {account.last_test.detail}
                  </p>
                ) : (
                  <p className="text-small text-fg-muted">Not tested yet.</p>
                )}
                {result ? <Banner tone={result.ok ? "success" : "error"}>{result.text}</Banner> : null}
                <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
                  <Button size="sm" icon={Send} disabled={cardBusy} onClick={() => void testSending(account)}>
                    {cardBusy && busy?.kind === "smtp" ? "Testing…" : "Test sending"}
                  </Button>
                  {account.imap.enabled ? (
                    <Button size="sm" icon={Inbox} disabled={cardBusy} onClick={() => void testReceiving(account)}>
                      {cardBusy && busy?.kind === "imap" ? "Testing…" : "Test receiving"}
                    </Button>
                  ) : (
                    <Button size="sm" variant="primary" icon={Inbox} onClick={() => openEditor(account, true)}>
                      Turn on receiving
                    </Button>
                  )}
                  <Button size="sm" icon={Pencil} onClick={() => openEditor(account, false)}>
                    Edit
                  </Button>
                  {account.is_default ? null : (
                    <Button size="sm" icon={Star} onClick={() => void makeDefault(account)}>
                      Make default
                    </Button>
                  )}
                  <Button size="sm" variant="danger" icon={Trash2} className="ml-auto" onClick={() => setRemoving(account)}>
                    Remove
                  </Button>
                </div>
              </article>
            );
          })}
        </section>

        {!desktop ? <section aria-labelledby="devices-list" className="grid gap-3">
          <h3 id="devices-list" className="text-base font-semibold text-fg">
            Devices
          </h3>
          {deviceError ? <Banner tone="error">{deviceError}</Banner> : null}
          {devices.isPending ? <LoadingRows variant="block" label="Loading devices…" /> : null}
          {devices.isError ? (
            <ErrorState title="Couldn't load devices." detail={devices.error.message} onRetry={() => void devices.refetch()} />
          ) : null}
          {devices.data && devices.data.length === 0 ? <EmptyState icon={MonitorSmartphone} title="No paired devices." /> : null}
          {devices.data && devices.data.length > 0 ? (
            <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
              {devices.data.map((device) => (
                <li key={device.id} className="flex items-center gap-3 px-4 py-3">
                  <MonitorSmartphone size={16} strokeWidth={1.75} aria-hidden="true" className="shrink-0 text-fg-muted" />
                  <div className="grid min-w-0 flex-1 gap-0.5">
                    <span className="text-sm font-medium text-fg">{device.name}</span>
                    <span className="text-small text-fg-muted">
                      Paired {formatTime(device.created_at)}
                      {device.last_seen_at ? `, last seen ${formatTime(device.last_seen_at)}` : ""}
                    </span>
                  </div>
                  <Button size="sm" variant="danger" onClick={() => void revoke(device.id)}>
                    Revoke
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
        </section> : null}
      </div>

      <Dialog
        title={editing ? `Edit ${editing.email}` : "Add an account"}
        open={adding || editing !== null}
        size="lg"
        onClose={() => {
          setAdding(false);
          setEditing(null);
        }}
      >
        <AccountForm
          key={`${editing?.id ?? "new"}-${receivingFirst}`}
          account={editing ?? undefined}
          startWithReceiving={receivingFirst}
          onSaved={() => {
            setAdding(false);
            setEditing(null);
            toast("Account saved.", "success");
          }}
          onCancel={() => {
            setAdding(false);
            setEditing(null);
          }}
        />
      </Dialog>

      <Dialog
        title={`Remove ${removing?.email ?? "account"}?`}
        open={removing !== null}
        onClose={() => setRemoving(null)}
        size="sm"
        initialFocusRef={cancelRemoveRef}
        footer={
          <>
            <Button variant="danger-solid" onClick={() => void remove()}>
              Remove
            </Button>
            <Button ref={cancelRemoveRef} onClick={() => setRemoving(null)}>
              Cancel
            </Button>
          </>
        }
      >
        <p className="text-sm text-fg">
          This removes the account, its passwords and its cached mail from this app. Sent history stays. Nothing changes on any
          mail server.
        </p>
      </Dialog>
    </div>
  );
}
