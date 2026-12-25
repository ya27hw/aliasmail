// Rules for the HTML part of a message that leaves this app. The compose window builds the HTML, and this check is the
// last line before it is mailed. It is a deny list, not a cleaner: a message that breaks a rule is refused with a
// reason, and nothing is rewritten. The rules:
//
// - no <script>, <iframe>, <object>, <embed>, <form> or <base> element;
// - no event-handler attribute (a name that starts with "on", such as onclick);
// - no javascript: or vbscript: URL in any attribute;
// - at most 512 KiB, counted in bytes.
//
// The legacy server applies the same rules (backend/app/html_check.py). Keep the two in step.
//
// The scan follows how a browser splits markup into tags and attributes, so it sees what a mail reader would see:
// attribute values are read whole, so a ">" inside quotes does not end a tag; names are read in any case; and character
// references inside a value (&#106;avascript:) are decoded before the URL is looked at, as a browser does.

/// The most HTML one message may carry, in bytes.
pub const MAX_HTML_BYTES: usize = 512 * 1024;

const BLOCKED_ELEMENTS: [&str; 6] = ["script", "iframe", "object", "embed", "form", "base"];

// A tag inside the value of an attribute is looked at too, because some readers treat it as markup. How deep that goes is
// limited. Anything deeper is refused rather than skipped.
const MAX_NESTING: usize = 3;

/// Checks the HTML part of an outgoing message. `Ok` means no rule was broken. The error says which one was.
pub fn check_outgoing_html(html: &str) -> Result<(), String> {
    if html.len() > MAX_HTML_BYTES {
        return Err(format!("The HTML is {} KiB. The limit is 512 KiB.", html.len().div_ceil(1024)));
    }
    scan_markup(html, 0)
}

fn scan_markup(html: &str, depth: usize) -> Result<(), String> {
    let bytes = html.as_bytes();
    let len = bytes.len();
    let mut i = 0;
    while i < len {
        if bytes[i] != b'<' {
            i += 1;
            continue;
        }
        // A tag starts with "<" or "</" and then a letter. Anything else, such as "1 < 2", is text.
        let mut j = i + 1;
        if j < len && bytes[j] == b'/' {
            j += 1;
        }
        if j >= len || !bytes[j].is_ascii_alphabetic() {
            i += 1;
            continue;
        }
        let name_start = j;
        while j < len && !is_tag_end(bytes[j]) {
            j += 1;
        }
        let name = html[name_start..j].to_ascii_lowercase();
        if BLOCKED_ELEMENTS.contains(&name.as_str()) {
            return Err(format!("The HTML contains a <{name}> element, which is not allowed in mail."));
        }
        i = scan_attributes(html, j, depth)?;
    }
    Ok(())
}

// Whitespace, "/" and ">" end a tag name. They also separate attributes.
fn is_tag_end(byte: u8) -> bool {
    byte.is_ascii_whitespace() || byte == b'/' || byte == b'>'
}

// Reads the attributes of one tag, starting just after its name, and returns where the tag ends.
fn scan_attributes(html: &str, mut i: usize, depth: usize) -> Result<usize, String> {
    let bytes = html.as_bytes();
    let len = bytes.len();
    loop {
        while i < len && (bytes[i].is_ascii_whitespace() || bytes[i] == b'/') {
            i += 1;
        }
        if i >= len {
            return Ok(len);
        }
        if bytes[i] == b'>' {
            return Ok(i + 1);
        }
        let name_start = i;
        while i < len && !(is_tag_end(bytes[i]) || bytes[i] == b'=') {
            i += 1;
        }
        let name = html[name_start..i].to_ascii_lowercase();
        if name.len() > 2 && name.starts_with("on") {
            return Err(format!("The HTML contains an event-handler attribute ({name}), which is not allowed in mail."));
        }
        while i < len && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i < len && bytes[i] == b'=' {
            i += 1;
            while i < len && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            let value_start;
            let value_end;
            if i < len && (bytes[i] == b'"' || bytes[i] == b'\'') {
                let quote = bytes[i];
                i += 1;
                value_start = i;
                while i < len && bytes[i] != quote {
                    i += 1;
                }
                value_end = i;
                if i < len {
                    i += 1;
                }
            } else {
                value_start = i;
                while i < len && !(bytes[i].is_ascii_whitespace() || bytes[i] == b'>') {
                    i += 1;
                }
                value_end = i;
            }
            check_attribute_value(&html[value_start..value_end], depth)?;
        }
    }
}

fn check_attribute_value(value: &str, depth: usize) -> Result<(), String> {
    if let Some(scheme) = script_scheme(value) {
        return Err(format!("The HTML contains a {scheme}: link, which is not allowed in mail."));
    }
    if value.contains('<') {
        if depth >= MAX_NESTING {
            return Err("The HTML hides tags inside attribute values too deeply.".to_string());
        }
        scan_markup(value, depth + 1)?;
    }
    Ok(())
}

// "javascript" or "vbscript" when the value is a URL with that scheme. A browser decodes character references first, drops
// tabs and line breaks anywhere in a URL, and ignores spaces and control characters before it, so this does the same.
fn script_scheme(value: &str) -> Option<&'static str> {
    let decoded = decode_references(value);
    let cleaned: String = decoded.chars().filter(|c| !matches!(c, '\t' | '\n' | '\r')).collect();
    let cleaned = cleaned.trim_start_matches(|c: char| c <= ' ').to_ascii_lowercase();
    if cleaned.starts_with("javascript:") {
        Some("javascript")
    } else if cleaned.starts_with("vbscript:") {
        Some("vbscript")
    } else {
        None
    }
}

// Decodes numeric character references (&#106; and &#x6A;, with or without the semicolon) and the few named ones that
// can spell a scheme or hide a character in it. Everything else is left as it is.
fn decode_references(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut rest = value;
    while let Some(at) = rest.find('&') {
        out.push_str(&rest[..at]);
        rest = &rest[at..];
        match decode_reference(rest) {
            Some((ch, used)) => {
                out.push(ch);
                rest = &rest[used..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

// Decodes the reference at the start of `text`, which begins with "&". Returns the character and how many bytes it took.
fn decode_reference(text: &str) -> Option<(char, usize)> {
    let body = &text[1..];
    if let Some(number) = body.strip_prefix('#') {
        let (digits, radix, prefix) = match number.strip_prefix(['x', 'X']) {
            Some(hex) => (hex, 16, 3),
            None => (number, 10, 2),
        };
        let count = digits.chars().take_while(|c| c.is_digit(radix)).count();
        if count == 0 {
            return None;
        }
        let code = u32::from_str_radix(&digits[..count], radix).ok()?;
        let mut used = prefix + count;
        if text[used..].starts_with(';') {
            used += 1;
        }
        return Some((char::from_u32(code)?, used));
    }
    const NAMED: [(&str, char); 8] =
        [("colon;", ':'), ("Tab;", '\t'), ("NewLine;", '\n'), ("amp;", '&'), ("lt;", '<'), ("gt;", '>'), ("quot;", '"'), ("apos;", '\'')];
    NAMED.iter().find(|(name, _)| body.starts_with(name)).map(|(name, ch)| (*ch, 1 + name.len()))
}

#[cfg(test)]
mod tests {
    use super::*;

    // The cases below are the same ones as in backend/tests/test_html_send.py. The legacy server applies the same rules,
    // so keep the two tables in step when you change either.

    // (what it is, the HTML, a word the error must contain)
    const REJECTED: &[(&str, &str, &str)] = &[
        ("script element", "<script>alert(1)</script>", "script"),
        ("script in upper case", "<SCRIPT SRC=x>", "script"),
        ("script cut off", "<p>Hi</p><script", "script"),
        ("closing script tag alone", "</script>", "script"),
        ("iframe", "<p>Hi</p><iframe src=\"https://example.com\"></iframe>", "iframe"),
        ("object", "<object data=\"x\"></object>", "object"),
        ("embed in upper case", "<EMBED src=x>", "embed"),
        ("form", "<form action=\"https://example.com\"><input name=a></form>", "form"),
        ("base", "<base href=\"https://example.com/\">", "base"),
        ("onerror", "<img src=x onerror=alert(1)>", "onerror"),
        ("handler after a slash", "<img/onerror=alert(1) src=x>", "onerror"),
        ("onclick with spaces and capitals", "<a href=\"x\" OnClick = \"go()\">x</a>", "onclick"),
        ("handler on svg", "<svg onload=alert(1)>", "onload"),
        ("javascript link", "<a href=\"javascript:alert(1)\">x</a>", "javascript"),
        ("javascript in mixed case", "<a href=\"JaVaScRiPt:alert(1)\">x</a>", "javascript"),
        ("javascript split by a tab", "<a href=\"java\tscript:alert(1)\">x</a>", "javascript"),
        ("javascript with a numeric entity", "<a href=\"&#106;avascript:alert(1)\">x</a>", "javascript"),
        ("javascript with a hex entity", "<a href=\"jav&#x61;script:alert(1)\">x</a>", "javascript"),
        ("javascript after a space", "<a href=\"  javascript:alert(1)\">x</a>", "javascript"),
        ("javascript with an entity colon", "<a href=\"javascript&colon;alert(1)\">x</a>", "javascript"),
        ("vbscript link", "<a href=vbscript:msgbox(1)>x</a>", "vbscript"),
        ("javascript in an image source", "<img src='javascript:alert(1)'>", "javascript"),
        ("markup hidden in an attribute", "<noscript><p title=\"</noscript><img src=x onerror=alert(1)>\">", "onerror"),
    ];

    // (what it is, the HTML)
    const ACCEPTED: &[(&str, &str)] = &[
        ("plain paragraph", "<p>Hello <b>world</b></p>"),
        ("ordinary link", "<a href=\"https://example.com/a?b=c&d=e\">link</a>"),
        ("mail link", "<a href=\"mailto:me@example.org\">write to me</a>"),
        ("element that only starts like form", "<formatted>text</formatted>"),
        ("element that only starts like base", "<basement>text</basement>"),
        ("custom element named like script", "<script-like>x</script-like>"),
        ("prose with on and equals", "<p>Please sign on = time</p>"),
        ("text with on and equals and no tags", "sign on = time, online = true"),
        ("the word javascript in text", "<p>The word javascript: is just text here.</p>"),
        ("attribute value with on and equals", "<p title=\"turn on = fun\">x</p>"),
        ("data attribute with on in the name", "<div data-on-click=\"x\">x</div>"),
        ("tag character in a title", "<p title=\"Use the <b> tag\">x</p>"),
        ("lone less-than in text", "<p>1 < 2 and 3 > 2</p>"),
        ("image", "<img src=\"https://example.com/a.png\" alt=\"photo\">"),
        ("style attribute", "<p style=\"color: red\">x</p>"),
        ("link that mentions javascript later", "<a href=\"https://example.com/?x=javascript:\">x</a>"),
        ("editor text with a size and a colour", "<p><span style=\"font-size: 18px; color: #2c55d0\">Big</span></p>"),
        ("editor list and quote", "<ul><li><p>One</p></li></ul><blockquote><p>Quoted</p></blockquote>"),
        ("editor heading and link", "<h2>Title</h2><p><a href=\"https://example.org/menu\" target=\"_blank\" rel=\"noopener noreferrer nofollow\">menu</a></p>"),
        ("empty", ""),
        ("spaces only", "   "),
    ];

    #[test]
    fn each_rejected_case_is_refused_with_an_error_that_names_the_problem() {
        for (what, html, word) in REJECTED {
            let error = check_outgoing_html(html).expect_err(what);
            assert!(error.to_lowercase().contains(word), "{what}: the error should mention {word}, got: {error}");
        }
    }

    #[test]
    fn each_accepted_case_passes() {
        for (what, html) in ACCEPTED {
            assert_eq!(check_outgoing_html(html), Ok(()), "{what}");
        }
    }

    #[test]
    fn the_size_limit_is_512_kib_counted_in_bytes() {
        assert_eq!(MAX_HTML_BYTES, 524_288);
        assert_eq!(check_outgoing_html(&"a".repeat(524_288)), Ok(()));
        let error = check_outgoing_html(&"a".repeat(524_289)).unwrap_err();
        assert!(error.contains("512 KiB"), "got: {error}");
        // Two bytes each: 262,144 of them fit exactly, and one more does not, though it is far fewer than 524,289 letters.
        assert_eq!(check_outgoing_html(&"é".repeat(262_144)), Ok(()));
        assert!(check_outgoing_html(&"é".repeat(262_145)).is_err());
    }

    #[test]
    fn a_long_page_of_ordinary_html_is_checked_quickly() {
        let page = "<p class=\"a\" title=\"b\">text <b>bold</b> <a href=\"https://example.com/x\">link</a></p>\n".repeat(5_000);
        assert!(page.len() < MAX_HTML_BYTES);
        assert_eq!(check_outgoing_html(&page), Ok(()));
    }
}
