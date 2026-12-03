//! Opens HMP 2 sealed letters (HMP-2.md Section 4.8, HIP-0002) and checks composite signatures (Section 1.3) as an
//! independent implementation.
//!
//! Written from the specification, with libraries that share no code with the TypeScript implementation:
//! X-Wing from RustCrypto (`x-wing`), XChaCha20-Poly1305, HKDF and SHA-256 from RustCrypto, and the drand time
//! lock from `tlock_age` (tlock-rs) instead of tlock-js. No cryptographic primitive is defined here.
//!
//!   K_t      = 32 bytes, time-locked to a drand quicknet round (age file with one tlock stanza)
//!   K_r      = 32 bytes, wrapped for each slot (X-Wing key slot or letter-code slot)
//!   K        = HKDF-SHA256(K_r || K_t, no salt, info "HMP:LETTER_KEY:2")
//!   payload  = nonce(24) || XChaCha20-Poly1305(K, nonce, pad(JCS(content)), aad = "HMP:LETTER:2" 0x00 network 0x00 open_after)
//!
//! Usage:
//!   hmp2-letters vectors tests/protocol-vectors/v2
//!   hmp2-letters open letter-event.json --network humanity (--secret-key B64 | --code CODE) (--time-key B64 | --signature HEX)

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use chacha20poly1305::{
    aead::{Aead, KeyInit, Payload},
    XChaCha20Poly1305, XNonce,
};
use hkdf::Hkdf;
use serde_json::{Map, Value};
use sha2::Sha256;
use std::{fs, process::ExitCode};
use x_wing::{Ciphertext, Decapsulate, DecapsulationKey};

mod composite;

const SCHEME: &str = "hmp-letter-1";
const QUICKNET_CHAIN_HASH: &str = "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971";
const SEP_LETTER: &str = "HMP:LETTER:2";
const SEP_LETTER_KEY: &str = "HMP:LETTER_KEY:2";
const SEP_LETTER_SLOT: &str = "HMP:LETTER_SLOT:2";
const SEP_LETTER_CODE: &str = "HMP:LETTER_CODE:2";
const CROCKFORD: &str = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE_LENGTH: usize = 30;
const CONTENT_KEYS: [&str; 5] = ["to", "from", "body", "language", "written_at"];

/// Why a letter did not open; the same codes as the TypeScript implementation and the test vectors.
#[derive(Debug, PartialEq)]
enum Failure {
    BadCode,
    NotRecipient,
    TimeLocked,
    Damaged,
}

impl Failure {
    fn code(&self) -> &'static str {
        match self {
            Failure::BadCode => "bad_code",
            Failure::NotRecipient => "not_recipient",
            Failure::TimeLocked => "time_locked",
            Failure::Damaged => "damaged",
        }
    }
}

enum Opener {
    SecretKey(Vec<u8>),
    Code(String),
}

enum Time {
    /// K_t itself, which the writer keeps.
    Key(Vec<u8>),
    /// The quicknet beacon signature of the letter's round, once that round is public.
    Signature(Vec<u8>),
}

fn b64(s: &str) -> Result<Vec<u8>, Failure> {
    URL_SAFE_NO_PAD.decode(s).map_err(|_| Failure::Damaged)
}

fn domain_input(sep: &str, data: &[u8]) -> Vec<u8> {
    let mut out = sep.as_bytes().to_vec();
    out.push(0);
    out.extend_from_slice(data);
    out
}

fn hkdf32(ikm: &[u8], salt: Option<&[u8]>, info: &str) -> [u8; 32] {
    let mut out = [0u8; 32];
    Hkdf::<Sha256>::new(salt, ikm).expand(info.as_bytes(), &mut out).expect("32 bytes is a valid HKDF length");
    out
}

/// nonce(24) || ciphertext-and-tag, as used for slots and the payload.
fn open_box(key: &[u8], sealed: &[u8], aad: &[u8]) -> Option<Vec<u8>> {
    if sealed.len() < 24 + 16 {
        return None;
    }
    let cipher = XChaCha20Poly1305::new_from_slice(key).ok()?;
    cipher.decrypt(XNonce::from_slice(&sealed[..24]), Payload { msg: &sealed[24..], aad }).ok()
}

/// Typed input to a letter code: case, spaces and hyphens are ignored, I and L read as 1, O as 0.
fn normalize_code(input: &str) -> Option<String> {
    let s: String = input
        .to_uppercase()
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '-')
        .map(|c| match c {
            'I' | 'L' => '1',
            'O' => '0',
            c => c,
        })
        .collect();
    (s.chars().count() == CODE_LENGTH && s.chars().all(|c| CROCKFORD.contains(c))).then_some(s)
}

fn str_field<'a>(v: &'a Value, key: &str) -> Result<&'a str, Failure> {
    v.get(key).and_then(Value::as_str).ok_or(Failure::Damaged)
}

/// Recovers K_r from the first slot this opener can unwrap.
fn unwrap_slot(body: &Value, opener: &Opener) -> Result<Vec<u8>, Failure> {
    let slots = body.get("slots").and_then(Value::as_array).ok_or(Failure::Damaged)?;
    match opener {
        Opener::Code(typed) => {
            let code = normalize_code(typed).ok_or(Failure::BadCode)?;
            for slot in slots.iter().filter(|s| s.get("type").and_then(Value::as_str) == Some("code")) {
                let salt = b64(str_field(slot, "salt")?)?;
                let wrapped = b64(str_field(slot, "wrapped")?)?;
                let key = hkdf32(code.as_bytes(), Some(&salt), SEP_LETTER_CODE);
                if let Some(kr) = open_box(&key, &wrapped, &domain_input(SEP_LETTER_SLOT, &salt)) {
                    return Ok(kr);
                }
            }
        }
        Opener::SecretKey(seed) => {
            let seed: [u8; 32] = seed.as_slice().try_into().map_err(|_| Failure::NotRecipient)?;
            let sk = DecapsulationKey::from(seed);
            for slot in slots.iter().filter(|s| s.get("type").and_then(Value::as_str) == Some("key")) {
                let enc = b64(str_field(slot, "enc")?)?;
                let wrapped = b64(str_field(slot, "wrapped")?)?;
                let Ok(ct) = Ciphertext::try_from(enc.as_slice()) else { continue };
                let shared = sk.decapsulate(&ct);
                if let Some(kr) = open_box(shared.as_slice(), &wrapped, &domain_input(SEP_LETTER_SLOT, &enc)) {
                    return Ok(kr);
                }
            }
        }
    }
    Err(Failure::NotRecipient)
}

/// Content is the JCS of the letter object, followed by 0x80 and zero bytes up to the size class.
fn unpad(padded: &[u8]) -> Result<&[u8], Failure> {
    let end = padded.iter().rposition(|&b| b != 0).ok_or(Failure::Damaged)?;
    if padded[end] != 0x80 {
        return Err(Failure::Damaged);
    }
    Ok(&padded[..end])
}

fn check_content(content: &Value) -> Result<(), Failure> {
    let obj: &Map<String, Value> = content.as_object().ok_or(Failure::Damaged)?;
    if obj.len() != CONTENT_KEYS.len() || !CONTENT_KEYS.iter().all(|k| obj.contains_key(*k)) {
        return Err(Failure::Damaged);
    }
    let text = |k: &str| obj[k].as_str().is_some_and(|s| !s.is_empty());
    if !(text("to") && text("body") && text("language") && text("written_at") && (obj["from"].is_null() || text("from"))) {
        return Err(Failure::Damaged);
    }
    Ok(())
}

/// Opens the letter in a signed event's `event` object.
fn open_letter(event: &Value, network: &str, opener: &Opener, time: &Time) -> Result<Value, Failure> {
    if event.get("kind").and_then(Value::as_str) != Some("letter") {
        return Err(Failure::Damaged);
    }
    let body = event.get("body").ok_or(Failure::Damaged)?;
    if body.get("scheme").and_then(Value::as_str) != Some(SCHEME) {
        return Err(Failure::Damaged);
    }
    let kr = unwrap_slot(body, opener)?;

    let kt = match time {
        Time::Key(k) => k.clone(),
        Time::Signature(signature) => {
            let timelock = body.get("timelock").ok_or(Failure::Damaged)?;
            if str_field(timelock, "chain_hash")? != QUICKNET_CHAIN_HASH {
                return Err(Failure::Damaged);
            }
            let chain_hash = hex::decode(QUICKNET_CHAIN_HASH).expect("constant");
            let ciphertext = b64(str_field(timelock, "ciphertext")?)?;
            // tlock 0.0.10 asserts (panics) when the signature belongs to another round instead of returning an
            // error, so a panic inside it is caught and counts as "not yet open", like any other failure to unlock.
            let unlocked = std::panic::catch_unwind(|| {
                let mut kt = Vec::new();
                tlock_age::decrypt(&mut kt, ciphertext.as_slice(), &chain_hash, signature).map(|_| kt)
            });
            match unlocked {
                Ok(Ok(kt)) => kt,
                _ => return Err(Failure::TimeLocked),
            }
        }
    };
    if kt.len() != 32 {
        return Err(Failure::Damaged);
    }

    let mut ikm = kr;
    ikm.extend_from_slice(&kt);
    let key = hkdf32(&ikm, None, SEP_LETTER_KEY);
    let open_after = str_field(body, "open_after")?;
    let mut bound = network.as_bytes().to_vec();
    bound.push(0);
    bound.extend_from_slice(open_after.as_bytes());
    let payload = b64(str_field(body, "payload")?)?;
    let padded = open_box(&key, &payload, &domain_input(SEP_LETTER, &bound)).ok_or(Failure::Damaged)?;
    let text = std::str::from_utf8(unpad(&padded)?).map_err(|_| Failure::Damaged)?;
    let content: Value = serde_json::from_str(text).map_err(|_| Failure::Damaged)?;
    check_content(&content)?;
    Ok(content)
}

fn opener_of(v: &Value) -> Opener {
    match (v.get("secret_key").and_then(Value::as_str), v.get("code").and_then(Value::as_str)) {
        (Some(sk), _) => Opener::SecretKey(URL_SAFE_NO_PAD.decode(sk).unwrap_or_default()),
        (_, Some(code)) => Opener::Code(code.to_string()),
        _ => panic!("vector without opener"),
    }
}

fn time_of(v: &Value) -> Time {
    if let Some(k) = v.get("time_key").and_then(Value::as_str) {
        Time::Key(URL_SAFE_NO_PAD.decode(k).unwrap_or_default())
    } else {
        let sig = v.pointer("/beacon/signature").and_then(Value::as_str).expect("vector without time");
        Time::Signature(hex::decode(sig).expect("hex signature"))
    }
}

fn load(path: &str) -> Value {
    let text = fs::read_to_string(path).unwrap_or_else(|e| panic!("{path}: {e}"));
    serde_json::from_str(&text).unwrap_or_else(|e| panic!("{path}: {e}"))
}

fn run_vectors(dir: &str) -> ExitCode {
    let letters = load(&format!("{dir}/letters.json"));
    let events = load(&format!("{dir}/events.json"));
    let event_by_id = |id: &str| {
        events["valid"].as_array().unwrap().iter().find(|c| c["id"] == id).map(|c| &c["signed"]["event"])
    };
    let (mut passed, mut failed) = (0, 0);
    let mut report = |ok: bool, what: String| {
        println!("{}  {what}", if ok { "PASS" } else { "FAIL" });
        if ok { passed += 1 } else { failed += 1 }
    };

    // Composite and Ed25519 signatures (composite.json), with libraries independent of the other implementations.
    let sigs = load(&format!("{dir}/composite.json"));
    for k in sigs["keys"].as_array().unwrap() {
        let secret = URL_SAFE_NO_PAD.decode(k["secret_key"].as_str().unwrap()).unwrap();
        let public = URL_SAFE_NO_PAD.decode(k["public_key"].as_str().unwrap()).unwrap();
        report(composite::public_key_of(&secret).as_deref() == Some(&public[..]), format!("key {}: public key from secret", k["name"]));
        report(composite::key_id(&public) == k["key_id"].as_str().unwrap(), format!("key {}: key_id", k["name"]));
    }
    for c in sigs["cases"].as_array().unwrap() {
        let pk = URL_SAFE_NO_PAD.decode(c["public_key"].as_str().unwrap()).unwrap();
        let sig = URL_SAFE_NO_PAD.decode(c["signature"].as_str().unwrap()).unwrap();
        let data = hex::decode(c["data_hex"].as_str().unwrap()).unwrap();
        let ok = composite::verify_domain(&pk, &sig, c["separator"].as_str().unwrap(), &data);
        report(ok == c["valid"].as_bool().unwrap(), format!("signature: {}", c["name"].as_str().unwrap()));
    }

    for c in letters["codes"].as_array().unwrap() {
        let got = normalize_code(c["input"].as_str().unwrap());
        report(got.as_deref() == c["normalized"].as_str(), format!("letter code {:?}", c["input"]));
    }
    for c in letters["letter_key"].as_array().unwrap() {
        let mut ikm = hex::decode(c["k_r"].as_str().unwrap()).unwrap();
        ikm.extend(hex::decode(c["k_t"].as_str().unwrap()).unwrap());
        report(hex::encode(hkdf32(&ikm, None, SEP_LETTER_KEY)) == c["k"].as_str().unwrap(), "letter key".into());
    }
    for c in letters["code_keys"].as_array().unwrap() {
        let salt = hex::decode(c["salt"].as_str().unwrap()).unwrap();
        let key = hkdf32(c["code"].as_str().unwrap().as_bytes(), Some(&salt), SEP_LETTER_CODE);
        report(hex::encode(key) == c["key"].as_str().unwrap(), "letter code key".into());
    }
    for c in letters["opening"].as_array().unwrap() {
        let id = c["event_id"].as_str().unwrap();
        let what = format!("open {} by {} with {}", &id[..12], if c["opener"].get("code").is_some() { "code" } else { "key" }, if c["time"].get("beacon").is_some() { "beacon" } else { "time key" });
        let result = event_by_id(id).ok_or(Failure::Damaged).and_then(|e| open_letter(e, c["network"].as_str().unwrap(), &opener_of(&c["opener"]), &time_of(&c["time"])));
        report(result.as_ref().ok() == Some(&c["content"]), what);
    }
    for c in letters["not_opening"].as_array().unwrap() {
        let id = c["event_id"].as_str().unwrap();
        let expected = c["error"].as_str().unwrap();
        let result = event_by_id(id).ok_or(Failure::Damaged).and_then(|e| open_letter(e, c["network"].as_str().unwrap(), &opener_of(&c["opener"]), &time_of(&c["time"])));
        report(result.as_ref().err().map(Failure::code) == Some(expected), format!("does not open {} ({expected})", &id[..12]));
    }

    println!("{passed} passed, {failed} failed");
    if failed == 0 { ExitCode::SUCCESS } else { ExitCode::FAILURE }
}

fn run_open(args: &[String]) -> ExitCode {
    let flag = |name: &str| args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned();
    let (Some(path), Some(network)) = (args.first(), flag("--network")) else { return usage() };
    let opener = match (flag("--secret-key"), flag("--code")) {
        (Some(k), _) => Opener::SecretKey(URL_SAFE_NO_PAD.decode(k).unwrap_or_default()),
        (_, Some(c)) => Opener::Code(c),
        _ => return usage(),
    };
    let time = match (flag("--time-key"), flag("--signature")) {
        (Some(k), _) => Time::Key(URL_SAFE_NO_PAD.decode(k).unwrap_or_default()),
        (_, Some(s)) => Time::Signature(hex::decode(s).unwrap_or_default()),
        _ => return usage(),
    };
    let doc = load(path);
    // Accept a signed event ({"event": ..., ...}) or a bare event object.
    let event = doc.get("event").unwrap_or(&doc);
    match open_letter(event, &network, &opener, &time) {
        Ok(content) => {
            println!("{}", serde_json::to_string_pretty(&content).unwrap());
            ExitCode::SUCCESS
        }
        Err(f) => {
            eprintln!("The letter did not open: {}", f.code());
            ExitCode::FAILURE
        }
    }
}

fn usage() -> ExitCode {
    eprintln!("usage: hmp2-letters vectors DIR\n       hmp2-letters open EVENT.json --network NAME (--secret-key B64 | --code CODE) (--time-key B64 | --signature HEX)");
    ExitCode::from(2)
}

fn main() -> ExitCode {
    // Panics inside the time-lock library are handled as failures to unlock; keep them off the output.
    std::panic::set_hook(Box::new(|_| {}));
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("vectors") if args.len() == 2 => run_vectors(&args[1]),
        Some("open") => run_open(&args[1..]),
        _ => usage(),
    }
}
