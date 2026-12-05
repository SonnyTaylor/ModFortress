use std::time::{SystemTime, UNIX_EPOCH};

/// Current unix timestamp in seconds.
pub fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Percent-encode a query-string component (RFC 3986 unreserved set kept as-is).
pub fn encode_component(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for byte in value.as_bytes() {
        let keep = byte.is_ascii_alphanumeric()
            || matches!(byte, b'-' | b'.' | b'_' | b'~' | b'/' | b':' | b',');
        if keep {
            out.push(*byte as char);
        } else {
            out.push('%');
            out.push_str(&format!("{byte:02X}"));
        }
    }
    out
}

/// Turn a GameBanana HTML description into readable plain text.
///
/// This is deliberately conservative: script/style content is dropped, block
/// level tags become newlines, every other tag is stripped, entities decoded.
pub fn html_to_text(html: &str) -> String {
    let mut out = String::with_capacity(html.len());
    let bytes = html.as_bytes();
    let lower = html.to_ascii_lowercase();
    let mut i = 0usize;

    while i < bytes.len() {
        if bytes[i] == b'<' {
            // Drop the contents of script/style entirely.
            if lower[i..].starts_with("<script") || lower[i..].starts_with("<style") {
                if let Some(end) = lower[i..].find("</script").or_else(|| lower[i..].find("</style")) {
                    i += end;
                    // Skip past the closing tag.
                    if let Some(close) = html[i..].find('>') {
                        i += close + 1;
                        continue;
                    }
                }
            }

            let block = lower[i..].starts_with("<br")
                || lower[i..].starts_with("</p")
                || lower[i..].starts_with("</div")
                || lower[i..].starts_with("</li")
                || lower[i..].starts_with("<li")
                || lower[i..].starts_with("</h")
                || lower[i..].starts_with("<h")
                || lower[i..].starts_with("</tr")
                || lower[i..].starts_with("</ul")
                || lower[i..].starts_with("</ol");

            if block && !out.ends_with('\n') {
                out.push('\n');
            }

            match html[i..].find('>') {
                Some(close) => i += close + 1,
                None => break,
            }
            continue;
        }

        if bytes[i] == b'&' {
            let mut handled = false;
            for (entity, replacement) in [
                ("&amp;", "&"),
                ("&lt;", "<"),
                ("&gt;", ">"),
                ("&quot;", "\""),
                ("&#39;", "'"),
                ("&apos;", "'"),
                ("&nbsp;", " "),
            ] {
                if lower[i..].starts_with(entity) {
                    out.push_str(replacement);
                    i += entity.len();
                    handled = true;
                    break;
                }
            }
            if handled {
                continue;
            }
        }

        // Plain UTF-8 text: copy the character starting at i.
        let ch = html[i..].chars().next().unwrap_or('\u{FFFD}');
        out.push(ch);
        i += ch.len_utf8();
    }

    // Normalize whitespace: trim trailing spaces per line, collapse blank runs.
    let mut cleaned = String::with_capacity(out.len());
    let mut blank_streak = 0usize;
    for line in out.lines() {
        let line = line.trim_end();
        if line.trim().is_empty() {
            blank_streak += 1;
            if blank_streak > 1 {
                continue;
            }
        } else {
            blank_streak = 0;
        }
        if !cleaned.is_empty() || !line.is_empty() {
            cleaned.push_str(line);
            cleaned.push('\n');
        }
    }

    cleaned.trim().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encodes_query_components() {
        assert_eq!(encode_component("Team Fortress 2"), "Team%20Fortress%202");
        assert_eq!(encode_component("a&b=c"), "a%26b%3Dc");
        assert_eq!(encode_component("über/straße"), "%C3%BCber/stra%C3%9Fe");
    }

    #[test]
    fn strips_html_into_plain_text() {
        let html = "<p>Hello <b>world</b></p><script>alert(1)</script><p>Second&nbsp;line</p><br/>third";
        let text = html_to_text(html);
        assert_eq!(text, "Hello world\nSecond line\nthird");
    }

    #[test]
    fn decodes_entities() {
        assert_eq!(html_to_text("a &amp; b &lt;c&gt; &#39;d&#39;"), "a & b <c> 'd'");
    }

    #[test]
    fn handles_bare_text_and_unicode() {
        assert_eq!(html_to_text("Ünïcode ✨ text"), "Ünïcode ✨ text");
    }
}
