import { useState, type FormEvent } from "react";
import { Mail } from "lucide-react";
import { clearToken, setToken } from "../api/client";
import { api } from "../api/endpoints";
import { Banner, Button, Field, Input, Spinner } from "../components/ui";

export function LoginPage({ onSignedIn }: { onSignedIn: () => void }) {
  const [token, setTokenText] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    setToken(token.trim());
    try {
      await api.session();
      onSignedIn();
    } catch {
      clearToken();
      setError("That token didn't work. Check it and try again. Nothing was changed.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="grid min-h-dvh place-items-center bg-canvas px-4 py-10">
      <div className="grid w-full max-w-[400px] justify-items-stretch gap-6">
        <div className="flex items-center justify-center gap-2.5">
          <span aria-hidden="true" className="grid size-7 place-items-center rounded-md bg-accent text-accent-fg">
            <Mail size={16} strokeWidth={1.75} aria-hidden="true" />
          </span>
          <span className="text-sm font-semibold text-fg">AliasMail</span>
        </div>
        <form
          onSubmit={submit}
          className="grid w-full gap-5 rounded-xl border border-line bg-surface p-6 shadow-e1 md:p-8"
        >
          <h1 className="text-2xl font-semibold text-fg">Sign in</h1>
          <p className="text-sm text-fg-muted">Enter the admin token for this server. It is kept only in this browser tab.</p>
          <Field label="Admin token">
            <Input
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={token}
              onChange={(event) => setTokenText(event.target.value)}
            />
          </Field>
          {error ? <Banner tone="error">{error}</Banner> : null}
          <Button type="submit" variant="primary" size="lg" className="w-full" disabled={busy || token.trim() === ""}>
            {busy ? <Spinner /> : null}
            {busy ? "Signing in…" : "Sign in"}
          </Button>
        </form>
      </div>
    </main>
  );
}
