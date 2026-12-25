import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { Inbox, Send } from "lucide-react";
import { isTauri } from "../api/client";
import { api } from "../api/endpoints";
import { keys } from "../api/queries";
import type { Account, AccountBody, Tls } from "../api/types";
import { Banner, Button, Checkbox, Field, Input, Listbox, Segmented, Spinner } from "../components/ui";
import {
  fillHint,
  loginFor,
  PROVIDER_OPTIONS,
  providerById,
  providerForAddress,
  serversFor,
  serversOfProvider,
} from "../lib/mailServers";

type Form = {
  providerId: string;
  email: string;
  fromName: string;
  tls: Tls;
  host: string;
  port: string;
  smtpUser: string;
  smtpPassword: string;
  imapOn: boolean;
  imapHost: string;
  imapPort: string;
  imapSecurity: Tls;
  imapLogin: "same" | "own";
  imapUser: string;
  imapPassword: string;
};

type Status = { tone: "success" | "error" | "warning" | "info"; text: string } | null;

const SMTP_PORTS: Record<Tls, string> = { starttls: "587", ssl: "465", none: "25" };
const IMAP_PORTS: Record<Tls, string> = { ssl: "993", starttls: "143", none: "143" };

function initialForm(account?: Account, startWithReceiving = false): Form {
  if (!account) {
    return {
      providerId: "",
      email: "",
      fromName: "",
      tls: "starttls",
      host: "",
      port: SMTP_PORTS.starttls,
      smtpUser: "",
      smtpPassword: "",
      imapOn: true,
      imapHost: "",
      imapPort: IMAP_PORTS.ssl,
      imapSecurity: "ssl",
      imapLogin: "same",
      imapUser: "",
      imapPassword: "",
    };
  }
  // Turning receiving on for an account that never had it fills in the servers its address suggests.
  const guess = startWithReceiving && !account.imap.host ? serversFor(account.email) : null;
  return {
    providerId: providerForAddress(account.email)?.id ?? "",
    email: account.email,
    fromName: account.from_name,
    tls: account.smtp.tls,
    host: account.smtp.host,
    port: String(account.smtp.port),
    smtpUser: account.smtp.username,
    smtpPassword: "",
    imapOn: account.imap.enabled || startWithReceiving,
    imapHost: guess?.imap.host ?? account.imap.host,
    imapPort: String(guess?.imap.port ?? account.imap.port),
    imapSecurity: guess?.imap.security ?? account.imap.security,
    imapLogin: account.imap.login,
    imapUser: account.imap.username,
    imapPassword: "",
  };
}

// The sign-in name follows the address while it is still the one the form filled in. A name the owner typed stays.
function nameFollowing(form: Form, email: string): string {
  const login = providerById(form.providerId)?.login ?? "address";
  const filledFrom = loginFor(form.email, login);
  return form.smtpUser === "" || form.smtpUser === filledFrom ? loginFor(email, login) : form.smtpUser;
}

function bodyOf(form: Form): AccountBody {
  return {
    email: form.email.trim(),
    from_name: form.fromName.trim(),
    smtp: { host: form.host.trim(), port: Number(form.port), tls: form.tls, username: form.smtpUser.trim() },
    imap: {
      enabled: form.imapOn,
      host: form.imapHost.trim(),
      port: Number(form.imapPort),
      security: form.imapSecurity,
      login: form.imapLogin,
      username: form.imapLogin === "own" ? form.imapUser.trim() : "",
    },
  };
}

function problem(form: Form): string | null {
  if (!/^[^\s@]+@[^\s@]+$/.test(form.email.trim())) return "Enter the address this account sends from.";
  if (!form.host.trim()) return "Enter the SMTP host.";
  if (!Number.isInteger(Number(form.port)) || Number(form.port) < 1 || Number(form.port) > 65535) {
    return "The SMTP port must be a number from 1 to 65535.";
  }
  if (form.imapOn) {
    if (isTauri() && form.imapSecurity === "none") return "Choose SSL/TLS or STARTTLS for receiving.";
    if (!form.imapHost.trim()) return "Enter the IMAP host, or turn off Show replies in the Inbox.";
    if (!Number.isInteger(Number(form.imapPort)) || Number(form.imapPort) < 1 || Number(form.imapPort) > 65535) {
      return "The IMAP port must be a number from 1 to 65535.";
    }
  }
  return null;
}

export function AccountForm({
  account,
  onSaved,
  onCancel,
  startWithReceiving = false,
  quickSetup = false,
}: {
  account?: Account;
  onSaved: (account: Account) => void;
  onCancel?: () => void;
  startWithReceiving?: boolean;
  quickSetup?: boolean;
}) {
  const queryClient = useQueryClient();
  const [advanced, setAdvanced] = useState(!quickSetup);
  const [form, setForm] = useState<Form>(() => initialForm(account, startWithReceiving));
  const [saved, setSaved] = useState<Account | undefined>(account);
  const [status, setStatus] = useState<Status>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState<"smtp" | "imap" | null>(null);

  const update = <K extends keyof Form>(key: K, value: Form[K]) => setForm((current) => ({ ...current, [key]: value }));

  // A new account's servers follow its address until a server or login field is typed in by hand, or a provider is
  // chosen. An existing account keeps its servers when its address changes.
  const [serversLocked, setServersLocked] = useState<boolean>(Boolean(account));
  const editServers = (patch: Partial<Form>) => {
    setServersLocked(true);
    setForm((current) => ({ ...current, ...patch }));
  };
  const changeAddress = (email: string) => {
    setForm((current) => {
      const next = { ...current, email, smtpPassword: quickSetup && email !== current.email ? "" : current.smtpPassword, smtpUser: nameFollowing(current, email) };
      const servers = serversLocked ? null : serversFor(email);
      if (!servers) return next;
      return {
        ...next,
        providerId: servers.providerId,
        tls: servers.smtp.tls,
        host: servers.smtp.host,
        port: String(servers.smtp.port),
        smtpUser: loginFor(email, servers.login),
        imapHost: servers.imap.host,
        imapPort: String(servers.imap.port),
        imapSecurity: servers.imap.security,
      };
    });
  };
  const detected = serversLocked ? null : serversFor(form.email);

  // Choosing a provider fills in its servers and locks them, so a later change of address does not overwrite them.
  const chooseProvider = (id: string) => {
    if (id !== "other") setServersLocked(true);
    setForm((current) => {
      const provider = providerById(id);
      if (!provider || id === "other") return { ...current, providerId: id };
      const servers = serversOfProvider(provider);
      return {
        ...current,
        providerId: id,
        tls: servers.smtp.tls,
        host: servers.smtp.host,
        port: String(servers.smtp.port),
        smtpUser: loginFor(current.email, servers.login),
        imapHost: servers.imap.host,
        imapPort: String(servers.imap.port),
        imapSecurity: servers.imap.security,
      };
    });
  };
  const providerNote = providerById(form.providerId)?.note ?? "";

  const changeMethod = (tls: Tls) => editServers({ tls, port: SMTP_PORTS[tls] });
  const changeImapSecurity = (security: Tls) => editServers({ imapSecurity: security, imapPort: IMAP_PORTS[security] });

  // Writes the account, then any passwords that were typed. A blank password keeps the stored one.
  const persist = async (): Promise<Account> => {
    const body = bodyOf(form);
    const result = saved ? await api.updateAccount(saved.id, body) : await api.createAccount(body);
    setSaved(result);
    if (form.smtpPassword) await api.putSecret(`account_${result.id}_smtp_password`, form.smtpPassword);
    if (form.imapOn && form.imapLogin === "own" && form.imapPassword) {
      await api.putSecret(`account_${result.id}_imap_password`, form.imapPassword);
    }
    void queryClient.invalidateQueries({ queryKey: keys.accounts });
    return result;
  };

  const runTest = async (kind: "smtp" | "imap") => {
    const issue = problem(form);
    if (issue) {
      setStatus({ tone: "error", text: issue });
      return;
    }
    if (kind === "imap" && !form.imapOn) {
      setStatus({ tone: "info", text: "Turn on Show replies in the Inbox to test receiving." });
      return;
    }
    setBusy(true);
    setTesting(kind);
    setStatus(null);
    try {
      const account = await persist();
      if (kind === "smtp") {
        const result = await api.testSmtp(account.id);
        setStatus({ tone: result.ok ? "success" : "error", text: result.warning ? `${result.detail} ${result.warning}` : result.detail });
      } else {
        const result = await api.testImap(account.id);
        setStatus({
          tone: result.ok ? "success" : "error",
          text: result.warning ? `${result.detail} ${result.warning}` : result.detail,
        });
      }
      void queryClient.invalidateQueries({ queryKey: keys.accounts });
    } catch (caught) {
      setStatus({ tone: "error", text: caught instanceof Error ? caught.message : "The test did not finish." });
    } finally {
      setBusy(false);
      setTesting(null);
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!advanced && detected?.source !== "provider") {
      setAdvanced(true);
      return;
    }
    const issue = problem(form);
    if (issue) {
      setError(issue);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const account = await persist();
      if (!advanced) {
        const sending = await api.testSmtp(account.id);
        if (!sending.ok) {
          setError(`Could not connect for sending. ${sending.detail} Check your password or edit server settings.`);
          return;
        }
        if (form.imapOn) {
          const receiving = await api.testImap(account.id);
          if (!receiving.ok) {
            setError(`Sending works. ${receiving.detail} Edit server settings or turn off replies to continue.`);
            return;
          }
        }
      }
      onSaved(account);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not finish connecting. Check the account details and try again.");
    } finally {
      setBusy(false);
    }
  };

  if (!advanced) {
    const known = detected?.source === "provider";
    return (
      <form onSubmit={submit} className="grid min-w-0 gap-4">
        <fieldset className="grid min-w-0 grid-cols-1 gap-3" disabled={busy}>
          <Field label="Address this account sends from">
            <Input type="email" autoComplete="email" required autoFocus placeholder="you@example.org"
              value={form.email} onChange={(event) => changeAddress(event.target.value)} />
          </Field>
          {known ? (
            <>
              <div className="rounded-2xl bg-surface-muted px-4 py-2 text-small text-fg-muted">
                <p className="font-medium text-fg">{providerById(form.providerId)?.label} settings found</p>
                <p className="break-words">{form.host}{form.imapOn ? ` · ${form.imapHost}` : ""}</p>
                {providerNote && <p className="mt-1">{providerNote}</p>}
              </div>
              <Field label="Mailbox or app password" hint="An app password is a separate password you create for AliasMail in your email account’s security settings.">
                <Input type="password" autoComplete="off" required value={form.smtpPassword}
                  onChange={(event) => update("smtpPassword", event.target.value)} />
              </Field>
              <Checkbox label="Show replies in the Inbox" checked={form.imapOn} onChange={(checked) => update("imapOn", checked)} />
            </>
          ) : detected ? (
            <p className="text-small text-fg-muted">{detected.source === "manual" ? detected.note : "We couldn’t confirm your provider. Check the sending and receiving addresses with your email provider before entering a password."}</p>
          ) : null}
          {error && <Banner tone="error">{error}</Banner>}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" variant="primary" disabled={busy || !detected}>
              {busy ? "Checking mailbox…" : known ? "Connect mailbox" : "Review server settings"}
            </Button>
            {(!detected || known) && <Button variant="ghost" onClick={() => setAdvanced(true)}>Manual setup</Button>}
          </div>
          {known && <p className="text-small text-fg-muted">Connecting saves your settings and checks the connection without sending a message.</p>}
        </fieldset>
      </form>
    );
  }

  const sameLogin = form.imapLogin === "same";

  return (
    <form onSubmit={submit} className="grid gap-6">
      {quickSetup && <p className="text-small text-fg-muted">SMTP sends mail. IMAP receives replies. Your email provider can give you the server names and ports below.</p>}
      <div className="grid gap-2 md:max-w-[420px]">
        <Listbox
          label="Provider"
          value={form.providerId || undefined}
          options={PROVIDER_OPTIONS}
          onChange={chooseProvider}
          placeholder="Choose a provider"
        />
        {providerNote ? <p className="text-small text-fg-muted">{providerNote}</p> : null}
      </div>
      <div className="grid gap-8 md:grid-cols-2">
        <fieldset className="grid content-start gap-4">
          <legend className="mb-1 text-small font-semibold tracking-[0.04em] text-fg-muted uppercase">Sending (SMTP)</legend>
          <Field label="Address this account sends from" hint={detected ? fillHint(detected) : undefined}>
            <Input type="email" value={form.email} onChange={(event) => changeAddress(event.target.value)} />
          </Field>
          <Field label="Name shown to recipients (optional)">
            <Input value={form.fromName} onChange={(event) => update("fromName", event.target.value)} />
          </Field>
          <div className="grid gap-1.5">
            <span className="text-sm font-medium text-fg">Method</span>
            <Segmented
              block
              label="Sending method"
              value={form.tls}
              onChange={changeMethod}
              options={[
                { value: "starttls", label: "STARTTLS (587)" },
                { value: "ssl", label: "SSL/TLS (465)" },
                { value: "none", label: "None (plain)" },
              ]}
            />
          </div>
          {form.tls === "none" ? (
            <Banner tone="warning">Plain SMTP: the login and the mail travel unencrypted to this host.</Banner>
          ) : null}
          <div className="grid grid-cols-[1fr_96px] gap-3">
            <Field label="SMTP host">
              <Input value={form.host} onChange={(event) => editServers({ host: event.target.value })} />
            </Field>
            <Field label="SMTP port">
              <Input inputMode="numeric" value={form.port} onChange={(event) => editServers({ port: event.target.value })} />
            </Field>
          </div>
          <Field label="SMTP username (optional)">
            <Input value={form.smtpUser} onChange={(event) => editServers({ smtpUser: event.target.value })} />
          </Field>
          <Field
            label="SMTP password (optional)"
            hint={
              saved?.smtp_password_set
                ? "A password is stored. Leave blank to keep it."
                : saved?.smtp.username
                  ? "Not stored. Type it again to send and test."
                  : undefined
            }
          >
            <Input
              type="password"
              autoComplete="off"
              value={form.smtpPassword}
              onChange={(event) => update("smtpPassword", event.target.value)}
            />
          </Field>
        </fieldset>

        <fieldset className="grid content-start gap-4">
          <legend className="mb-1 text-small font-semibold tracking-[0.04em] text-fg-muted uppercase">Receiving (IMAP)</legend>
          <Checkbox label="Show replies in the Inbox" checked={form.imapOn} onChange={(checked) => update("imapOn", checked)} />
          {form.imapOn ? (
            <>
              <div className="grid gap-1.5">
                <span className="text-sm font-medium text-fg">Security</span>
                <Segmented
                  block
                  label="Receiving security"
                  value={form.imapSecurity}
                  onChange={changeImapSecurity}
                  options={[
                    { value: "ssl", label: "SSL/TLS" },
                    { value: "starttls", label: "STARTTLS" },
                    ...(!isTauri() ? [{ value: "none" as const, label: "None (plain)" }] : []),
                  ]}
                />
              </div>
              {form.imapSecurity === "none" ? (
                <Banner tone="warning">Plain IMAP: the login and the mail travel unencrypted to this host.</Banner>
              ) : null}
              <div className="grid grid-cols-[1fr_96px] gap-3">
                <Field label="IMAP host">
                  <Input value={form.imapHost} onChange={(event) => editServers({ imapHost: event.target.value })} />
                </Field>
                <Field label="IMAP port">
                  <Input inputMode="numeric" value={form.imapPort} onChange={(event) => editServers({ imapPort: event.target.value })} />
                </Field>
              </div>
              <div className="grid gap-1.5">
                <span className="text-sm font-medium text-fg">Login</span>
                <Segmented
                  block
                  label="IMAP login"
                  value={form.imapLogin}
                  onChange={(login) => update("imapLogin", login)}
                  options={[
                    { value: "same", label: "Same as sending" },
                    { value: "own", label: "Its own" },
                  ]}
                />
              </div>
              <Field label="IMAP username">
                <Input
                  value={sameLogin ? form.smtpUser : form.imapUser}
                  disabled={sameLogin}
                  onChange={(event) => update("imapUser", event.target.value)}
                />
              </Field>
              <Field
                label="IMAP password"
                hint={
                  saved && !sameLogin && !saved.imap_password_set && saved.imap.username
                    ? "Not stored. Type it again to check mail."
                    : undefined
                }
              >
                <Input
                  type="password"
                  autoComplete="off"
                  value={sameLogin ? "" : form.imapPassword}
                  disabled={sameLogin}
                  placeholder={sameLogin ? "Uses the sending password" : undefined}
                  onChange={(event) => update("imapPassword", event.target.value)}
                />
              </Field>
            </>
          ) : (
            <p className="text-small text-fg-muted">Receiving is off, so replies to this address won&apos;t reach the Inbox.</p>
          )}
        </fieldset>
      </div>

      <div className="mt-1 grid gap-3 border-t border-line pt-4">
        {error ? <Banner tone="error">{error}</Banner> : null}
        {status ? <Banner tone={status.tone}>{status.text}</Banner> : null}
        <p className="text-small text-fg-muted">Testing saves the current account details first, then checks the connection.</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button icon={testing === "smtp" ? undefined : Send} disabled={busy} onClick={() => void runTest("smtp")}>
            {testing === "smtp" ? <Spinner /> : null}
            Test sending
          </Button>
          <Button icon={testing === "imap" ? undefined : Inbox} disabled={busy || !form.imapOn} onClick={() => void runTest("imap")}>
            {testing === "imap" ? <Spinner /> : null}
            Test receiving
          </Button>
          {onCancel ? (
            <Button variant="ghost" className="ml-auto" onClick={onCancel} disabled={busy}>
              Cancel
            </Button>
          ) : null}
          <Button variant="primary" type="submit" className={onCancel ? "" : "ml-auto"} disabled={busy}>
            {account ? "Save account" : "Add account"}
          </Button>
        </div>
      </div>
    </form>
  );
}

export { SMTP_PORTS, IMAP_PORTS };
