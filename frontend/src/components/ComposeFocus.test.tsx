import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { setToken } from "../api/client";
import { jsonResponse, makeAccount, makeAlias, mockFetch, renderWithProviders } from "../test/helpers";
import { ComposeWindow } from "./ComposeWindow";

function routes() {
  mockFetch((call) => {
    const path = call.url.split("?")[0];
    if (path === "/api/accounts") return jsonResponse([makeAccount()]);
    if (path === "/api/aliases") return jsonResponse([makeAlias()]);
    if (path === "/api/sends") return jsonResponse([]);
    return jsonResponse({ detail: "not mocked" }, 500);
  });
}

describe("ComposeWindow focus and minimising", () => {
  it("puts the cursor in To when the window opens without recipients", () => {
    routes();
    setToken("tok");
    renderWithProviders(<ComposeWindow prefill={{}} onClose={() => undefined} />);
    expect(screen.getByLabelText("To")).toHaveFocus();
  });

  it("shows Minimise as pressed and hides the subject when minimised", async () => {
    routes();
    setToken("tok");
    renderWithProviders(<ComposeWindow prefill={{}} onClose={() => undefined} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Minimise" }));
    expect(screen.getByRole("button", { name: "Minimise" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("Subject")).not.toBeVisible();
  });
});
