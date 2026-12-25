import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearToken } from "./client";
import { keys, useAliasSuggestionsQuery, useDraftsQuery, useStorageQuery, useThreadQuery } from "./queries";
import { jsonResponse, mockFetch } from "../test/helpers";

afterEach(() => {
  clearToken();
  vi.unstubAllGlobals();
});

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

describe("the desktop-only queries in the browser", () => {
  it("fail with the desktop-only message and make no request", async () => {
    const { calls } = mockFetch(() => jsonResponse({}));
    const drafts = renderHook(() => useDraftsQuery(), { wrapper });
    const storage = renderHook(() => useStorageQuery(), { wrapper });
    const suggestions = renderHook(() => useAliasSuggestionsQuery("mom@example.org"), { wrapper });
    const thread = renderHook(() => useThreadQuery(5), { wrapper });
    for (const hook of [drafts, storage, suggestions, thread]) {
      await waitFor(() => expect(hook.result.current.isError).toBe(true));
      expect(hook.result.current.error?.message).toBe("Available in the desktop app.");
    }
    expect(calls).toHaveLength(0);
  });

  it("wait until there is something to ask about", () => {
    const blankRecipient = renderHook(() => useAliasSuggestionsQuery("   "), { wrapper });
    const noMessage = renderHook(() => useThreadQuery(null), { wrapper });
    expect(blankRecipient.result.current.fetchStatus).toBe("idle");
    expect(noMessage.result.current.fetchStatus).toBe("idle");
  });
});

describe("the query keys", () => {
  it("name each query, so a screen can refresh just that one", () => {
    expect(keys.drafts).toEqual(["drafts"]);
    expect(keys.storage).toEqual(["storage"]);
    expect(keys.thread(5)).toEqual(["thread", 5]);
    expect(keys.aliasSuggestions("mom@example.org")).toEqual(["alias-suggestions", "mom@example.org"]);
  });
});
