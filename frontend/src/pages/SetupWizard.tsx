import { ImportAccounts } from "../components/AccountTransfer";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Check, ChevronRight, Mail } from "lucide-react";
import { api } from "../api/endpoints";
import { isTauri } from "../api/client";
import { keys, useAccountsQuery, useSettingsQuery } from "../api/queries";
import { Banner, Button, Field, Input, LoadingRows, Spinner } from "../components/ui";
import { AccountForm } from "./AccountForm";

type Step = "key" | "account" | "sync";

const STEPS: { id: Step; label: string }[] = [
  { id: "key", label: "API key" },
  { id: "account", label: "Mailbox" },
  { id: "sync", label: "Aliases" },
];

export function SetupWizard({ onDone }: { onDone: () => void }) {
  const settings = useSettingsQuery();
  const accounts = useAccountsQuery();
  const queryClient = useQueryClient();
  const [step, setStep] = useState<Step | null>(null);
  const [importing, setImporting] = useState(false);
  const [keyText, setKeyText] = useState("");
  const [baseUrl, setBaseUrl] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const autoFinished = useRef(false);

  const settingsData = settings.data;
  const accountsData = accounts.data;

  // Once the key and an account exist, setup finishes by itself: aliases sync and the Inbox opens.
  const readyToFinish =
    step === "sync" || (step === null && settingsData?.sl_api_key_set === true && (accountsData?.length ?? 0) > 0);

  const finish = async () => {
    setBusy(true);
    setError("");
    setStatus("");
    try {
      const result = await api.syncAliases();
      void queryClient.invalidateQueries({ queryKey: keys.aliases });
      void queryClient.invalidateQueries({ queryKey: keys.settings });
      void queryClient.invalidateQueries({ queryKey: keys.accounts });
      setStatus(`Synced ${result.synced} aliases.`);
      onDone();
      window.location.hash = "#/inbox";
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The aliases were not synced. Nothing was sent.");
    } finally {
      setBusy(false);
    }
  };

  useEffect(() => {
    if (readyToFinish && !autoFinished.current) {
      autoFinished.current = true;
      void finish();
    }
  }, [readyToFinish]);

  if (importing) return <ImportAccounts onCancel={() => setImporting(false)} />;

  if (!settingsData || !accountsData) {
    return (
      <div className="min-h-dvh bg-canvas">
        <LoadingRows label="Loading setup…" />
      </div>
    );
  }

  const current: Step = step ?? (!settingsData.sl_api_key_set ? "key" : accountsData.length === 0 ? "account" : "sync");
  const stepNumber = current === "key" ? 1 : current === "account" ? 2 : 3;

  const replaceKey = () => {
    autoFinished.current = false;
    setStatus("");
    setError("");
    setKeyText("");
    setStep("key");
  };

  const saveKey = async (event: FormEvent) => {
    event.preventDefault();
    setStep("key");
    setBusy(true);
    setError("");
    setStatus("");
    try {
      await api.putSecret("sl_api_key", keyText.trim());
      const result = await api.testSimpleLogin();
      if (!result.ok) {
        setError(`${result.detail} The key is saved, so you can replace it and check again.`);
        return;
      }
      setKeyText("");
      setStatus(result.detail);
      autoFinished.current = false;
      void queryClient.invalidateQueries({ queryKey: keys.settings });
      setStep(accountsData.length === 0 ? "account" : "sync");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The key was not saved.");
    } finally {
      setBusy(false);
    }
  };

  const saveBaseUrl = async () => {
    setBusy(true);
    setError("");
    try {
      const updated = await api.saveSettings({ sl_base_url: baseUrl ?? settingsData.sl_base_url });
      void queryClient.invalidateQueries({ queryKey: keys.settings });
      setStatus(
        settingsData.sl_api_key_set && !updated.sl_api_key_set
          ? "SimpleLogin address saved. The saved key was cleared, so enter it again."
          : "SimpleLogin address saved.",
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The address was not saved.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-dvh bg-canvas px-3 py-4">
      <div className="mx-auto mb-3 flex w-full max-w-[880px] items-center justify-center gap-2.5">
        <span aria-hidden="true" className="grid size-7 place-items-center rounded-md bg-accent text-accent-fg">
          <Mail size={16} strokeWidth={1.75} aria-hidden="true" />
        </span>
        <span className="text-sm font-semibold text-fg">AliasMail</span>
      </div>
      <section
        className={`mx-auto grid w-full grid-cols-1 gap-3 rounded-[24px] bg-surface p-5 shadow-e2 sm:px-7 ${current === "account" ? "max-w-[880px] has-[form>fieldset:only-child]:max-w-[600px]" : "max-w-[560px]"}` }
        aria-labelledby="setup-title"
      >
        <div className="flex flex-wrap items-center justify-between gap-1">
          <h1 id="setup-title" className="text-xl font-semibold tracking-tight text-fg">
            Set up AliasMail
          </h1>
          <p className="text-small text-fg-muted">Step {stepNumber} of 3</p>
        </div>

        {isTauri() && current === "key" && !settingsData.sl_api_key_set && !accountsData.length && (
          <Button disabled={busy} onClick={() => setImporting(true)}>Import from desktop</Button>
        )}
        <ol aria-label="Setup steps" className="grid grid-cols-3 gap-2 rounded-2xl bg-surface-muted px-3 py-2">
          {STEPS.map((item, index) => {
            const isCurrent = index === stepNumber - 1;
            const done = index < stepNumber - 1;
            return (
              <li key={item.id} aria-current={isCurrent ? "step" : undefined} className="flex items-center gap-2 max-sm:flex-col max-sm:gap-1">
                <span
                  className={`grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold ${
                    isCurrent
                      ? "bg-accent text-accent-fg"
                      : done
                        ? "bg-success-subtle text-success"
                        : "border border-line-strong text-fg-muted"
                  }`}
                >
                  {done ? <Check size={14} strokeWidth={2} aria-hidden="true" /> : index + 1}
                </span>
                <span className={`text-small max-sm:text-xs ${isCurrent ? "font-semibold text-fg" : "text-fg-muted"}`}>
                  {item.label}
                </span>
              </li>
            );
          })}
        </ol>

        {error ? <Banner tone="error">{error}</Banner> : null}
        {status ? <p role="status" className="break-words text-small font-medium text-success">{status}</p> : null}

        {current === "key" ? (
          <form onSubmit={saveKey} className="grid min-w-0 gap-4">
            <h2 className="text-base font-semibold text-fg">Connect SimpleLogin</h2>
            <p className="text-sm text-fg-muted">
              An alias is an address you share instead of your personal email. Your API key lets AliasMail connect to SimpleLogin and manage your aliases.
            </p>
            <details className="rounded-xl bg-surface-muted px-3 text-sm">
              <summary className="cursor-pointer py-3 font-medium text-accent-text">Where do I find my key?</summary>
              <ol className="mb-3 list-decimal space-y-1 pl-5">
                <li>Sign in to SimpleLogin in your browser and open <strong>API Keys</strong>.</li>
                <li>Create a key named <strong>AliasMail</strong>. Copy it and paste it below.</li>
              </ol>
              <p className="pb-3 text-small text-fg-muted">Never share this key or paste it into an AI chat. AliasMail stores it encrypted {isTauri() ? "on this device" : "on this server"}.</p>
            </details>
            <Field label="SimpleLogin API key">
              <Input
                autoFocus={!isTauri()}
                placeholder="Paste your API key"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={keyText}
                onChange={(event) => setKeyText(event.target.value)}
              />
            </Field>
            <p className="text-small text-fg-muted">Next you’ll need your mailbox address and the app password from your email provider.</p>
            <div>
              <Button variant="primary" type="submit" disabled={busy || keyText.trim() === "" || (baseUrl !== null && baseUrl !== settingsData.sl_base_url)}>
                {busy ? "Checking key…" : "Save and check"}
              </Button>
            </div>
          </form>
        ) : null}

        {current === "account" ? (
          <div className="grid min-w-0 grid-cols-1 gap-2">
            <h2 className="text-base font-semibold text-fg">Connect your mailbox</h2>
            <p className="text-sm text-fg-muted">
              Enter the email address where SimpleLogin forwards your mail. Use your real mailbox here, even if you usually share an alias.
            </p>
            {accountsData.length === 0 && <Button variant="ghost" className="justify-self-start" disabled={busy} onClick={replaceKey}>Replace API key</Button>}
            <AccountForm quickSetup onSaved={() => setStep("sync")} />
          </div>
        ) : null}

        {current === "sync" ? (
          <div className="grid min-w-0 gap-4">
            <h2 className="text-base font-semibold text-fg">{error ? "Couldn’t load your aliases" : "Syncing your aliases"}</h2>
            <p className="text-sm text-fg-muted">
              The app reads your aliases from SimpleLogin and opens the Inbox by itself. It never deletes an alias.
            </p>
            {error ? (
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" disabled={busy} onClick={() => void finish()}>
                  Try again
                </Button>
                <Button disabled={busy} onClick={replaceKey}>Replace API key</Button>
              </div>
            ) : (
              <p className="flex items-center gap-2 text-sm text-fg">
                {busy ? <Spinner /> : null}
                {busy ? "Syncing your aliases…" : "Opening your Inbox…"}
              </p>
            )}
          </div>
        ) : null}

        <details className="group" hidden={current !== "key"}>
          <summary className="flex min-h-9 cursor-pointer list-none items-center gap-2 rounded-md px-1 text-sm font-medium text-fg-muted hover:text-fg max-md:min-h-11 [&::-webkit-details-marker]:hidden">
            <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" className="transition-transform duration-120 group-open:rotate-90" />
            Advanced
          </summary>
          <div className="mt-3 grid min-w-0 max-w-[420px] gap-3">
            {baseUrl !== null && baseUrl !== settingsData.sl_base_url && <Banner tone="warning">Save this address before checking your key. Only use a server you trust.</Banner>}
            <Field label="SimpleLogin address" hint="Leave this as it is unless you run your own SimpleLogin.">
              <Input type="url" value={baseUrl ?? settingsData.sl_base_url} onChange={(event) => setBaseUrl(event.target.value)} />
            </Field>
            <div>
              <Button disabled={busy} onClick={() => void saveBaseUrl()}>
                Save address
              </Button>
            </div>
          </div>
        </details>
      </section>
    </div>
  );
}
