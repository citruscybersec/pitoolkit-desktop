//! "Report a problem": the email the app asks Windows to open.
//!
//! The address, the subject and the body are built here from fixed text and
//! the app's version. The screens can only add the name of the support file
//! the PI has just saved, and only a name of the form this app gives that
//! file, so they cannot make the shell open any other address or put any
//! other text in the email.
//!
//! Plain standard Rust, so the tests run on their own:
//! `rustc --edition 2021 --test src-tauri/src/report.rs -o report-tests && ./report-tests`.

/// Where problem reports go. Kept in its own file so it can change in one
/// place; the screens show the same file's text.
pub const SUPPORT_EMAIL: &str = include_str!("../support-email.txt").trim_ascii();

/// The longest support file name accepted, well above the real one
/// (`PIToolkit support 2026-11-27 1405 (12).txt` is 42 characters).
const LONGEST_NAME: usize = 60;

/// True for a name the support file is saved under: `PIToolkit support
/// YYYY-MM-DD HHMM.txt`, or with ` (N)` before `.txt` when a file of that
/// name was already in the folder (see `supportFileName` in
/// src/features/support/report.ts and `casefiles::save_bytes`).
pub fn is_support_file_name(name: &str) -> bool {
    if name.len() > LONGEST_NAME || !name.is_ascii() {
        return false;
    }
    let Some(rest) = name.strip_prefix("PIToolkit support ") else { return false };
    let Some(rest) = rest.strip_suffix(".txt") else { return false };
    let bytes = rest.as_bytes();
    if bytes.len() < 15 {
        return false;
    }
    let (stamp, copy) = bytes.split_at(15);
    // `2026-11-27 1405`
    let stamp_ok = stamp.iter().enumerate().all(|(i, b)| match i {
        4 | 7 => *b == b'-',
        10 => *b == b' ',
        _ => b.is_ascii_digit(),
    });
    let copy_ok = copy.is_empty()
        || (copy.len() >= 4
            && copy.starts_with(b" (")
            && copy.ends_with(b")")
            && copy[2..copy.len() - 1].iter().all(u8::is_ascii_digit)
            && copy[2] != b'0');
    stamp_ok && copy_ok
}

/// True for an address made only of the characters a plain address needs.
fn is_plain_address(address: &str) -> bool {
    let mut parts = address.split('@');
    let (Some(user), Some(domain), None) = (parts.next(), parts.next(), parts.next()) else { return false };
    let plain = |part: &str| {
        !part.is_empty() && part.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_' | b'+'))
    };
    plain(user) && plain(domain) && domain.contains('.')
}

/// True for a version such as `0.3.0` or `0.3.0-test.6`.
fn is_plain_version(version: &str) -> bool {
    !version.is_empty()
        && version.len() <= 40
        && version.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'+'))
}

/// Encodes everything but letters, digits and `-._~`, so the address holds
/// no space, quotation mark, `&` or anything else a program could read as the
/// end of it.
fn percent_encode(text: &str) -> String {
    let mut out = String::with_capacity(text.len() * 3);
    for byte in text.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.' | b'_' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{byte:02X}"));
        }
    }
    out
}

/// The subject line.
pub fn subject(version: &str) -> String {
    format!("PIToolkit {version}: problem report")
}

/// The body, as plain text with Windows line ends.
pub fn body(version: &str, support_file: Option<&str>) -> String {
    let attach = match support_file {
        Some(name) => format!(
            "Please attach the support file you just saved, \"{name}\". PIToolkit cannot attach it for you: use your email program's Attach button and choose that file."
        ),
        None => "Please attach the support file you saved from PIToolkit. PIToolkit cannot attach it for you: use your email program's Attach button and choose that file.".to_string(),
    };
    [
        "What were you doing when the problem happened, and what did you see? Please write it here:",
        "",
        "",
        "",
        attach.as_str(),
        "",
        "Please do not put client names or case details in this email. The support file has none.",
        "",
        &format!("PIToolkit version {version}"),
    ]
    .join("\r\n")
}

/// The `mailto:` address for a problem report, or why it cannot be made.
pub fn problem_report_mailto(version: &str, support_file: Option<&str>) -> Result<String, String> {
    if !is_plain_address(SUPPORT_EMAIL) {
        return Err("The support email address in this copy of PIToolkit is not a valid address.".to_string());
    }
    if !is_plain_version(version) {
        return Err("The app's version could not be read, so the email was not started.".to_string());
    }
    if let Some(name) = support_file {
        if !is_support_file_name(name) {
            return Err("That is not the name of a support file, so the email was not started.".to_string());
        }
    }
    Ok(format!(
        "mailto:{SUPPORT_EMAIL}?subject={}&body={}",
        percent_encode(&subject(version)),
        percent_encode(&body(version, support_file))
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_address_is_the_one_in_the_file() {
        assert_eq!(SUPPORT_EMAIL, "support@pitoolkit.com");
        assert!(is_plain_address(SUPPORT_EMAIL));
    }

    #[test]
    fn accepts_the_support_file_names_the_app_makes() {
        assert!(is_support_file_name("PIToolkit support 2026-11-27 1405.txt"));
        assert!(is_support_file_name("PIToolkit support 2026-11-27 1405 (2).txt"));
        assert!(is_support_file_name("PIToolkit support 2026-11-27 1405 (12).txt"));
    }

    #[test]
    fn refuses_any_other_name() {
        for name in [
            "",
            "Smith v Jones.txt",
            "PIToolkit support 2026-11-27 1405.docx",
            "PIToolkit support 2026-11-27 1405 Smith.txt",
            "PIToolkit support 2026-11-27 14:05.txt",
            "PIToolkit support 2026-11-27 1405 ().txt",
            "PIToolkit support 2026-11-27 1405 (0).txt",
            "PIToolkit support 2026-11-27 1405 (2.txt",
            "PIToolkit support 2026-11-27 1405 (2)(3).txt",
            "PIToolkit support 2026-11-2X 1405.txt",
            "PIToolkit support 2026-11-27 1405.txt?subject=x",
            "PIToolkit support 2026-11-27 1405 (99999999999999999999999999).txt",
            "PIToolkit support 2026-11-27 1405 (é).txt",
            "..\\PIToolkit support 2026-11-27 1405.txt",
        ] {
            assert!(!is_support_file_name(name), "{name:?} was accepted");
        }
    }

    #[test]
    fn builds_the_address_from_fixed_text_and_the_version() {
        let mailto = problem_report_mailto("0.3.0", Some("PIToolkit support 2026-11-27 1405.txt")).unwrap();
        assert!(mailto.starts_with("mailto:support@pitoolkit.com?subject=PIToolkit%200.3.0%3A%20problem%20report&body="));
        assert!(mailto.contains("%22PIToolkit%20support%202026-11-27%201405.txt%22"));
        assert!(mailto.contains("PIToolkit%20version%200.3.0"));
        assert!(mailto.contains("%0D%0A"));
        // Nothing that could end the address or the argument early.
        assert!(!mailto.contains(' ') && !mailto.contains('"') && !mailto.contains('\n'));
        assert_eq!(mailto.matches('&').count(), 1);
        assert_eq!(mailto.matches('?').count(), 1);
        // Short enough for any email program.
        assert!(mailto.len() < 1800, "{} characters", mailto.len());
    }

    #[test]
    fn works_without_a_file_name() {
        let mailto = problem_report_mailto("0.3.0-test.6", None).unwrap();
        assert!(mailto.contains("PIToolkit%200.3.0-test.6%3A"));
        assert!(mailto.contains("the%20support%20file%20you%20saved%20from%20PIToolkit"));
    }

    #[test]
    fn refuses_a_wrong_file_name_or_version() {
        assert!(problem_report_mailto("0.3.0", Some("Smith v Jones.txt")).is_err());
        assert!(problem_report_mailto("0.3.0&cc=someone@example.com", None).is_err());
        assert!(problem_report_mailto("", None).is_err());
    }

    #[test]
    fn body_says_what_to_do() {
        let text = body("0.3.0", Some("PIToolkit support 2026-11-27 1405.txt"));
        assert!(text.contains("What were you doing"));
        assert!(text.contains("PIToolkit cannot attach it for you"));
        assert!(text.contains("do not put client names or case details"));
        assert!(text.ends_with("PIToolkit version 0.3.0"));
    }
}
