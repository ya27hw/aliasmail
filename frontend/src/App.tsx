import { useEffect, useState, type ReactNode } from "react";
import { useAccountsQuery, useSettingsQuery } from "./api/queries";
import { AppShell } from "./app/AppShell";
import { ComposeProvider, useCompose } from "./app/compose";
import { SearchProvider } from "./app/search";
import { ComposeWindow } from "./components/ComposeWindow";
import { ErrorState, Spinner, ToastProvider } from "./components/ui";
import { applyPreferences, readPreferences } from "./lib/preferences";
import { AccountsPage } from "./pages/AccountsPage";
import { AliasesPage } from "./pages/AliasesPage";
import { DraftsPage } from "./pages/DraftsPage";
import { InboxPage } from "./pages/InboxPage";
import { LoginPage } from "./pages/LoginPage";
import { SentPage, NotSentPage } from "./pages/SendsPage";
import { SettingsPage } from "./pages/SettingsPage";
import { SetupWizard } from "./pages/SetupWizard";

const ROUTES = ["inbox", "drafts", "sent", "not-sent", "accounts", "simplelogin", "settings", "setup"] as const;

export function currentRoute(): string {
  const route = window.location.hash.replace(/^#\/?/, "");
  return (ROUTES as readonly string[]).includes(route) ? route : "inbox";
}

function useRoute(): string {
  const [route, setRoute] = useState(currentRoute);
  useEffect(() => {
    const onChange = () => setRoute(currentRoute());
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  return route;
}

function Authenticated() {
  const settings = useSettingsQuery();
  const accounts = useAccountsQuery();
  const route = useRoute();
  const { compose, closeCompose } = useCompose();
  // Decided once, when the app first loads. Creating the first account during setup must not end setup early.
  const [inSetup, setInSetup] = useState<boolean | null>(null);
  // The theme and text size follow the saved settings.
  const preferences = settings.data?.preferences;
  useEffect(() => applyPreferences(readPreferences(preferences)), [preferences]);
  const loaded = settings.data !== undefined && accounts.data !== undefined;
  const needsSetup =
    settings.data !== undefined && accounts.data !== undefined && (!settings.data.sl_api_key_set || accounts.data.length === 0);
  useEffect(() => {
    if (inSetup === null && loaded) setInSetup(needsSetup);
  }, [inSetup, loaded, needsSetup]);

  if (settings.isError || accounts.isError) {
    const failure = (settings.error ?? accounts.error) as Error;
    return (
      <div className="grid min-h-dvh place-items-center bg-canvas px-4">
        <ErrorState
          title="Couldn't reach the server."
          detail={`${failure.message} Nothing was changed.`}
          onRetry={() => {
            void settings.refetch();
            void accounts.refetch();
          }}
        />
      </div>
    );
  }

  if (settings.isPending || accounts.isPending || inSetup === null) {
    return (
      <div role="status" aria-live="polite" className="grid min-h-dvh place-items-center bg-canvas">
        <span className="sr-only">Loading…</span>
        <Spinner size={20} className="text-fg-muted" />
      </div>
    );
  }

  if (inSetup || route === "setup") {
    return <SetupWizard onDone={() => setInSetup(false)} />;
  }

  let page: ReactNode;
  switch (route) {
    case "drafts":
      page = <DraftsPage />;
      break;
    case "sent":
      page = <SentPage />;
      break;
    case "not-sent":
      page = <NotSentPage />;
      break;
    case "accounts":
      page = <AccountsPage />;
      break;
    case "simplelogin":
      page = <AliasesPage />;
      break;
    case "settings":
      page = <SettingsPage />;
      break;
    default:
      page = <InboxPage />;
  }

  return (
    <AppShell route={route}>
      {page}
      {compose ? <ComposeWindow key={compose.id} prefill={compose} onClose={closeCompose} /> : null}
    </AppShell>
  );
}

export default function App() {
  // Standalone personal mode defaults to signed-in so no admin token is required.
  const [signedIn, setSignedIn] = useState(true);

  useEffect(() => {
    const onSignedOut = () => setSignedIn(false);
    window.addEventListener("scm:signed-out", onSignedOut);
    return () => window.removeEventListener("scm:signed-out", onSignedOut);
  }, []);

  return (
    <ToastProvider>
      <ComposeProvider>
        <SearchProvider>
          {signedIn ? <Authenticated /> : <LoginPage onSignedIn={() => setSignedIn(true)} />}
        </SearchProvider>
      </ComposeProvider>
    </ToastProvider>
  );
}
