//! Composite ML-DSA-65 + Ed25519 signatures (HMP-2 Section 1.3, RFC 10073 id-MLDSA65-Ed25519-SHA512), checked with
//! RustCrypto `ml-dsa` and `ed25519-dalek`, which share no code with the TypeScript (@noble) or Python
//! implementations. Only verification and key derivation are done here.
//!
//!   M  = UTF8(separator) || 0x00 || data
//!   M' = "CompositeAlgorithmSignatures2025" || "COMPSIG-MLDSA65-Ed25519-SHA512" || 0x00 || SHA512(M)
//!   valid = ML-DSA-65.Verify(pk[..1952], M', sig[..3309], ctx = label) && Ed25519.Verify(pk[1952..], M', sig[3309..])
//!
//! Ed25519 is checked with `verify_strict`: canonical S, no small-order key or R. It uses the cofactorless equation,
//! while HMP requires the cofactored one; the two differ only on signatures crafted with torsion components, which the
//! shared vectors do not contain.

use ed25519_dalek::{Signature as EdSignature, SigningKey as EdSigningKey, VerifyingKey as EdVerifyingKey};
use ml_dsa::{EncodedSignature, EncodedVerifyingKey, Keypair, MlDsa65, Signature, SigningKey, VerifyingKey, B32};
use sha2::{Digest, Sha256, Sha512};

const PREFIX: &[u8] = b"CompositeAlgorithmSignatures2025";
const LABEL: &[u8] = b"COMPSIG-MLDSA65-Ed25519-SHA512";
const MLDSA_PK: usize = 1952;
const MLDSA_SIG: usize = 3309;
pub const PUBLIC_KEY_BYTES: usize = 1984;
pub const SIGNATURE_BYTES: usize = 3373;

pub fn domain_input(separator: &str, data: &[u8]) -> Vec<u8> {
    let mut m = separator.as_bytes().to_vec();
    m.push(0);
    m.extend_from_slice(data);
    m
}

fn ed25519_verify(pk: &[u8], message: &[u8], sig: &[u8]) -> bool {
    let (Ok(pk), Ok(sig)) = (<[u8; 32]>::try_from(pk), <[u8; 64]>::try_from(sig)) else { return false };
    let Ok(key) = EdVerifyingKey::from_bytes(&pk) else { return false };
    if key.is_weak() {
        return false;
    }
    key.verify_strict(message, &EdSignature::from_bytes(&sig)).is_ok()
}

fn composite_verify(pk: &[u8], message: &[u8], sig: &[u8]) -> bool {
    if pk.len() != PUBLIC_KEY_BYTES || sig.len() != SIGNATURE_BYTES {
        return false;
    }
    let mut m = PREFIX.to_vec();
    m.extend_from_slice(LABEL);
    m.push(0);
    m.extend_from_slice(&Sha512::digest(message));
    let Ok(enc_pk) = EncodedVerifyingKey::<MlDsa65>::try_from(&pk[..MLDSA_PK]) else { return false };
    let Ok(enc_sig) = EncodedSignature::<MlDsa65>::try_from(&sig[..MLDSA_SIG]) else { return false };
    let Some(mldsa_sig) = Signature::<MlDsa65>::decode(&enc_sig) else { return false };
    let mldsa_ok = VerifyingKey::<MlDsa65>::decode(&enc_pk).verify_with_context(&m, LABEL, &mldsa_sig);
    mldsa_ok && ed25519_verify(&pk[MLDSA_PK..], &m, &sig[MLDSA_SIG..])
}

/// Verifies sign(separator, data) under a composite (1984-byte) or Ed25519 (32-byte) public key.
pub fn verify_domain(pk: &[u8], sig: &[u8], separator: &str, data: &[u8]) -> bool {
    let message = domain_input(separator, data);
    match pk.len() {
        PUBLIC_KEY_BYTES => composite_verify(pk, &message, sig),
        32 => ed25519_verify(pk, &message, sig),
        _ => false,
    }
}

/// The public key of a composite (64-byte: ML-DSA seed || Ed25519 seed) or Ed25519 (32-byte) secret key.
pub fn public_key_of(secret: &[u8]) -> Option<Vec<u8>> {
    match secret.len() {
        64 => {
            let seed = B32::try_from(&secret[..32]).ok()?;
            let mut pk = SigningKey::<MlDsa65>::from_seed(&seed).verifying_key().encode().to_vec();
            pk.extend_from_slice(&EdSigningKey::from_bytes(&<[u8; 32]>::try_from(&secret[32..]).ok()?).verifying_key().to_bytes());
            Some(pk)
        }
        32 => Some(EdSigningKey::from_bytes(&<[u8; 32]>::try_from(secret).ok()?).verifying_key().to_bytes().to_vec()),
        _ => None,
    }
}

/// key_id = HEX(SHA256("HMP:KEY_ID:1" || 0x00 || public key bytes)).
pub fn key_id(pk: &[u8]) -> String {
    hex::encode(Sha256::digest(domain_input("HMP:KEY_ID:1", pk)))
}
