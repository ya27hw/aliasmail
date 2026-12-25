import { useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { KeyRound, PlugZap, RefreshCw, Search } from "lucide-react";
import { api } from "../api/endpoints";
import { keys, useAliasesQuery, useSettingsQuery } from "../api/queries";
import { matches } from "../app/search";
import { formatTime } from "../lib/format";
import { paginate } from "../lib/paging";
import { Banner, Button, EmptyState, ErrorState, Field, Input, LoadingRows, Pill, Spinner, Switch } from "../components/ui";

// Aliases are listed twelve to a page, so a long list stays easy to scan.
const PAGE_SIZE = 12;

export function AliasesPage() {
  const settings = useSettingsQuery();
  const aliases = useAliasesQuery();
  const queryClient = useQueryClient();
  const [replacing, setReplacing] = useState(false);
  const [keyText, setKeyText] = useState("");
  const [check, setCheck] = useState<{ ok: boolean; text: string } | null>(null);
  const [sync, setSync] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [togglingId, setTogglingId] = useState<number | null>(null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [copied, setCopied] = useState("");

  const filtered = (aliases.data ?? []).filter((alias) => matches(query, alias.email));
  const view = paginate(filtered, page, PAGE_SIZE);

  const copyAlias = async (email: string) => {
    try {
      if (!navigator.clipboard) throw new Error("Clipboard unavailable");
      await navigator.clipboard.writeText(email);
      setCopied(email);
    } catch {
      setCopied("error");
    }
  };

  const toggleAlias = async (aliasId: number, currentEnabled: boolean) => {
    setTogglingId(aliasId);
    try {
      await api.patchAlias(aliasId, !currentEnabled);
      await queryClient.invalidateQueries({ queryKey: keys.aliases });
    } catch (caught) {
      setSync({ ok: false, text: caught instanceof Error ? caught.message : "Couldn't update alias." });
    } finally {
      setTogglingId(null);
    }
  };

  const saveKey = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setCheck(null);
    try {
      await api.putSecret("sl_api_key", keyText);
      setKeyText("");
      setReplacing(false);
      void queryClient.invalidateQueries({ queryKey: keys.settings });
      setCheck({ ok: true, text: "The new key is saved." });
      void syncNow();
    } catch (caught) {
      setCheck({ ok: false, text: caught instanceof Error ? caught.message : "The key was not saved." });
    } finally {
      setBusy(false);
    }
  };

  const checkKey = async () => {
    setChecking(true);
    try {
      const result = await api.testSimpleLogin();
      setCheck({ ok: result.ok, text: result.detail });
    } catch (caught) {
      setCheck({ ok: false, text: caught instanceof Error ? caught.message : "The check did not finish." });
    } finally {
      setChecking(false);
    }
  };

  const syncNow = async () => {
    setBusy(true);
    setSync(null);
    try {
      const result = await api.syncAliases();
      void queryClient.invalidateQueries({ queryKey: keys.aliases });
      setSync({ ok: true, text: `Synced ${result.synced} aliases. ${result.disabled} turned off on SimpleLogin.` });
    } catch (caught) {
      setSync({ ok: false, text: caught instanceof Error ? caught.message : "The sync did not finish. Nothing was sent." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full min-h-0 overflow-y-auto">
      <div className="mx-auto grid w-full max-w-[880px] gap-8 px-4 py-6 lg:px-8 lg:py-8">
        <div className="grid gap-1">
          <h2 className="text-xl font-semibold text-fg">Aliases</h2>
          <p className="text-small text-fg-muted">Choose which synced aliases appear in Send as.</p>
        </div>

        <section aria-labelledby="alias-title" className="grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 id="alias-title" className="text-base font-semibold text-fg">
              Your aliases
            </h3>
            <Button variant="primary" size="sm" icon={busy ? undefined : RefreshCw} disabled={busy} onClick={() => void syncNow()}>
              {busy ? (
                <>
                  <Spinner />
                  Sync now
                </>
              ) : (
                "Sync now"
              )}
            </Button>
          </div>
          {sync ? <Banner tone={sync.ok ? "success" : "error"}>{sync.text}</Banner> : null}
          {aliases.isPending ? <LoadingRows variant="block" label="Loading aliases…" /> : null}
          {aliases.isError ? (
            <ErrorState title="Couldn't load aliases." detail={aliases.error.message} onRetry={() => void aliases.refetch()} />
          ) : null}
          {aliases.data && aliases.data.length === 0 ? (
            <EmptyState title="No aliases yet." description="Sync now to load them from SimpleLogin." />
          ) : null}
          {aliases.data && aliases.data.length > 0 ? (
            <Input
              type="search"
              aria-label="Search aliases"
              placeholder="Search aliases"
              leadingIcon={Search}
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
              className="[&::-webkit-search-cancel-button]:appearance-none"
            />
          ) : null}
          {aliases.data && aliases.data.length > 0 && filtered.length === 0 ? (
            <EmptyState icon={Search} title="No aliases match your search." />
          ) : null}
          {filtered.length > 0 ? (
            <div className="overflow-hidden rounded-lg border border-line bg-surface">
              <table className="w-full text-left text-sm">
                <thead className="bg-surface-muted">
                  <tr>
                    <th scope="col" className="h-10 px-4 text-left text-small font-semibold text-fg-muted">
                      Alias
                    </th>
                    <th scope="col" className="h-10 px-4 text-left text-small font-semibold text-fg-muted">
                      Offered in Send as
                    </th>
                    <th scope="col" className="h-10 px-4 text-left text-small font-semibold text-fg-muted max-md:hidden">
                      Last synced
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {view.items.map((alias) => (
                    <tr key={alias.sl_alias_id} className="border-t border-line">
                      <td className="px-4 py-3 font-medium break-all text-fg">
                        {alias.email}
                        <button type="button" className="ml-2 text-small font-medium text-accent-text hover:underline" onClick={() => void copyAlias(alias.email)} aria-label={`Copy ${alias.email}`}>Copy</button>
                        {copied === alias.email ? <span role="status" className="ml-2 text-small text-fg-muted">Copied</span> : null}
                        <span className="block text-small font-normal text-fg-muted md:hidden">{formatTime(alias.synced_at)}</span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <Switch
                            checked={alias.enabled}
                            disabled={togglingId === alias.sl_alias_id}
                            onChange={() => void toggleAlias(alias.sl_alias_id, alias.enabled)}
                            label={`Offer ${alias.email} in Send as`}
                            id={`alias-toggle-${alias.sl_alias_id}`}
                          />
                          <span className="text-small text-fg-muted">
                            {alias.enabled ? "Offered" : "Hidden"}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-small text-fg-muted tabular-nums max-md:hidden">{formatTime(alias.synced_at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {view.pages > 1 ? (
            <nav aria-label="Alias pages" className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-small text-fg-muted tabular-nums">
                Showing {view.from}–{view.to} of {view.total}
              </p>
              <div className="flex items-center gap-2">
                <Button size="sm" disabled={view.page <= 1} onClick={() => setPage(view.page - 1)}>
                  Previous
                </Button>
                <span className="text-small text-fg-muted tabular-nums">
                  Page {view.page} of {view.pages}
                </span>
                <Button size="sm" disabled={view.page >= view.pages} onClick={() => setPage(view.page + 1)}>
                  Next
                </Button>
              </div>
            </nav>
          ) : null}
          <p className="text-small text-fg-muted">Aliases refresh by themselves when the app opens. Sync now updates them straight away.</p>
          <p className="text-small text-fg-muted">The switch only controls whether an alias is offered in this app. Sync refreshes its status from SimpleLogin; this app never deletes an alias.</p>
          {copied === "error" ? <Banner tone="error">Could not copy the alias.</Banner> : null}
        </section>
        <details open={!settings.data?.sl_api_key_set} className="rounded-lg border border-line bg-surface">
          <summary className="cursor-pointer p-4 text-sm font-semibold text-fg">SimpleLogin connection {settings.data?.sl_api_key_set ? "· Key saved" : "· Set up key"}</summary>
        <section aria-labelledby="key-title" className="grid gap-4 rounded-lg p-5 pt-0">
          <h3 id="key-title" className="flex items-center gap-2 text-base font-semibold text-fg">
            <KeyRound size={16} strokeWidth={1.75} aria-hidden="true" className="text-fg-muted" />
            API key
          </h3>
          {settings.isPending ? <LoadingRows variant="block" label="Loading…" /> : null}
          {settings.data ? (
            <div className="flex flex-wrap items-center gap-2 text-sm text-fg">
              <span>{settings.data.sl_api_key_set ? "A key is saved. It is never shown." : "No key is saved yet."}</span>
              <Pill tone={settings.data.sl_api_key_set ? "ok" : "warning"}>{settings.data.sl_api_key_set ? "Saved" : "Not set"}</Pill>
            </div>
          ) : null}
          {check ? <Banner tone={check.ok ? "success" : "error"}>{check.text}</Banner> : null}
          {replacing ? (
            <form onSubmit={saveKey} className="grid max-w-[420px] gap-3">
              <Field label="New SimpleLogin API key">
                <Input type="password" autoComplete="off" spellCheck={false} value={keyText} onChange={(event) => setKeyText(event.target.value)} />
              </Field>
              <div className="flex gap-2">
                <Button variant="primary" type="submit" disabled={busy || keyText.trim() === ""}>
                  Save key
                </Button>
                <Button variant="ghost" onClick={() => setReplacing(false)}>
                  Cancel
                </Button>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap gap-2">
              <Button icon={checking ? undefined : PlugZap} disabled={busy || checking} onClick={() => void checkKey()}>
                {checking ? <Spinner /> : null}
                Check connection
              </Button>
              <Button onClick={() => setReplacing(true)}>Replace key</Button>
            </div>
          )}
        </section>
        </details>

      </div>
    </div>
  );
}
