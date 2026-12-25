import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { vi } from "vitest";
import { ToastProvider } from "../components/ui";
import type { Account, Alias } from "../api/types";

export function renderWithProviders(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>,
  );
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

export type Call = { method: string; url: string; body: unknown };

// Replaces fetch with a handler. Every call is recorded, so tests can check what was asked.
export function mockFetch(handler: (call: Call) => Response | Promise<Response>) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const call: Call = {
      method: init?.method ?? "GET",
      url,
      body: init?.body ? JSON.parse(String(init.body)) : undefined,
    };
    calls.push(call);
    return handler(call);
  });
  vi.stubGlobal("fetch", fn);
  return { calls, fn };
}

export function makeAccount(overrides: Partial<Account> = {}): Account {
  return {
    id: 1,
    email: "me@example.org",
    from_name: "Me",
    is_default: true,
    smtp: { host: "smtp.example.net", port: 587, tls: "starttls", username: "me@example.org" },
    imap: { enabled: false, host: "", port: 993, security: "ssl", login: "same", username: "" },
    smtp_password_set: true,
    imap_password_set: false,
    last_test: null,
    imap_last_checked: "",
    imap_last_error: "",
    ...overrides,
  };
}

export function makeAlias(overrides: Partial<Alias> = {}): Alias {
  return { sl_alias_id: 7, email: "work@sl.example", enabled: true, synced_at: "2026-10-21T09:00:00+00:00", ...overrides };
}

// The message as its paragraphs, one line each. The editor is a contenteditable, so its text is read from its paragraphs.
export function linesOf(editor: HTMLElement): string {
  return Array.from(editor.querySelectorAll("p"))
    .map((paragraph) => paragraph.textContent ?? "")
    .join("\n");
}
