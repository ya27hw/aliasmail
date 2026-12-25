"""Rules for the HTML part of a message that leaves the app.

The compose window builds the HTML, and this check is the last line before it is mailed. It is a deny list, not a cleaner:
a message that breaks a rule is refused with a reason, and nothing is rewritten. The rules:

- no <script>, <iframe>, <object>, <embed>, <form> or <base> element;
- no event-handler attribute (a name that starts with "on", such as onclick);
- no javascript: or vbscript: URL in any attribute;
- at most 512 KiB, counted in bytes.

The desktop engine applies the same rules (frontend/src-tauri/src/html_check.rs). Keep the two in step.

The scan follows how a browser splits markup into tags and attributes, so it sees what a mail reader would see: attribute
values are read whole, so a ">" inside quotes does not end a tag; names are read in any case; and character references
inside a value (&#106;avascript:) are decoded before the URL is looked at, as a browser does.
"""
from __future__ import annotations

import math
import string
from html import unescape

MAX_HTML_BYTES = 512 * 1024

BLOCKED_ELEMENTS = ("script", "iframe", "object", "embed", "form", "base")

# A tag inside the value of an attribute is looked at too, because some readers treat it as markup. How deep that goes is
# limited. Anything deeper is refused rather than skipped.
MAX_NESTING = 3

_WHITESPACE = " \t\n\x0c\r"
_LOWER = str.maketrans(string.ascii_uppercase, string.ascii_lowercase)


class HtmlRefused(ValueError):
    """The HTML part breaks a rule. The message says which one, in words for the person writing the mail."""


def _ascii_lower(text: str) -> str:
    # Only A-Z change, as in a browser. str.lower() would also change letters such as the Kelvin sign.
    return text.translate(_LOWER)


def check_outgoing_html(html: str) -> None:
    """Raises HtmlRefused when the HTML breaks a rule. Returns None when it is fine."""
    size = len(html.encode("utf-8"))
    if size > MAX_HTML_BYTES:
        raise HtmlRefused(f"The HTML is {math.ceil(size / 1024)} KiB. The limit is 512 KiB.")
    _scan_markup(html, 0)


def _is_tag_end(char: str) -> bool:
    # Whitespace, "/" and ">" end a tag name. They also separate attributes.
    return char in _WHITESPACE or char == "/" or char == ">"


def _is_ascii_letter(char: str) -> bool:
    return "a" <= char <= "z" or "A" <= char <= "Z"


def _scan_markup(text: str, depth: int) -> None:
    length = len(text)
    i = 0
    while i < length:
        if text[i] != "<":
            i += 1
            continue
        # A tag starts with "<" or "</" and then a letter. Anything else, such as "1 < 2", is text.
        j = i + 1
        if j < length and text[j] == "/":
            j += 1
        if j >= length or not _is_ascii_letter(text[j]):
            i += 1
            continue
        name_start = j
        while j < length and not _is_tag_end(text[j]):
            j += 1
        name = _ascii_lower(text[name_start:j])
        if name in BLOCKED_ELEMENTS:
            raise HtmlRefused(f"The HTML contains a <{name}> element, which is not allowed in mail.")
        i = _scan_attributes(text, j, depth)


def _scan_attributes(text: str, i: int, depth: int) -> int:
    """Reads the attributes of one tag, starting just after its name, and returns where the tag ends."""
    length = len(text)
    while True:
        while i < length and (text[i] in _WHITESPACE or text[i] == "/"):
            i += 1
        if i >= length:
            return length
        if text[i] == ">":
            return i + 1
        name_start = i
        while i < length and not (_is_tag_end(text[i]) or text[i] == "="):
            i += 1
        name = _ascii_lower(text[name_start:i])
        if len(name) > 2 and name.startswith("on"):
            raise HtmlRefused(
                f"The HTML contains an event-handler attribute ({name}), which is not allowed in mail.")
        while i < length and text[i] in _WHITESPACE:
            i += 1
        if i < length and text[i] == "=":
            i += 1
            while i < length and text[i] in _WHITESPACE:
                i += 1
            if i < length and text[i] in "\"'":
                quote = text[i]
                i += 1
                value_start = i
                while i < length and text[i] != quote:
                    i += 1
                value_end = i
                if i < length:
                    i += 1
            else:
                value_start = i
                while i < length and not (text[i] in _WHITESPACE or text[i] == ">"):
                    i += 1
                value_end = i
            _check_attribute_value(text[value_start:value_end], depth)


def _check_attribute_value(value: str, depth: int) -> None:
    scheme = _script_scheme(value)
    if scheme:
        raise HtmlRefused(f"The HTML contains a {scheme}: link, which is not allowed in mail.")
    if "<" in value:
        if depth >= MAX_NESTING:
            raise HtmlRefused("The HTML hides tags inside attribute values too deeply.")
        _scan_markup(value, depth + 1)


def _script_scheme(value: str) -> str | None:
    """"javascript" or "vbscript" when the value is a URL with that scheme.

    A browser decodes character references first, drops tabs and line breaks anywhere in a URL, and ignores spaces and
    control characters before it, so this does the same.
    """
    cleaned = "".join(char for char in unescape(value) if char not in "\t\n\r")
    cleaned = _ascii_lower(cleaned.lstrip("".join(chr(code) for code in range(0x21))))
    if cleaned.startswith("javascript:"):
        return "javascript"
    if cleaned.startswith("vbscript:"):
        return "vbscript"
    return None
