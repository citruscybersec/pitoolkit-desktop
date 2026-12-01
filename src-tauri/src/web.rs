//! Opening a web address in the PI's browser, such as a contact's website.
//!
//! The screens decide what to open (src/lib/web.ts) and hand over the
//! address in its encoded form. This checks again, by the same rule, that it
//! is a plain http or https address before Windows is asked to open it, so
//! the screens cannot make the shell open a file, a folder or a program.
//! Both sides run the cases in src/lib/web-addresses.json, so the two rules
//! cannot drift apart.
//!
//! Plain standard Rust, so the tests run on their own:
//! `rustc --edition 2021 --test src-tauri/src/web.rs -o web-tests && ./web-tests`.

/// The longest address accepted, the same as the screens' limit.
const LONGEST: usize = 2000;

/// The address as it is handed to Windows, or `None` when it is refused.
///
/// Accepted: `http://` or `https://` (any letter case), then a host with no
/// name or password, and only printable ASCII after that, with no quotation
/// mark, backslash or `< > ^ ` { | }`. An international name must already be
/// in its encoded form (the screens send it so). Then, as the screens do
/// (`encodeForShell` in src/lib/web.ts), a comma becomes `%2C`, because
/// Windows Explorer reads a comma as the end of an option, and a `%` that
/// does not start an encoded character becomes `%25`.
///
/// What comes out is printable ASCII with no space, quotation mark,
/// backslash or comma, and it starts with `http`. So inside the quotation
/// marks of `windows_argument` nothing in it can end the argument, start a
/// new one, or be read by Explorer as an option.
pub fn for_windows(address: &str) -> Option<String> {
    if address.len() > LONGEST || !address.is_ascii() {
        return None;
    }
    let lower = address.to_ascii_lowercase();
    let rest = lower.strip_prefix("https://").or_else(|| lower.strip_prefix("http://"))?;
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    if host.is_empty() || host.contains('@') || host.starts_with(':') {
        return None;
    }
    if !address.bytes().all(|b| b.is_ascii_graphic() && !matches!(b, b'"' | b'<' | b'>' | b'\\' | b'^' | b'`' | b'{' | b'|' | b'}')) {
        return None;
    }
    let bytes = address.as_bytes();
    let mut out = String::with_capacity(address.len());
    for (n, &b) in bytes.iter().enumerate() {
        match b {
            b',' => out.push_str("%2C"),
            b'%' if !(n + 2 < bytes.len() && bytes[n + 1].is_ascii_hexdigit() && bytes[n + 2].is_ascii_hexdigit()) => out.push_str("%25"),
            _ => out.push(b as char),
        }
    }
    if out.len() > LONGEST {
        return None;
    }
    Some(out)
}

/// The one argument `explorer` is given: the address from `for_windows`,
/// in quotation marks, passed as it is (`raw_arg`).
pub fn windows_argument(address: &str) -> Option<String> {
    for_windows(address).map(|encoded| format!("\"{encoded}\""))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The cases both sides run: `[typed, what the screens hand over, what the shell does with the typed text, why]`.
    const SHARED: &str = include_str!("../../src/lib/web-addresses.json");

    #[test]
    fn accepts_plain_web_addresses() {
        assert_eq!(for_windows("https://www.example.com").as_deref(), Some("https://www.example.com"));
        assert_eq!(for_windows("http://example.com/records?id=4&x=1#top").as_deref(), Some("http://example.com/records?id=4&x=1#top"));
        assert_eq!(for_windows("HTTPS://Example.com:8443/portal").as_deref(), Some("HTTPS://Example.com:8443/portal"));
        assert_eq!(for_windows("https://xn--bcher-kva.example.com/").as_deref(), Some("https://xn--bcher-kva.example.com/"));
    }

    #[test]
    fn encodes_commas_and_stray_percent_signs() {
        assert_eq!(for_windows("https://example.com/a,b").as_deref(), Some("https://example.com/a%2Cb"));
        assert_eq!(
            for_windows("https://example.com/a,C:/Windows/System32/calc.exe").as_deref(),
            Some("https://example.com/a%2CC:/Windows/System32/calc.exe")
        );
        assert_eq!(for_windows("https://example.com/?q=1,2,3").as_deref(), Some("https://example.com/?q=1%2C2%2C3"));
        assert_eq!(for_windows("https://example.com/%2C%20").as_deref(), Some("https://example.com/%2C%20"));
        assert_eq!(for_windows("https://example.com/%PATH%").as_deref(), Some("https://example.com/%25PATH%25"));
        assert_eq!(for_windows("https://example.com/100%").as_deref(), Some("https://example.com/100%25"));
        assert_eq!(for_windows("https://example.com/%4").as_deref(), Some("https://example.com/%254"));
        // Encoding twice changes nothing.
        for address in ["https://example.com/a,b%", "https://example.com/%zz,%41"] {
            let once = for_windows(address).unwrap();
            assert_eq!(for_windows(&once).as_deref(), Some(once.as_str()));
        }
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
            "https://example.com\u{200b}",
        ] {
            assert_eq!(for_windows(address), None, "{address:?}");
        }
        assert_eq!(for_windows(&format!("https://example.com/{}", "a".repeat(2000))), None);
        // Within the limit as given, over it once the commas are encoded.
        assert_eq!(for_windows(&format!("https://example.com/{}", ",".repeat(900))), None);
    }

    #[test]
    fn the_argument_explorer_gets_is_one_address_that_cannot_be_read_as_anything_else() {
        let mut addresses: Vec<String> = shared_cases().into_iter().flat_map(|c| [Some(c.typed), c.screen, c.shell]).flatten().collect();
        addresses.extend(
            ["https://example.com/a,/select,C:/Windows", "https://example.com/,\"x", "https://example.com/a%,b"].map(String::from),
        );
        for address in addresses {
            let Some(argument) = windows_argument(&address) else { continue };
            let inner = &argument[1..argument.len() - 1];
            assert!(argument.to_ascii_lowercase().starts_with("\"http") && argument.ends_with('"'), "{argument}");
            assert!(inner.bytes().all(|b| b.is_ascii_graphic() && !matches!(b, b'"' | b'\\' | b',')), "{argument}");
        }
    }

    #[test]
    fn the_shared_cases_agree_with_the_screens() {
        let cases = shared_cases();
        assert!(cases.len() >= 30, "expected the shared cases, found {}", cases.len());
        for case in cases {
            // What the shell does with the typed text as it is.
            assert_eq!(for_windows(&case.typed), case.shell, "the shell given {:?} ({})", case.typed, case.why);
            // What the screens hand over is accepted exactly as it is.
            if let Some(screen) = &case.screen {
                assert_eq!(for_windows(screen).as_ref(), Some(screen), "the shell given the screens' {:?} ({})", screen, case.why);
            }
        }
    }

    struct Case {
        typed: String,
        screen: Option<String>,
        shell: Option<String>,
        why: String,
    }

    fn shared_cases() -> Vec<Case> {
        let mut parser = Json { text: SHARED.as_bytes(), at: 0 };
        let rows = parser.array(|p| p.array(|q| q.string_or_null()));
        parser.space();
        assert_eq!(parser.at, parser.text.len(), "text after the cases");
        rows.into_iter()
            .map(|row| {
                assert_eq!(row.len(), 4, "a case is [typed, screen, shell, why]");
                let mut row = row.into_iter();
                Case {
                    typed: row.next().unwrap().expect("typed text"),
                    screen: row.next().unwrap(),
                    shell: row.next().unwrap(),
                    why: row.next().unwrap().expect("a reason"),
                }
            })
            .collect()
    }

    /// Just enough JSON for the cases file: arrays, strings and null.
    struct Json<'a> {
        text: &'a [u8],
        at: usize,
    }

    impl Json<'_> {
        fn space(&mut self) {
            while self.at < self.text.len() && self.text[self.at].is_ascii_whitespace() {
                self.at += 1;
            }
        }

        fn eat(&mut self, b: u8) -> bool {
            self.space();
            if self.text.get(self.at) == Some(&b) {
                self.at += 1;
                true
            } else {
                false
            }
        }

        fn array<T>(&mut self, mut item: impl FnMut(&mut Self) -> T) -> Vec<T> {
            assert!(self.eat(b'['), "expected [ at {}", self.at);
            let mut out = Vec::new();
            if self.eat(b']') {
                return out;
            }
            loop {
                out.push(item(self));
                if self.eat(b']') {
                    return out;
                }
                assert!(self.eat(b','), "expected , or ] at {}", self.at);
            }
        }

        fn string_or_null(&mut self) -> Option<String> {
            self.space();
            if self.text[self.at..].starts_with(b"null") {
                self.at += 4;
                return None;
            }
            assert!(self.eat(b'"'), "expected a string at {}", self.at);
            let mut units: Vec<u16> = Vec::new();
            loop {
                let b = self.text[self.at];
                self.at += 1;
                match b {
                    b'"' => break,
                    b'\\' => {
                        let e = self.text[self.at];
                        self.at += 1;
                        match e {
                            b'"' => units.push('"' as u16),
                            b'\\' => units.push('\\' as u16),
                            b'/' => units.push('/' as u16),
                            b'n' => units.push('\n' as u16),
                            b'r' => units.push('\r' as u16),
                            b't' => units.push('\t' as u16),
                            b'u' => {
                                let hex = std::str::from_utf8(&self.text[self.at..self.at + 4]).unwrap();
                                units.push(u16::from_str_radix(hex, 16).unwrap());
                                self.at += 4;
                            }
                            other => panic!("unknown escape \\{}", other as char),
                        }
                    }
                    _ => {
                        // Copy a whole UTF-8 character.
                        let start = self.at - 1;
                        let len = match b {
                            0x00..=0x7f => 1,
                            0xc0..=0xdf => 2,
                            0xe0..=0xef => 3,
                            _ => 4,
                        };
                        let ch = std::str::from_utf8(&self.text[start..start + len]).unwrap();
                        units.extend(ch.encode_utf16());
                        self.at = start + len;
                    }
                }
            }
            Some(String::from_utf16(&units).unwrap())
        }
    }
}
