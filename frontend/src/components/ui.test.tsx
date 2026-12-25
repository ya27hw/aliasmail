import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import { Button, Dialog, Field, Input, Listbox, Segmented } from "./ui";

function DialogHarness() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Open dialog</button>
      <Dialog title="Edit" open={open} onClose={() => setOpen(false)}>
        <Field label="Name">
          <Input />
        </Field>
      </Dialog>
    </>
  );
}

describe("Dialog", () => {
  it("focuses its first field on open and returns focus to the opener after Escape", async () => {
    const user = userEvent.setup();
    render(<DialogHarness />);
    await user.click(screen.getByRole("button", { name: "Open dialog" }));
    expect(screen.getByLabelText("Name")).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open dialog" })).toHaveFocus();
  });

  it("keeps Tab inside the dialog, wrapping from the last control to Close", async () => {
    const user = userEvent.setup();
    render(
      <Dialog title="Edit" open onClose={() => undefined} footer={<Button>Save</Button>}>
        <Input aria-label="Name" />
      </Dialog>,
    );
    expect(screen.getByLabelText("Name")).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Save" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("button", { name: "Close" })).toHaveFocus();
  });
});

describe("Listbox", () => {
  function ListboxHarness() {
    const [value, setValue] = useState<string | undefined>("a");
    return (
      <Listbox
        label="Send as"
        value={value}
        onChange={setValue}
        options={[
          { value: "a", label: "first@sl.example" },
          { value: "b", label: "second@sl.example" },
          { value: "c", label: "third@sl.example" },
        ]}
      />
    );
  }

  it("opens with ArrowDown, moves with ArrowDown, chooses with Enter and returns focus to the trigger", async () => {
    const user = userEvent.setup();
    render(<ListboxHarness />);
    screen.getByRole("button", { name: /Send as/ }).focus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("listbox")).toHaveFocus();
    await user.keyboard("{ArrowDown}{Enter}");
    const trigger = screen.getByRole("button", { name: /Send as/ });
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveTextContent("second@sl.example");
  });
});

describe("Segmented", () => {
  it("selects the next radio with the arrow keys", async () => {
    const user = userEvent.setup();
    function SegmentedHarness() {
      const [value, setValue] = useState<"a" | "b">("a");
      return (
        <Segmented
          label="Method"
          value={value}
          onChange={setValue}
          options={[
            { value: "a", label: "STARTTLS" },
            { value: "b", label: "None (plain)" },
          ]}
        />
      );
    }
    render(<SegmentedHarness />);
    screen.getByRole("radio", { name: "STARTTLS" }).focus();
    await user.keyboard("{ArrowRight}");
    const next = screen.getByRole("radio", { name: "None (plain)" });
    expect(next).toHaveAttribute("aria-checked", "true");
    expect(next).toHaveFocus();
  });
});

describe("Field", () => {
  it("names the input from its label and reads the hint", () => {
    render(
      <Field label="SMTP host" hint="The server that accepts your mail.">
        <Input />
      </Field>,
    );
    const input = screen.getByLabelText("SMTP host");
    expect(input).toHaveAccessibleDescription("The server that accepts your mail.");
  });
});
