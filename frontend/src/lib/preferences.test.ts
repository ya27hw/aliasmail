import { describe, expect, it } from "vitest";
import { applyPreferences, DEFAULT_PREFERENCES, MARK_READ_DELAY_MS, readPreferences, SIGNATURE_LIMIT } from "./preferences";

describe("readPreferences", () => {
  it("uses the defaults when nothing is stored", () => {
    expect(readPreferences(undefined)).toEqual(DEFAULT_PREFERENCES);
    expect(readPreferences({})).toEqual(DEFAULT_PREFERENCES);
  });

  it("keeps the values this version knows", () => {
    const stored = {
      theme: "dark",
      text_size: "large",
      density: "compact",
      reduce_motion: true,
      sidebar_collapsed: true,
      check_on_open: false,
      mark_read: "after_5s",
      load_remote_images: true,
      signature_on_new: false,
      signature_on_reply: true,
      signature_on_forward: false,
      signature_separator: false,
      signatures: { "1": "Ana Example" },
      undo_send_seconds: 30,
      confirm_send: true,
      warn_empty_subject: false,
      warn_attachment_mentioned: false,
      warn_many_recipients: 5,
      spellcheck: false,
      quote_style: "prefix",
      reply_cursor: "below",
      forward_with_original: false,
      signature_above_quote: true,
      check_every_minutes: 15,
      notify_new_mail: false,
      sort_order: "oldest",
      preview_lines: 2,
      sender_display: "address",
      date_style: "full",
      clock: "24",
      reading_pane: false,
      picture_senders: ["ana@example.org"],
      shortcuts: false,
    };
    expect(readPreferences(stored)).toEqual(stored);
  });

  it("replaces unknown names and values of the wrong type with the defaults", () => {
    expect(
      readPreferences({
        theme: "neon",
        text_size: 3,
        density: "tiny",
        reduce_motion: "yes",
        sidebar_collapsed: 1,
        check_on_open: "yes",
        mark_read: "sometimes",
        load_remote_images: 1,
        signature_on_new: "no",
        signatures: "none",
        shortcuts: "yes",
      }),
    ).toEqual(DEFAULT_PREFERENCES);
  });

  it("ignores a stored value that is not an object", () => {
    expect(readPreferences("dark")).toEqual(DEFAULT_PREFERENCES);
    expect(readPreferences(null)).toEqual(DEFAULT_PREFERENCES);
  });

  it("keeps the picture senders as lower-case addresses, each once", () => {
    const kept = readPreferences({ picture_senders: [" Ana@Example.org ", "ana@example.org", "not an address", 7] }).picture_senders;
    expect(kept).toEqual(["ana@example.org"]);
  });

  it("reads a document saved before mark read was a choice", () => {
    expect(readPreferences({ mark_read_on_open: false }).mark_read).toBe("never");
    expect(readPreferences({ mark_read_on_open: true }).mark_read).toBe("at_once");
    expect(readPreferences({ mark_read: "after_2s", mark_read_on_open: false }).mark_read).toBe("after_2s");
  });

  it("keeps only signatures for account ids, as text, within the length limit", () => {
    const stored = {
      signatures: {
        "1": "Ana",
        "2": "   ",
        "work": "Not an account",
        "3": 42,
        "4": "x".repeat(SIGNATURE_LIMIT + 10),
      },
    };
    const kept = readPreferences(stored).signatures;
    expect(Object.keys(kept).sort()).toEqual(["1", "4"]);
    expect(kept["4"]).toHaveLength(SIGNATURE_LIMIT);
  });
});

describe("MARK_READ_DELAY_MS", () => {
  it("gives the pause for each choice, and no pause at all for never", () => {
    expect(MARK_READ_DELAY_MS).toEqual({ at_once: 0, after_2s: 2000, after_5s: 5000, never: null });
  });
});

describe("applyPreferences", () => {
  it("sets the theme, text size, density and motion on the page, and clears the theme for the system choice", () => {
    const root = document.createElement("html");
    applyPreferences({ ...DEFAULT_PREFERENCES, theme: "dark", text_size: "large", density: "compact", reduce_motion: true }, root);
    expect(root.dataset.theme).toBe("dark");
    expect(root.dataset.textSize).toBe("large");
    expect(root.dataset.density).toBe("compact");
    expect(root.dataset.reduceMotion).toBe("true");
    applyPreferences(DEFAULT_PREFERENCES, root);
    expect(root.dataset.theme).toBeUndefined();
    expect(root.dataset.textSize).toBeUndefined();
    expect(root.dataset.density).toBe("comfortable");
    expect(root.dataset.reduceMotion).toBe("false");
  });
});
