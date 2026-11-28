//! Tests. A mistake in this crate locks someone out of their records for
//! good, so these check the library is called correctly, that a key file
//! once written keeps opening, and that every way a file can be wrong is
//! refused with the right outcome. All passwords and keys here are made up.

use std::fs;
use std::io;
use std::path::PathBuf;
use std::time::{Duration, Instant};

use super::file::{commit_with, write_with};
use super::format::{additional_data, argon2id, decode_hex, encode_hex};
use super::*;

/// The fixed key file kept in the repository, made by this code for 0.4.
const FIXTURE: &[u8] = include_bytes!("../tests/fixtures/pitoolkit-key-0.4.json");
const FIXTURE_PASSWORD: &str = "Lantern-harbour-1947";
const FIXTURE_KEY: &str = "660806fee66e8abc46cf47c612a96bb7b5b6fa6b36ee949bb6c2f0fe7d41ac66";
const FIXTURE_KEY_ID: &str = "F35F-A2ED-BC3B-8D60";

const PASSWORD: &str = "Quiet-orchard-road-12";
const OTHER_PASSWORD: &str = "Seventeen blue kites";

/// A throwaway folder under the system temp directory, removed on drop.
struct TempFolder(PathBuf);

impl TempFolder {
    fn new(label: &str) -> Self {
        let unique = format!("keyfile-test-{label}-{}-{:?}", std::process::id(), std::thread::current().id());
        let path = std::env::temp_dir().join(unique);
        let _ = fs::remove_dir_all(&path);
        fs::create_dir_all(&path).unwrap();
        TempFolder(path)
    }
    fn join(&self, name: &str) -> PathBuf {
        self.0.join(name)
    }
    fn names(&self) -> Vec<String> {
        let mut names: Vec<String> =
            fs::read_dir(&self.0).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        names
    }
}

impl Drop for TempFolder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn hex32(text: &str) -> [u8; 32] {
    let mut out = [0u8; 32];
    decode_hex(text.as_bytes(), &mut out, false).unwrap();
    out
}

fn fixture_key() -> RecordsKey {
    RecordsKey::from_recovery_key(FIXTURE_KEY).unwrap()
}

/// The fixture's JSON with one field replaced.
fn fixture_with(field: &str, value: serde_json::Value) -> Vec<u8> {
    let mut json: serde_json::Value = serde_json::from_slice(FIXTURE).unwrap();
    json[field] = value;
    serde_json::to_vec_pretty(&json).unwrap()
}

/// Changes one hex digit of a string field, keeping it the same length and case.
fn flip_digit(text: &str, at: usize) -> String {
    let mut chars: Vec<char> = text.chars().collect();
    chars[at] = match chars[at] {
        '0' => '1',
        'a' => 'b',
        'A' => 'B',
        '-' => panic!("not a digit"),
        c if c.is_ascii_digit() => '0',
        c if c.is_ascii_uppercase() => 'A',
        _ => 'a',
    };
    chars.into_iter().collect()
}

fn fixture_field(field: &str) -> String {
    let json: serde_json::Value = serde_json::from_slice(FIXTURE).unwrap();
    json[field].as_str().unwrap().to_string()
}

fn is_damaged<T>(result: &Result<T>) -> bool {
    matches!(result, Err(Error::Damaged { .. }))
}

// ---------------------------------------------------------------------------
// The library is called correctly.

/// RFC 9106 section 5.3: Argon2id, version 0x13, 32 KiB, 3 passes, 4 lanes.
#[test]
fn argon2id_gives_the_rfc_9106_test_vector() {
    let out = argon2id(&[0x01; 32], &[0x02; 16], KdfParams { m: 32, t: 3, p: 4 }, &[0x03; 8], &[0x04; 12]).unwrap();
    assert_eq!(encode_hex(&out[..]), "0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659");
}

#[test]
fn the_additional_data_is_the_documented_68_bytes() {
    let salt: [u8; 16] = core::array::from_fn(|i| i as u8);
    let id = KeyId([0xF3, 0x5F, 0xA2, 0xED, 0xBC, 0x3B, 0x8D, 0x60]);
    let ad = additional_data(KdfParams::WRITTEN, &salt, &id);
    let expected = [
        &b"PIToolkit key file\0"[..],
        &[0, 0, 0, 1],
        &[8],
        b"argon2id",
        &[0x00, 0x01, 0x00, 0x00],
        &[0, 0, 0, 3],
        &[0, 0, 0, 4],
        &salt,
        &id.0,
    ]
    .concat();
    assert_eq!(ad.len(), 68);
    assert_eq!(&ad[..], &expected[..]);
}

#[test]
fn the_key_id_is_hmac_sha256_of_the_label_cut_to_8_bytes() {
    let key = fixture_key();
    let mac = ring::hmac::sign(&ring::hmac::Key::new(ring::hmac::HMAC_SHA256, &hex32(FIXTURE_KEY)), b"PIToolkit key id");
    assert_eq!(key.key_id().0, mac.as_ref()[..8]);
    assert_eq!(key.key_id().to_string(), FIXTURE_KEY_ID);
}

// ---------------------------------------------------------------------------
// A key file made by 0.4 must open forever.

#[test]
fn the_key_file_made_by_0_4_still_opens() {
    let file = KeyFile::from_bytes(FIXTURE).unwrap();
    assert_eq!(file.kdf(), KdfParams { m: 65536, t: 3, p: 4 });
    assert_eq!(file.key_id().to_string(), FIXTURE_KEY_ID);
    let key = file.unlock(FIXTURE_PASSWORD).unwrap();
    assert_eq!(key.as_bytes(), &hex32(FIXTURE_KEY));
    // And through the file on disk, as the app will read it.
    let folder = TempFolder::new("fixture");
    let path = folder.join(KEY_FILE);
    fs::write(&path, FIXTURE).unwrap();
    assert_eq!(read(&path).unwrap().unlock(FIXTURE_PASSWORD).unwrap().as_bytes(), &hex32(FIXTURE_KEY));
    // Its recovery key belongs to it.
    assert_eq!(file.recover(&fixture_key().recovery_groups()).unwrap().as_bytes(), &hex32(FIXTURE_KEY));
}

#[test]
fn this_version_writes_the_fixture_byte_for_byte() {
    // The layout must not drift: what is read is written back unchanged.
    assert_eq!(KeyFile::from_bytes(FIXTURE).unwrap().to_bytes(), FIXTURE);
}

// ---------------------------------------------------------------------------
// Round trips.

#[test]
fn make_unlock_change_password_recover_and_make_again() {
    let folder = TempFolder::new("round-trip");
    let path = folder.join(KEY_FILE);

    // Make.
    let (key, file) = new_key_and_file(PASSWORD).unwrap();
    let original = *key.as_bytes();
    write(&path, &file).unwrap();
    assert_eq!(folder.names(), vec![KEY_FILE]);

    // Unlock.
    let file = read(&path).unwrap();
    assert_eq!(file.unlock(PASSWORD).unwrap().as_bytes(), &original);
    assert_eq!(file.key_id(), key.key_id());

    // Change the password: the same key, wrapped afresh.
    let changed = file.change_password(PASSWORD, OTHER_PASSWORD).unwrap();
    write(&path, &changed).unwrap();
    let changed = read(&path).unwrap();
    assert_ne!(changed, file, "a new salt and nonce");
    assert_eq!(changed.key_id(), file.key_id());
    assert_eq!(changed.unlock(OTHER_PASSWORD).unwrap().as_bytes(), &original);
    assert_eq!(changed.unlock(PASSWORD).err(), Some(Error::WrongPasswordOrDamaged));
    assert_eq!(folder.names(), vec![KEY_FILE]);

    // Changing it with the wrong old password changes nothing.
    assert_eq!(changed.change_password(PASSWORD, "Another-new-one-99").err(), Some(Error::WrongPasswordOrDamaged));

    // Forgotten password: the recovery key and a new password.
    let typed = key.recovery_groups().to_lowercase();
    assert_eq!(changed.recover(&typed).unwrap().as_bytes(), &original);
    let reset = changed.reset_password(&typed, "A third password, at last").unwrap();
    write(&path, &reset).unwrap();
    assert_eq!(read(&path).unwrap().unlock("A third password, at last").unwrap().as_bytes(), &original);

    // Re-make from the recovery key alone, as when the key file is lost.
    fs::remove_file(&path).unwrap();
    assert_eq!(read(&path).err(), Some(Error::Missing { file: KEY_FILE.into() }));
    let recovered = RecordsKey::from_recovery_key(&key.recovery_groups()).unwrap();
    write(&path, &KeyFile::create(&recovered, PASSWORD).unwrap()).unwrap();
    let remade = read(&path).unwrap();
    assert_eq!(remade.key_id(), key.key_id());
    assert_eq!(remade.unlock(PASSWORD).unwrap().as_bytes(), &original);
}

#[test]
fn two_new_keys_differ_and_so_do_their_key_ids() {
    let a = RecordsKey::generate().unwrap();
    let b = RecordsKey::generate().unwrap();
    assert_ne!(a.as_bytes(), b.as_bytes());
    assert_ne!(a.as_bytes(), &[0u8; 32]);
    assert_ne!(a.key_id(), b.key_id());
}

#[test]
fn the_same_key_wrapped_twice_gives_different_files_with_the_same_key_id() {
    let key = fixture_key();
    let one = KeyFile::create(&key, PASSWORD).unwrap();
    let two = KeyFile::create(&key, PASSWORD).unwrap();
    assert_ne!(one.to_bytes(), two.to_bytes());
    assert_eq!(one.key_id().to_string(), FIXTURE_KEY_ID);
    assert_eq!(two.key_id().to_string(), FIXTURE_KEY_ID);
}

// ---------------------------------------------------------------------------
// Wrong passwords and changed files.

#[test]
fn a_wrong_password_is_refused() {
    let file = KeyFile::from_bytes(FIXTURE).unwrap();
    for wrong in ["Lantern-harbour-1948", "lantern-harbour-1947", "Lantern-harbour-1947 ", "", "x"] {
        assert_eq!(file.unlock(wrong).err(), Some(Error::WrongPasswordOrDamaged), "{wrong:?}");
    }
}

#[test]
fn passwords_are_used_exactly_as_typed() {
    // Not trimmed.
    let key = fixture_key();
    let spaced = KeyFile::create(&key, "  spaces around it  ").unwrap();
    assert!(spaced.unlock("  spaces around it  ").is_ok());
    assert_eq!(spaced.unlock("spaces around it").err(), Some(Error::WrongPasswordOrDamaged));
    // Not normalised: "é" as one code point and as "e" plus an accent are different passwords.
    let composed = "caf\u{e9}-terrace-9";
    let decomposed = "cafe\u{301}-terrace-9";
    let file = KeyFile::create(&key, composed).unwrap();
    assert!(file.unlock(composed).is_ok());
    assert_eq!(file.unlock(decomposed).err(), Some(Error::WrongPasswordOrDamaged));
}

#[test]
fn changing_any_field_makes_unlocking_fail() {
    use serde_json::json;
    let mut cases: Vec<(String, Vec<u8>)> = vec![
        ("m".into(), fixture_with("m", json!(65537))),
        ("t".into(), fixture_with("t", json!(4))),
        ("p".into(), fixture_with("p", json!(3))),
        ("p".into(), fixture_with("p", json!(1))),
    ];
    for field in ["salt", "nonce", "wrapped", "keyId"] {
        let text = fixture_field(field);
        for at in [0, text.len() - 1] {
            cases.push((format!("{field}[{at}]"), fixture_with(field, json!(flip_digit(&text, at)))));
        }
    }
    for (what, bytes) in &cases {
        let outcome = KeyFile::from_bytes(bytes).and_then(|f| f.unlock(FIXTURE_PASSWORD));
        assert_eq!(outcome.err(), Some(Error::WrongPasswordOrDamaged), "{what}");
    }
}

#[test]
fn every_field_changed_in_kind_is_damaged() {
    use serde_json::json;
    let cases: Vec<(&str, serde_json::Value)> = vec![
        ("format", json!(0)),
        ("format", json!("1")),
        ("format", json!(1.5)),
        ("format", json!(-1)),
        ("format", json!(null)),
        ("kdf", json!("argon2i")),
        ("kdf", json!("Argon2id")),
        ("kdf", json!(1)),
        ("m", json!("65536")),
        ("m", json!(65536.5)),
        ("m", json!(-65536)),
        ("t", json!(null)),
        ("salt", json!(fixture_field("salt").to_uppercase())),
        ("salt", json!(&fixture_field("salt")[2..])),
        ("salt", json!(format!("{}00", fixture_field("salt")))),
        ("salt", json!("")),
        ("salt", json!(42)),
        ("nonce", json!(format!("{}0", fixture_field("nonce")))),
        ("nonce", json!("zz25d31906709a7e4d725da5")),
        ("wrapped", json!(&fixture_field("wrapped")[..64])),
        ("wrapped", json!("x".repeat(3000))),
        ("keyId", json!("f35f-a2ed-bc3b-8d60")),
        ("keyId", json!("F35FA2EDBC3B8D60")),
        ("keyId", json!("F35F-A2ED-BC3B-8D6")),
        ("keyId", json!("F35F-A2ED-BC3B-8D600")),
        ("keyId", json!("F35F A2ED BC3B 8D60")),
    ];
    for (field, value) in cases {
        let bytes = fixture_with(field, value.clone());
        assert!(is_damaged(&KeyFile::from_bytes(&bytes)), "{field} = {value}: {:?}", KeyFile::from_bytes(&bytes));
    }
}

#[test]
fn a_missing_extra_or_repeated_field_is_damaged() {
    let json: serde_json::Value = serde_json::from_slice(FIXTURE).unwrap();
    for field in json.as_object().unwrap().keys() {
        let mut less = json.clone();
        less.as_object_mut().unwrap().remove(field);
        let result = KeyFile::from_bytes(&serde_json::to_vec(&less).unwrap());
        assert!(is_damaged(&result), "without {field}: {result:?}");
    }
    let mut more = json.clone();
    more["note"] = serde_json::json!("hello");
    assert!(is_damaged(&KeyFile::from_bytes(&serde_json::to_vec(&more).unwrap())));

    // The same field twice: the strict read sees it, even though a loose JSON read would keep the last.
    let text = String::from_utf8(FIXTURE.to_vec()).unwrap();
    let twice = text.replacen("\"m\": 65536,", "\"m\": 65536,\n  \"m\": 65536,", 1);
    assert_ne!(twice, text);
    assert!(is_damaged(&KeyFile::from_bytes(twice.as_bytes())));
}

#[test]
fn every_cut_short_copy_of_the_file_is_damaged() {
    let whole = KeyFile::from_bytes(FIXTURE).unwrap();
    for len in 0..FIXTURE.len() {
        let part = &FIXTURE[..len];
        let result = KeyFile::from_bytes(part);
        if part.trim_ascii() == FIXTURE.trim_ascii() {
            // Only the final new line is gone.
            assert_eq!(result.as_ref(), Ok(&whole), "length {len}");
        } else {
            assert!(is_damaged(&result), "length {len}: {result:?}");
        }
    }
}

#[test]
fn empty_not_json_and_huge_files_are_damaged_without_reading_them_all() {
    for bytes in [&b""[..], b"   \n", b"\xEF\xBB\xBF", b"hello", b"[1, 2, 3]", b"\"format\"", b"{}", b"null", b"\xFF\xFE{\x00"] {
        let result = KeyFile::from_bytes(bytes);
        assert!(is_damaged(&result), "{bytes:?}: {result:?}");
    }

    let folder = TempFolder::new("huge");
    let path = folder.join(KEY_FILE);
    let mut huge = FIXTURE.to_vec();
    huge.resize(10 * 1024 * 1024, b' ');
    fs::write(&path, &huge).unwrap();
    let started = Instant::now();
    assert_eq!(read(&path).err(), Some(Error::Damaged { reason: "it is far too large" }));
    assert_eq!(KeyFile::from_bytes(&huge).err(), Some(Error::Damaged { reason: "it is far too large" }));
    assert!(started.elapsed() < Duration::from_secs(1), "{:?}", started.elapsed());

    // A folder where the file should be.
    let folder_instead = folder.join("pitoolkit-key-folder.json");
    fs::create_dir(&folder_instead).unwrap();
    assert!(is_damaged(&read(&folder_instead)));
}

#[test]
fn a_byte_order_mark_from_an_editor_is_accepted() {
    let with_mark = [&b"\xEF\xBB\xBF"[..], FIXTURE].concat();
    assert_eq!(KeyFile::from_bytes(&with_mark).unwrap(), KeyFile::from_bytes(FIXTURE).unwrap());
}

#[test]
fn windows_line_ends_from_an_editor_are_accepted() {
    let text = String::from_utf8(FIXTURE.to_vec()).unwrap();
    assert!(!text.contains('\r'), "the fixture must be checked out byte for byte (see .gitattributes)");
    let crlf = text.replace('\n', "\r\n");
    assert_eq!(KeyFile::from_bytes(crlf.as_bytes()).unwrap(), KeyFile::from_bytes(FIXTURE).unwrap());
}

#[test]
fn a_newer_format_is_reported_as_newer_and_the_file_is_left_alone() {
    let folder = TempFolder::new("newer");
    let path = folder.join(KEY_FILE);
    let newer = br#"{"format": 2, "kdf": "something-new", "lanes": [1, 2], "wrapped": "zz"}"#;
    fs::write(&path, newer).unwrap();
    assert_eq!(read(&path).err(), Some(Error::Newer { format: 2 }));
    assert_eq!(tidy(&path).unwrap(), Tidied::Nothing);
    assert_eq!(fs::read(&path).unwrap(), newer);
    assert_eq!(KeyFile::from_bytes(&fixture_with("format", serde_json::json!(2))).err(), Some(Error::Newer { format: 2 }));
    assert_eq!(
        KeyFile::from_bytes(br#"{"format": 18446744073709551615}"#).err(),
        Some(Error::Newer { format: u64::MAX })
    );
    assert!(Error::Newer { format: 2 }.to_string().contains("newer version of PIToolkit"));
}

#[test]
fn settings_outside_the_bounds_are_refused_before_any_slow_work() {
    use serde_json::json;
    let cases = [
        ("m", json!(u32::MAX)),
        ("m", json!(4_194_304)),
        ("m", json!(262_145)),
        ("m", json!(65_535)),
        ("m", json!(8)),
        ("m", json!(0)),
        ("m", json!(u64::MAX)),
        ("t", json!(u32::MAX)),
        ("t", json!(9)),
        ("t", json!(2)),
        ("t", json!(0)),
        ("p", json!(u32::MAX)),
        ("p", json!(9)),
        ("p", json!(0)),
    ];
    for (field, value) in cases {
        let bytes = fixture_with(field, value.clone());
        let started = Instant::now();
        let result = KeyFile::from_bytes(&bytes).and_then(|f| f.unlock(FIXTURE_PASSWORD));
        let took = started.elapsed();
        assert!(is_damaged(&result), "{field} = {value}: {result:?}");
        assert!(took < Duration::from_millis(50), "{field} = {value} took {took:?}");
    }
    // The ends of the ranges are accepted.
    for (m, t, p) in [(65536, 3, 1), (262144, 8, 8)] {
        assert!(KdfParams { m, t, p }.accepted());
    }
    assert!(KdfParams::WRITTEN.accepted());
}

// ---------------------------------------------------------------------------
// Writing: a good key file is always on disk.

#[test]
fn a_leftover_new_file_beside_a_good_key_file_is_removed_and_the_key_file_kept() {
    let folder = TempFolder::new("leftover");
    let path = folder.join(KEY_FILE);
    fs::write(&path, FIXTURE).unwrap();
    // A whole one (stopped before the rename) and a partial one (stopped while writing).
    for leftover in [KeyFile::create(&fixture_key(), PASSWORD).unwrap().to_bytes(), FIXTURE[..40].to_vec()] {
        fs::write(new_path(&path), &leftover).unwrap();
        assert_eq!(tidy(&path).unwrap(), Tidied::RemovedLeftover);
        assert_eq!(folder.names(), vec![KEY_FILE]);
        assert_eq!(fs::read(&path).unwrap(), FIXTURE);
        assert!(read(&path).unwrap().unlock(FIXTURE_PASSWORD).is_ok());
    }
    assert_eq!(tidy(&path).unwrap(), Tidied::Nothing);
    assert_eq!(fs::read(&path).unwrap(), FIXTURE);
}

#[test]
fn a_lone_new_file_is_removed() {
    let folder = TempFolder::new("lone");
    let path = folder.join(KEY_FILE);
    fs::write(new_path(&path), FIXTURE).unwrap();
    assert_eq!(folder.names(), vec![format!("{KEY_FILE}.new")]);
    assert_eq!(tidy(&path).unwrap(), Tidied::RemovedLeftover);
    assert!(folder.names().is_empty());
    assert_eq!(tidy(&path).unwrap(), Tidied::Nothing);
}

#[test]
fn tidy_leaves_a_folder_named_like_the_new_file_alone() {
    let folder = TempFolder::new("tidy-folder");
    let path = folder.join(KEY_FILE);
    fs::create_dir(new_path(&path)).unwrap();
    assert_eq!(tidy(&path).unwrap(), Tidied::Nothing);
    assert!(new_path(&path).is_dir());
}

#[test]
fn the_new_file_sits_beside_the_real_one() {
    let path = PathBuf::from("records").join("PIToolkit backup 2026-11-28.db.key");
    assert_eq!(new_path(&path), PathBuf::from("records").join("PIToolkit backup 2026-11-28.db.key.new"));
}

#[test]
fn a_failed_rename_leaves_the_old_key_file_exactly_as_it_was() {
    let folder = TempFolder::new("rename-fails");
    let path = folder.join(KEY_FILE);
    fs::write(&path, FIXTURE).unwrap();
    let changed = KeyFile::from_bytes(FIXTURE).unwrap().change_password(FIXTURE_PASSWORD, PASSWORD).unwrap();

    for kind in [io::ErrorKind::PermissionDenied, io::ErrorKind::Other] {
        let mut calls = 0;
        let result = write_with(&path, &changed, &mut |_, _| {
            calls += 1;
            Err(io::Error::new(kind, "in use by another program"))
        });
        let Err(Error::Io { action, file, detail, .. }) = result else { panic!("{result:?}") };
        assert_eq!((action, file.as_str()), ("put in place", KEY_FILE));
        assert!(detail.contains("in use by another program"));
        // "Access denied" is tried again, as a scanner may hold a new file for a moment; nothing else is.
        assert_eq!(calls, if kind == io::ErrorKind::PermissionDenied { 5 } else { 1 }, "{kind:?}");
        assert_eq!(folder.names(), vec![KEY_FILE], "no .new is left");
        assert_eq!(fs::read(&path).unwrap(), FIXTURE);
        assert!(read(&path).unwrap().unlock(FIXTURE_PASSWORD).is_ok());
    }
}

#[test]
fn a_rename_refused_for_a_moment_is_tried_again() {
    let folder = TempFolder::new("rename-retry");
    let path = folder.join(KEY_FILE);
    fs::write(&path, FIXTURE).unwrap();
    let changed = KeyFile::from_bytes(FIXTURE).unwrap().change_password(FIXTURE_PASSWORD, PASSWORD).unwrap();
    let mut calls = 0;
    write_with(&path, &changed, &mut |from, to| {
        calls += 1;
        if calls < 3 {
            Err(io::Error::from(io::ErrorKind::PermissionDenied))
        } else {
            fs::rename(from, to)
        }
    })
    .unwrap();
    assert_eq!(calls, 3);
    assert_eq!(folder.names(), vec![KEY_FILE]);
    assert!(read(&path).unwrap().unlock(PASSWORD).is_ok());
}

#[test]
fn only_a_whole_checked_new_file_is_ever_put_in_place() {
    let folder = TempFolder::new("commit");
    let path = folder.join(KEY_FILE);
    fs::write(&path, FIXTURE).unwrap();
    let mut never = |_: &std::path::Path, _: &std::path::Path| -> io::Result<()> { panic!("must not rename") };

    // No .new at all.
    assert!(matches!(commit_with(&path, &mut never), Err(Error::Missing { .. })));
    // A partial .new from an earlier crash.
    fs::write(new_path(&path), &FIXTURE[..100]).unwrap();
    assert!(is_damaged(&commit_with(&path, &mut never)));
    assert_eq!(fs::read(&path).unwrap(), FIXTURE);

    // A whole one, in two steps, as turning encryption on will do.
    let changed = KeyFile::from_bytes(FIXTURE).unwrap().change_password(FIXTURE_PASSWORD, PASSWORD).unwrap();
    write_new(&path, &changed).unwrap();
    assert_eq!(fs::read(&path).unwrap(), FIXTURE, "writing .new does not touch the real file");
    commit_new(&path).unwrap();
    assert_eq!(folder.names(), vec![KEY_FILE]);
    assert_eq!(read(&path).unwrap(), changed);
}

#[test]
fn a_key_file_is_made_where_there_was_none() {
    let folder = TempFolder::new("first");
    let path = folder.join(KEY_FILE);
    write(&path, &KeyFile::from_bytes(FIXTURE).unwrap()).unwrap();
    assert_eq!(fs::read(&path).unwrap(), FIXTURE);
    assert_eq!(folder.names(), vec![KEY_FILE]);
}

#[test]
fn a_folder_that_cannot_be_written_is_reported_with_the_file_name_only() {
    let folder = TempFolder::new("no-folder");
    let path = folder.join("not-there").join(KEY_FILE);
    let result = write(&path, &KeyFile::from_bytes(FIXTURE).unwrap());
    let Err(Error::Io { file, .. }) = &result else { panic!("{result:?}") };
    assert_eq!(file, &format!("{KEY_FILE}.new"));
    assert!(!result.unwrap_err().to_string().contains("not-there"));
}

// ---------------------------------------------------------------------------
// The recovery key.

#[test]
fn the_recovery_key_is_shown_as_16_groups_of_4() {
    let groups = fixture_key().recovery_groups();
    assert_eq!(
        groups.as_str(),
        "6608 06FE E66E 8ABC 46CF 47C6 12A9 6BB7 B5B6 FA6B 36EE 949B B6C2 F0FE 7D41 AC66"
    );
}

#[test]
fn the_printed_sheet_has_the_date_the_key_id_and_the_key() {
    let sheet = fixture_key().recovery_sheet("2026-11-28");
    assert_eq!(
        sheet.as_str(),
        "PIToolkit recovery key\n\
         Made 2026-11-28, key ID F35F-A2ED-BC3B-8D60\n\
         \n\
         6608 06FE E66E 8ABC\n\
         46CF 47C6 12A9 6BB7\n\
         B5B6 FA6B 36EE 949B\n\
         B6C2 F0FE 7D41 AC66\n"
    );
}

#[test]
fn recovery_keys_are_read_as_people_type_them() {
    let expected = hex32(FIXTURE_KEY);
    let groups = fixture_key().recovery_groups().to_string();
    let forms = [
        groups.clone(),
        groups.to_lowercase(),
        groups.replace(' ', ""),
        groups.replace(' ', "-"),
        groups.replace(' ', "  "),
        format!("  {groups}\n"),
        groups.replacen(' ', "\n", 3).replace(' ', "\t"),
        format!("0x{}", FIXTURE_KEY),
        format!(" 0X{}", FIXTURE_KEY.to_uppercase()),
        // Look-alikes: O for 0, l or I for 1.
        groups.replace('0', "O"),
        groups.replace('0', "o").replace('1', "l"),
        groups.replace('1', "I"),
        groups.replace('1', "i"),
    ];
    let file = KeyFile::from_bytes(FIXTURE).unwrap();
    for form in &forms {
        assert_eq!(RecordsKey::from_recovery_key(form).unwrap().as_bytes(), &expected, "{form:?}");
        assert!(file.recover(form).is_ok(), "{form:?}");
    }
}

#[test]
fn malformed_recovery_keys_are_refused_with_a_reason() {
    use RecoveryKeyProblem::*;
    let cases = [
        ("", WrongLength { digits: 0 }),
        ("   ", WrongLength { digits: 0 }),
        (&FIXTURE_KEY[..63], WrongLength { digits: 63 }),
        (&format!("{FIXTURE_KEY}0"), WrongLength { digits: 65 }),
        (&format!("{FIXTURE_KEY}{FIXTURE_KEY}"), WrongLength { digits: 128 }),
        (&format!("G{}", &FIXTURE_KEY[1..]), NotHex { position: 1 }),
        (&format!("{}_", &FIXTURE_KEY[..10]), NotHex { position: 11 }),
        ("6608 06FE E66E 8ABC 46CF 47C6 12A9 6BB7 B5B6 FA6B 36EE 949B B6C2 F0FE 7D41 AC6S", NotHex { position: 79 }),
        // "x" counts only as part of a leading 0x.
        (&format!("{}0x{}", &FIXTURE_KEY[..2], &FIXTURE_KEY[2..]), NotHex { position: 4 }),
        ("0x", WrongLength { digits: 0 }),
        // Letters a person might write that are not look-alikes of one digit only.
        (&format!("{}S", &FIXTURE_KEY[..63]), NotHex { position: 64 }),
        (&format!("{}Z", &FIXTURE_KEY[..63]), NotHex { position: 64 }),
        (&format!("{}L", &FIXTURE_KEY[..63]), NotHex { position: 64 }),
        (&format!("{}\u{663}", &FIXTURE_KEY[..63]), NotHex { position: 64 }),
    ];
    for (typed, problem) in cases {
        assert_eq!(RecordsKey::from_recovery_key(typed).err(), Some(Error::RecoveryKey(problem)), "{typed:?}");
    }
    let long = "0".repeat(100_000);
    assert!(matches!(RecordsKey::from_recovery_key(&long), Err(Error::RecoveryKey(WrongLength { .. }))));
}

#[test]
fn one_wrong_character_anywhere_is_caught_by_the_key_id() {
    let file = KeyFile::from_bytes(FIXTURE).unwrap();
    for at in 0..64 {
        let typed = flip_digit(FIXTURE_KEY, at);
        assert_eq!(file.recover(&typed).err(), Some(Error::RecoveryKeyNotForThisFile), "at {at}");
    }
    // Two groups swapped.
    let swapped = format!("{}{}{}", &FIXTURE_KEY[4..8], &FIXTURE_KEY[..4], &FIXTURE_KEY[8..]);
    assert_eq!(file.recover(&swapped).err(), Some(Error::RecoveryKeyNotForThisFile));
    // A good recovery key for different records.
    let other = RecordsKey::generate().unwrap();
    assert_eq!(file.recover(&other.recovery_groups()).err(), Some(Error::RecoveryKeyNotForThisFile));
    // Resetting the password with it changes nothing.
    assert_eq!(file.reset_password(&other.recovery_groups(), PASSWORD).err(), Some(Error::RecoveryKeyNotForThisFile));
}

#[test]
fn the_last_two_groups_are_checked_when_typed_back() {
    let key = fixture_key();
    for good in ["7D41 AC66", "7d41ac66", "7D41-AC66", " 7D41  AC66 ", "7D4l AC66"] {
        assert!(key.confirms_last_two_groups(good), "{good:?}");
    }
    for bad in ["", "7D41", "7D41 AC67", "AC66 7D41", "F0FE 7D41", "7D41 AC66 0", "7D41 AC6G", "6608 06FE"] {
        assert!(!key.confirms_last_two_groups(bad), "{bad:?}");
    }
    assert!(!key.confirms_last_two_groups(&key.recovery_groups()), "the whole key is not the last two groups");
}

// ---------------------------------------------------------------------------
// The password rule.

#[test]
fn a_password_needs_ten_characters_counted_as_characters_not_bytes() {
    assert_eq!(check_password(""), Err(PasswordProblem::TooShort { chars: 0 }));
    assert_eq!(check_password("123456789"), Err(PasswordProblem::TooShort { chars: 9 }));
    assert_eq!(check_password("1234567890"), Ok(()));
    // Nine accented letters are 18 bytes but nine characters.
    assert_eq!(check_password(&"\u{e9}".repeat(9)), Err(PasswordProblem::TooShort { chars: 9 }));
    assert_eq!(check_password(&"\u{e9}".repeat(10)), Ok(()));
    assert_eq!(check_password("          "), Ok(()), "nothing but the length is judged");
    assert_eq!(
        PasswordProblem::TooShort { chars: 7 }.to_string(),
        "The password must be at least 10 characters long. This one has 7."
    );
}

#[test]
fn a_short_password_is_refused_before_any_slow_work() {
    let file = KeyFile::from_bytes(FIXTURE).unwrap();
    let short = Error::Password(PasswordProblem::TooShort { chars: 5 });
    let started = Instant::now();
    assert_eq!(new_key_and_file("short").err(), Some(short.clone()));
    assert_eq!(KeyFile::create(&fixture_key(), "short").err(), Some(short.clone()));
    assert_eq!(file.change_password(FIXTURE_PASSWORD, "short").err(), Some(short.clone()));
    assert_eq!(file.reset_password(FIXTURE_KEY, "short").err(), Some(short));
    assert!(started.elapsed() < Duration::from_millis(50), "{:?}", started.elapsed());
    // Unlocking never applies the rule: a short password is simply wrong.
    assert_eq!(file.unlock("short").err(), Some(Error::WrongPasswordOrDamaged));
}

// ---------------------------------------------------------------------------
// Nothing secret is ever printed.

fn contains_bytes(haystack: &[u8], needle: &[u8]) -> bool {
    haystack.windows(needle.len()).any(|w| w == needle)
}

#[test]
fn no_error_or_debug_output_holds_the_key_or_the_password() {
    let key = fixture_key();
    let file = KeyFile::from_bytes(FIXTURE).unwrap();
    let typo = flip_digit(FIXTURE_KEY, 10);
    let mut printed: Vec<String> = vec![
        format!("{key:?}"),
        format!("{file:?}"),
        format!("{:?}", file.key_id()),
        format!("{:?}", file.unlock(FIXTURE_PASSWORD)),
        format!("{:?}", file.recover(FIXTURE_KEY)),
    ];
    let errors: Vec<Error> = vec![
        file.unlock("Lantern-harbour-1948").unwrap_err(),
        file.recover(&typo).unwrap_err(),
        RecordsKey::from_recovery_key(&FIXTURE_KEY[..60]).unwrap_err(),
        RecordsKey::from_recovery_key(&format!("{}G", &FIXTURE_KEY[..63])).unwrap_err(),
        file.change_password(FIXTURE_PASSWORD, "Lantern").unwrap_err(),
        KeyFile::from_bytes(&FIXTURE[..200]).unwrap_err(),
        KeyFile::from_bytes(&fixture_with("m", serde_json::json!(1))).unwrap_err(),
        KeyFile::from_bytes(&fixture_with("format", serde_json::json!(7))).unwrap_err(),
        read(&TempFolder::new("print").join(KEY_FILE)).unwrap_err(),
    ];
    for error in &errors {
        printed.push(format!("{error:?}"));
        printed.push(error.to_string());
    }
    let groups = key.recovery_groups();
    let secrets: Vec<Vec<u8>> = vec![
        FIXTURE_PASSWORD.as_bytes().to_vec(),
        "Lantern".as_bytes().to_vec(),
        FIXTURE_KEY.as_bytes().to_vec(),
        FIXTURE_KEY.to_uppercase().into_bytes(),
        typo.clone().into_bytes(),
        FIXTURE_KEY.as_bytes()[..16].to_vec(),
        groups.as_bytes()[..14].to_vec(),
        key.as_bytes().to_vec(),
        key.as_bytes()[..8].to_vec(),
        format!("{:?}", key.as_bytes()).into_bytes(),
        format!("{:?}", &key.as_bytes()[..4]).trim_end_matches(']').as_bytes().to_vec(),
    ];
    for text in &printed {
        for secret in &secrets {
            assert!(!contains_bytes(text.as_bytes(), secret), "{text:?} shows a secret");
        }
    }
}

// ---------------------------------------------------------------------------
// How long it takes.

/// Run with `cargo test --release -- --nocapture how_long` for the number.
#[test]
fn how_long_one_unlock_takes() {
    let file = KeyFile::from_bytes(FIXTURE).unwrap();
    file.unlock(FIXTURE_PASSWORD).unwrap();
    let started = Instant::now();
    let runs = 3;
    for _ in 0..runs {
        file.unlock(FIXTURE_PASSWORD).unwrap();
    }
    let each = started.elapsed() / runs;
    let build = if cfg!(debug_assertions) { "test build" } else { "release build" };
    eprintln!("One unlock (Argon2id, 64 MiB, 3 passes, 4 lanes) took {each:?} ({build}).");
    assert!(each < Duration::from_secs(10), "{each:?}");
}
