// Inline parts and HTML share the existing storage limit. Never make the text disappear
// because a picture was too large, and never store unrelated attachments.
use base64::{Engine, engine::general_purpose::STANDARD};
use mail_parser::{Message, MimeHeaders};
use std::collections::HashMap;

fn decode_id(id: &str) -> Option<String> {
    let mut bytes = id.bytes();
    let mut out = Vec::new();
    while let Some(b) = bytes.next() {
        out.push(if b == b'%' {
            let hi = (bytes.next()? as char).to_digit(16)?;
            let lo = (bytes.next()? as char).to_digit(16)?;
            (16 * hi + lo) as u8
        } else {
            b
        });
    }
    String::from_utf8(out).ok()
}

pub fn embed(html: String, mail: &Message<'_>, limit: usize) -> String {
    if html.len() > limit {
        return String::new();
    }
    let lower = html.to_ascii_lowercase();
    if !lower.contains("cid:") {
        return html;
    }
    let mut parts = HashMap::new();
    for part in &mail.parts {
        let (Some(id), Some(kind)) = (part.content_id(), part.content_type()) else {
            continue;
        };
        if part
            .content_disposition()
            .is_some_and(|d| d.is_attachment())
            || !kind.ctype().eq_ignore_ascii_case("image")
        {
            continue;
        }
        let format = kind.subtype().unwrap_or("").to_ascii_lowercase();
        if matches!(format.as_str(), "png" | "jpeg" | "gif" | "webp" | "avif") {
            parts.insert(id, (format, part.contents()));
        }
    }

    let mut result = String::new();
    let mut copied = 0;
    for (start, _) in lower.match_indices("cid:") {
        if start < copied {
            continue;
        }
        let prefix = lower[..start].trim_end();
        let before = prefix
            .strip_suffix(['"', '\''])
            .unwrap_or(prefix)
            .trim_end();
        let Some(attr) = before.strip_suffix('=').map(str::trim_end) else {
            continue;
        };
        if !attr.ends_with("src") || !attr[..attr.len() - 3].ends_with(char::is_whitespace) {
            continue;
        }
        let tail = &html[start + 4..];
        let Some(length) =
            tail.find(|c: char| c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>'))
        else {
            continue;
        };
        let Some(id) = decode_id(&tail[..length]) else {
            continue;
        };
        let Some((format, bytes)) = parts.get(id.as_str()) else {
            continue;
        };
        let end = start + 4 + length;
        let header = format!("data:image/{format};base64,");
        let size =
            result.len() + start - copied + header.len() + bytes.len().div_ceil(3) * 4 + html.len()
                - end;
        if bytes.is_empty() || size > limit {
            continue;
        }
        result.push_str(&html[copied..start]);
        result.push_str(&header);
        STANDARD.encode_string(bytes, &mut result);
        copied = end;
    }
    result.push_str(&html[copied..]);
    result
}
