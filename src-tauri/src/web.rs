//! Opening a web address in the PI's browser, such as a contact's website.
//!
//! The screens decide what to open (src/lib/web.ts); this checks again that it
//! is a plain http or https address before Windows is asked to open it, so the
//! screens cannot make the shell open a file, a folder or a program.
//!
//! Plain standard Rust, so the tests run on their own:
//! `rustc --edition 2021 --test src-tauri/src/web.rs -o web-tests && ./web-tests`.

/// The longest address accepted, the same as the screens' limit.
const LONGEST: usize = 2000;

/// True for an address that is safe to hand to Windows to open in the
/// browser: `http://` or `https://` (any letter case), then a host, and no
/// space, quotation mark, control character or other character that could
/// end the address or be read as something else.
pub fn is_web_address(address: &str) -> bool {
    if address.len() > LONGEST || !address.is_ascii() {
        return false;
    }
    let lower = address.to_ascii_lowercase();
    let rest = if let Some(rest) = lower.strip_prefix("https://") {
        rest
    } else if let Some(rest) = lower.strip_prefix("http://") {
        rest
    } else {
        return false;
    };
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if host.is_empty() || host.contains('@') || host.starts_with(':') {
        return false;
    }
    address.bytes().all(|b| b.is_ascii_graphic() && !matches!(b, b'"' | b'<' | b'>' | b'\\' | b'^' | b'`' | b'{' | b'|' | b'}'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_plain_web_addresses() {
        assert!(is_web_address("https://www.example.com"));
        assert!(is_web_address("http://example.com/records?id=4&x=1#top"));
        assert!(is_web_address("HTTPS://Example.com:8443/portal"));
    }

    #[test]
    fn refuses_everything_else() {
        for address in [
            "",
            "www.example.com",
            "file:///C:/Windows/System32/calc.exe",
            "C:\\Windows\\notepad.exe",
            "\\\\server\\share",
            "mailto:dana@example.com",
            "javascript:alert(1)",
            "ms-settings:privacy",
            "https://",
            "https:///path",
            "https://dana:secret@example.com",
            "https://exa mple.com",
            "https://example.com/\"onclick",
            "https://example.com/\ncalc",
            "https://example.com/a\\b",
            "https://bücher.example.com",
        ] {
            assert!(!is_web_address(address), "{address:?}");
        }
        assert!(!is_web_address(&format!("https://example.com/{}", "a".repeat(2000))));
    }
}
