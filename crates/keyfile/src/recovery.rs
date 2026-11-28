//! The recovery key: the records key itself, as 64 hexadecimal characters.
//!
//! Shown in 16 groups of 4, upper case. Read back tolerantly but without
//! guessing: spaces, line breaks and dashes between characters are ignored,
//! lower case is accepted, a leading `0x` (as a database tool shows a raw
//! key) is ignored, and the letters that can only have meant a digit are read
//! as it: `O` and `o` as `0`, `I`, `i` and `l` as `1`. None of those letters
//! is a hexadecimal digit, so none of this is ambiguous. Anything else is
//! refused, and a key that reads but is wrong is caught by its key ID.

use std::fmt;

use zeroize::Zeroizing;

use crate::format::{decode_hex, encode_hex, key_id_of};
use crate::RecordsKey;

/// The most characters read from a typed recovery key, separators included.
const MAX_TYPED_CHARS: usize = 400;

/// Why a typed recovery key could not be read. Holds no part of what was typed.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RecoveryKeyProblem {
    /// It does not have 64 characters once spaces and dashes are left out.
    WrongLength { digits: usize },
    /// The character at `position` (counting from 1, spaces included) is not
    /// one a recovery key uses.
    NotHex { position: usize },
}

impl fmt::Display for RecoveryKeyProblem {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            RecoveryKeyProblem::WrongLength { digits } => write!(
                f,
                "A recovery key has 64 letters and numbers, in 16 groups of 4. What was typed has {digits}. Check it against the printed sheet and try again."
            ),
            RecoveryKeyProblem::NotHex { position } => write!(
                f,
                "Character {position} of what was typed is not part of a recovery key, which uses only the numbers 0 to 9 and the letters A to F. Check it against the printed sheet and try again."
            ),
        }
    }
}

/// The hex digits in what was typed, in lower case, with separators left out
/// and look-alikes read as digits.
fn digits_of(typed: &str) -> Result<Zeroizing<Vec<u8>>, RecoveryKeyProblem> {
    if typed.chars().count() > MAX_TYPED_CHARS {
        return Err(RecoveryKeyProblem::WrongLength { digits: MAX_TYPED_CHARS });
    }
    // Room for every character, so the buffer never moves and leaves a copy behind.
    let mut digits = Zeroizing::new(Vec::with_capacity(typed.len()));
    let mut chars = typed.chars().enumerate().peekable();
    // A leading "0x", after any spaces.
    while chars.next_if(|(_, c)| c.is_whitespace()).is_some() {}
    let mut ahead = chars.clone();
    if matches!((ahead.next(), ahead.next()), (Some((_, '0')), Some((_, 'x' | 'X')))) {
        chars = ahead;
    }
    for (index, c) in chars {
        let digit = match c {
            c if c.is_whitespace() || c == '-' => continue,
            '0'..='9' | 'a'..='f' => c as u8,
            'A'..='F' => c.to_ascii_lowercase() as u8,
            'O' | 'o' => b'0',
            'I' | 'i' | 'l' => b'1',
            _ => return Err(RecoveryKeyProblem::NotHex { position: index + 1 }),
        };
        digits.push(digit);
    }
    Ok(digits)
}

pub(crate) fn parse_into(typed: &str, out: &mut [u8; 32]) -> Result<(), RecoveryKeyProblem> {
    let digits = digits_of(typed)?;
    if digits.len() != 64 {
        return Err(RecoveryKeyProblem::WrongLength { digits: digits.len() });
    }
    decode_hex(&digits, out, false).ok_or(RecoveryKeyProblem::WrongLength { digits: digits.len() })
}

pub(crate) fn groups(key: &RecordsKey) -> Zeroizing<String> {
    let hex = Zeroizing::new(encode_hex(key.as_bytes()).to_ascii_uppercase());
    let mut text = Zeroizing::new(String::with_capacity(64 + 15));
    for (i, group) in hex.as_bytes().chunks(4).enumerate() {
        if i > 0 {
            text.push(' ');
        }
        text.push_str(std::str::from_utf8(group).expect("hex is ASCII"));
    }
    text
}

pub(crate) fn sheet(key: &RecordsKey, made: &str) -> Zeroizing<String> {
    let groups = groups(key);
    let mut text = Zeroizing::new(String::with_capacity(160 + made.len()));
    text.push_str("PIToolkit recovery key\n");
    text.push_str(&format!("Made {made}, key ID {}\n\n", key_id_of(key)));
    for (i, group) in groups.split(' ').enumerate() {
        text.push_str(group);
        text.push(if i % 4 == 3 { '\n' } else { ' ' });
    }
    text
}

pub(crate) fn confirms_last_two_groups(key: &RecordsKey, typed: &str) -> bool {
    let Ok(digits) = digits_of(typed) else { return false };
    let expected = Zeroizing::new(encode_hex(&key.as_bytes()[28..]));
    digits.len() == 8 && digits.iter().zip(expected.as_bytes()).fold(0u8, |acc, (a, b)| acc | (a ^ b)) == 0
}
