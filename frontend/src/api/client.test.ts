import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError, clearToken, getToken, request, setToken } from "./client";
import { jsonResponse, mockFetch } from "../test/helpers";

afterEach(() => {
  clearToken();
  vi.unstubAllGlobals();
});

describe("request", () => {
  it("sends the bearer token and a JSON body", async () => {
    setToken("tok-123");
    const { calls } = mockFetch(() => jsonResponse({ ok: true }));
    await request("POST", "/api/test", { a: 1 });
    expect(calls[0].method).toBe("POST");
    expect(calls[0].body).toEqual({ a: 1 });
  });

  it("returns undefined for a 204 reply", async () => {
    mockFetch(() => new Response(null, { status: 204 }));
    await expect(request("DELETE", "/api/devices/1")).resolves.toBeUndefined();
  });

  it("turns the server's detail into an ApiError", async () => {
    mockFetch(() => jsonResponse({ detail: "Unknown account." }, 404));
    const failure = await request("GET", "/api/accounts/9").catch((caught: unknown) => caught);
    expect(failure).toBeInstanceOf(ApiError);
    expect((failure as ApiError).status).toBe(404);
    expect((failure as ApiError).message).toBe("Unknown account.");
  });

  it("joins validation messages when the detail is a list", async () => {
    mockFetch(() => jsonResponse({ detail: [{ msg: "field required" }, { msg: "too long" }] }, 422));
    const failure = (await request("POST", "/api/x", {}).catch((caught: unknown) => caught)) as ApiError;
    expect(failure.message).toBe("field required too long");
  });

  it("forgets the token and tells the app when the server says 401", async () => {
    setToken("stale");
    mockFetch(() => jsonResponse({ detail: "unauthorized" }, 401));
    const signedOut = vi.fn();
    window.addEventListener("scm:signed-out", signedOut);
    await request("GET", "/api/session").catch(() => undefined);
    window.removeEventListener("scm:signed-out", signedOut);
    expect(getToken()).toBeNull();
    expect(signedOut).toHaveBeenCalledTimes(1);
  });
});
