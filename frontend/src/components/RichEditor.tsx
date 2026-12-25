import { EditorContent, useEditor, useEditorState, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Color from "@tiptap/extension-color";
import { TextStyle } from "@tiptap/extension-text-style";
import { ChevronDown, Type, Bold, Heading2, Italic, Link as LinkIcon, List, ListOrdered, Quote, Redo2, RemoveFormatting, Underline, Undo2 } from "lucide-react";
import { useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import type { RichDoc } from "../lib/richText";
import { Button, Dialog, Input, Listbox } from "./ui";

// Font size is a text-style attribute, so it stays with the words it changes and is written as an inline style.
const FontSize = TextStyle.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      fontSize: {
        default: null,
        parseHTML: (element: HTMLElement) => element.style.fontSize || null,
        renderHTML: (attributes: { fontSize?: string | null }) =>
          attributes.fontSize ? { style: `font-size: ${attributes.fontSize}` } : {},
      },
    };
  },
});

// The sizes and colours the toolbar offers. Only these values ever reach an inline style.
export const FONT_SIZES: { label: string; value: string }[] = [
  { label: "Small", value: "13px" },
  { label: "Normal", value: "" },
  { label: "Large", value: "18px" },
  { label: "Huge", value: "24px" },
];
export const COLOURS: { label: string; value: string }[] = [
  { label: "Blue", value: "#2c55d0" },
  { label: "Red", value: "#bb2d25" },
  { label: "Green", value: "#17703f" },
  { label: "Orange", value: "#8a4b00" },
  { label: "Grey", value: "#525b68" },
];

// The formatting the editor keeps. Code, strike-through, code blocks and rules are left out, so the mail stays simple.
const EXTENSIONS = [
  StarterKit.configure({
    heading: { levels: [2, 3] },
    code: false,
    codeBlock: false,
    strike: false,
    horizontalRule: false,
    link: { openOnClick: false, autolink: true, linkOnPaste: true },
  }),
  FontSize,
  Color,
];

// Keeps the editor's focus where the person is writing when a toolbar button is pressed.
const keepFocus = (event: MouseEvent) => event.preventDefault();

function Tool({
  label,
  icon: Icon,
  pressed,
  disabled,
  onClick,
}: {
  label: string;
  icon: typeof Bold;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      disabled={disabled}
      onMouseDown={keepFocus}
      onClick={onClick}
      className={`focus-inset grid size-8 shrink-0 place-items-center rounded-md transition-colors duration-120 ease-standard disabled:opacity-40 max-md:size-10 ${
        pressed ? "bg-accent-subtle text-accent-text" : "text-fg-muted hover:bg-surface-muted hover:text-fg"
      }`}
    >
      <Icon size={16} strokeWidth={1.75} aria-hidden="true" />
    </button>
  );
}

// A web address as the person typed it. A bare name with an @ is an email address, and anything else gets https.
export function linkTarget(text: string): string | null {
  const typed = text.trim();
  if (typed === "") return null;
  // Any other scheme, such as ftp:// or javascript:, is refused rather than turned into an https address.
  if (typed.includes("://") && !/^https?:\/\//i.test(typed)) return null;
  const address = /^(https?:\/\/|mailto:)/i.test(typed) ? typed : typed.includes("@") ? `mailto:${typed}` : `https://${typed}`;
  try {
    const parsed = new URL(address);
    return parsed.protocol === "http:" || parsed.protocol === "https:" || parsed.protocol === "mailto:" ? address : null;
  } catch {
    return null;
  }
}

function LinkDialog({
  open,
  current,
  onClose,
  onApply,
  onRemove,
}: {
  open: boolean;
  current: string;
  onClose: () => void;
  onApply: (href: string) => void;
  onRemove: () => void;
}) {
  const [text, setText] = useState(current);
  const [invalid, setInvalid] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const href = linkTarget(text);
    if (!href) {
      setInvalid(true);
      return;
    }
    onApply(href);
  };
  return (
    <Dialog
      title="Link"
      open={open}
      onClose={onClose}
      size="sm"
      footer={
        <>
          <Button variant="primary" type="submit" form="link-form">
            Add link
          </Button>
          {current ? (
            <Button variant="ghost" onClick={onRemove}>
              Remove link
            </Button>
          ) : null}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
        </>
      }
    >
      <form id="link-form" onSubmit={submit} className="grid gap-2">
        <Input
          aria-label="Link address"
          placeholder="example.org or https://example.org"
          value={text}
          onChange={(event) => {
            setText(event.target.value);
            setInvalid(false);
          }}
          autoFocus
        />
        {invalid ? <p className="text-small text-danger">That is not a web address. Use http, https or an email address.</p> : null}
      </form>
    </Dialog>
  );
}

function Toolbar({ editor }: { editor: Editor }) {
  const state = useEditorState({
    editor,
    selector: ({ editor }) => ({
      bold: editor.isActive("bold"),
      italic: editor.isActive("italic"),
      underline: editor.isActive("underline"),
      heading: editor.isActive("heading", { level: 2 }),
      bullets: editor.isActive("bulletList"),
      numbers: editor.isActive("orderedList"),
      quote: editor.isActive("blockquote"),
      canUndo: editor.can().undo(),
      canRedo: editor.can().redo(),
      size: (editor.getAttributes("textStyle").fontSize as string | undefined) ?? "",
      colour: (editor.getAttributes("textStyle").color as string | undefined) ?? "",
      link: (editor.getAttributes("link").href as string | undefined) ?? "",
    }),
  });
  const [linking, setLinking] = useState(false);
  const linkText = useRef("");

  const openLink = () => {
    linkText.current = state.link || (editor.state.selection.empty ? "" : editor.state.doc.textBetween(editor.state.selection.from, editor.state.selection.to));
    setLinking(true);
  };
  const applyLink = (href: string) => {
    setLinking(false);
    if (editor.state.selection.empty) {
      editor.chain().focus().insertContent({ type: "text", text: href.replace(/^mailto:/, ""), marks: [{ type: "link", attrs: { href } }] }).run();
    } else {
      editor.chain().focus().extendMarkRange("link").setLink({ href }).run();
    }
  };
  const removeLink = () => {
    setLinking(false);
    editor.chain().focus().extendMarkRange("link").unsetLink().run();
  };

  return (
    <div role="toolbar" aria-label="Formatting" className="flex flex-wrap items-center gap-0.5 px-1 py-1">
      <Tool label="Undo" icon={Undo2} disabled={!state.canUndo} onClick={() => editor.chain().focus().undo().run()} />
      <Tool label="Redo" icon={Redo2} disabled={!state.canRedo} onClick={() => editor.chain().focus().redo().run()} />
      <Divider />
      <Tool label="Bold" icon={Bold} pressed={state.bold} onClick={() => editor.chain().focus().toggleBold().run()} />
      <Tool label="Italic" icon={Italic} pressed={state.italic} onClick={() => editor.chain().focus().toggleItalic().run()} />
      <Tool label="Underline" icon={Underline} pressed={state.underline} onClick={() => editor.chain().focus().toggleUnderline().run()} />
      <Tool label="Heading" icon={Heading2} pressed={state.heading} onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()} />
      <Divider />
      <Tool label="Bulleted list" icon={List} pressed={state.bullets} onClick={() => editor.chain().focus().toggleBulletList().run()} />
      <Tool label="Numbered list" icon={ListOrdered} pressed={state.numbers} onClick={() => editor.chain().focus().toggleOrderedList().run()} />
      <Tool label="Quote" icon={Quote} pressed={state.quote} onClick={() => editor.chain().focus().toggleBlockquote().run()} />
      <Tool label="Link" icon={LinkIcon} pressed={Boolean(state.link)} onClick={openLink} />
      <Divider />
      <div className="w-[104px] shrink-0">
        <Listbox
          label="Text size"
          hideLabel
          value={state.size}
          options={FONT_SIZES.map((size) => ({ value: size.value, label: size.label }))}
          onChange={(value) => editor.chain().focus().setMark("textStyle", { fontSize: value || null }).run()}
        />
      </div>
      <div role="group" aria-label="Text colour" className="flex items-center gap-1 pl-1">
        {COLOURS.map((colour) => (
          <button
            key={colour.value}
            type="button"
            aria-label={`Text colour ${colour.label}`}
            aria-pressed={state.colour === colour.value}
            onMouseDown={keepFocus}
            onClick={() => editor.chain().focus().setColor(colour.value).run()}
            className={`focus-inset grid size-6 place-items-center rounded-full border ${
              state.colour === colour.value ? "border-fg" : "border-line-strong"
            } max-md:size-8`}
            style={{ backgroundColor: colour.value }}
          />
        ))}
        <button
          type="button"
          aria-label="Default text colour"
          onMouseDown={keepFocus}
          onClick={() => editor.chain().focus().unsetColor().run()}
          className="focus-inset grid size-6 place-items-center rounded-full border border-line-strong text-fg-muted max-md:size-8"
        >
          <RemoveFormatting size={12} strokeWidth={1.75} aria-hidden="true" />
        </button>
      </div>
      {linking ? (
        <LinkDialog open current={linkText.current} onClose={() => setLinking(false)} onApply={applyLink} onRemove={removeLink} />
      ) : null}
    </div>
  );
}

function Divider(): ReactNode {
  return <span aria-hidden="true" className="mx-1 h-5 w-px shrink-0 bg-line" />;
}

export type RichEditorProps = {
  // The body to start with: the HTML of a message, or Tiptap's JSON. Loaded through the browser's inert parser, so no
  // script in it runs and no image loads.
  initial: string | RichDoc;
  // The name of the editing area for screen readers, and the words shown while it is empty.
  label: string;
  placeholder: string;
  spellcheck: boolean;
  onReady: (editor: Editor) => void;
  onChange: (doc: RichDoc) => void;
};

// The message body editor. It is loaded only when a compose window opens, so the rest of the app does not carry it.
export default function RichEditor({ initial, label, placeholder, spellcheck, onReady, onChange }: RichEditorProps) {
  const onReadyRef = useRef(onReady);
  const onChangeRef = useRef(onChange);
  onReadyRef.current = onReady;
  onChangeRef.current = onChange;
  const editor = useEditor(
    {
      extensions: EXTENSIONS,
      content: initial,
      immediatelyRender: false,
      editorProps: {
        attributes: {
          role: "textbox",
          "aria-multiline": "true",
          "aria-label": label,
          spellcheck: spellcheck ? "true" : "false",
          class: "rich-editor focus-inset min-h-24 flex-1 px-5 py-3 text-reading text-fg outline-none max-md:text-base",
        },
      },
      onCreate: ({ editor: created }) => onReadyRef.current(created),
      onUpdate: ({ editor: updated }) => onChangeRef.current(updated.getJSON()),
    },
    [],
  );
  const empty = useEditorState({ editor, selector: ({ editor: current }) => (current ? current.isEmpty : true) });
  if (!editor) return null;
  return (
    <div className="flex min-h-32 flex-1 flex-col has-[details[open]]:min-h-60">
      <details className="compose-format group order-last shrink-0">
        <summary className="inline-flex cursor-pointer items-center gap-2 rounded-full px-3 py-1.5 text-small font-medium text-fg-muted hover:bg-surface-muted">
          <Type size={15} aria-hidden="true" /> Formatting <ChevronDown className="group-open:rotate-180" size={14} aria-hidden="true" />
        </summary>
        <Toolbar editor={editor} />
      </details>
      <div className="relative flex min-h-0 flex-1 flex-col overflow-y-auto">
        {empty ? (
          <p aria-hidden="true" className="pointer-events-none absolute top-0 left-0 px-5 py-3 text-reading text-fg-muted max-md:text-base">
            {placeholder}
          </p>
        ) : null}
        <EditorContent editor={editor} className="flex min-h-0 flex-1 flex-col" />
      </div>
    </div>
  );
}
