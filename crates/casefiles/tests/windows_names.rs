//! Names that Windows treats differently from how they look. Each of these
//! got past the name cleaning once (found in testing, November 2026).

use casefiles::*;

/// Windows also reserves COM¹ COM² COM³ LPT¹ LPT² LPT³ (superscript digits),
/// and CONIN$ / CONOUT$. A file saved under such a name goes to a device.
#[test]
fn reserved_names_with_superscript_digits_and_console_names_are_guarded() {
    for name in ["COM¹.pdf", "lpt².txt", "COM³", "CONIN$", "CONOUT$", "conin$.txt"] {
        let cleaned = sanitize_file_name(name);
        assert_ne!(cleaned, name, "{name:?} is reserved on Windows but was left unchanged");
    }
}

/// Windows allows 255 UTF-16 units per name. 150 characters of emoji are 300.
#[test]
fn a_long_emoji_name_fits_in_what_windows_allows() {
    let name = format!("{}.pdf", "\u{1F600}".repeat(200));
    let cleaned = sanitize_file_name(&name);
    let units = cleaned.encode_utf16().count();
    assert!(units <= 255, "cleaned name is {units} UTF-16 units; Windows refuses more than 255");
}

/// When the extension part is itself over the limit the name is cut with no
/// trimming, so it can end in a space, which Windows drops.
#[test]
fn a_shortened_name_never_ends_in_a_space_or_dot() {
    let name = format!("a.{} cccc", "b".repeat(147));
    let cleaned = sanitize_file_name(&name);
    assert!(!cleaned.ends_with(' ') && !cleaned.ends_with('.'), "cleaned name ends in {:?}", cleaned.chars().last());
}

/// `%+1` is not valid percent-encoding, but `u8::from_str_radix` accepts a leading '+'.
#[test]
fn percent_decode_refuses_a_plus_sign_as_a_hex_digit() {
    assert!(percent_decode("%+1").is_err(), "decoded to {:?}", percent_decode("%+1"));
}
