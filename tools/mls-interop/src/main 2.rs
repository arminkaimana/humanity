//! One OpenMLS member, driven by JSON lines on stdin and answering JSON lines on stdout. Used by
//! packages/messenger/test/interop.test.ts to check that the app's MLS implementation (ts-mls) and OpenMLS
//! understand each other (HIP-0003 Section 8). Cipher suite 3, basic credentials, ratchet tree in the Welcome.
//!
//! Usage: humanity-mls-interop <identity as hex>

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use openmls::prelude::{tls_codec::*, *};
use openmls_basic_credential::SignatureKeyPair;
use openmls_rust_crypto::OpenMlsRustCrypto;
use serde_json::{json, Value};
use std::io::{BufRead, Write};

const SUITE: Ciphersuite = Ciphersuite::MLS_128_DHKEMX25519_CHACHA20POLY1305_SHA256_Ed25519;

struct Member {
    provider: OpenMlsRustCrypto,
    signer: SignatureKeyPair,
    credential: CredentialWithKey,
    group: Option<MlsGroup>,
}

fn b64(v: &Value, k: &str) -> Result<Vec<u8>, String> {
    B64.decode(v[k].as_str().ok_or(format!("missing {k}"))?).map_err(|e| e.to_string())
}

impl Member {
    fn group(&mut self) -> Result<&mut MlsGroup, String> {
        self.group.as_mut().ok_or("no group".to_string())
    }

    fn handle(&mut self, cmd: &Value) -> Result<Value, String> {
        let e = |x: &dyn std::fmt::Debug| format!("{x:?}");
        match cmd["op"].as_str().unwrap_or("") {
            "keypackage" => {
                let bundle = KeyPackage::builder()
                    .build(SUITE, &self.provider, &self.signer, self.credential.clone())
                    .map_err(|x| e(&x))?;
                let bytes = bundle.key_package().tls_serialize_detached().map_err(|x| e(&x))?;
                Ok(json!({ "key_package": B64.encode(bytes) }))
            }
            "create" => {
                let config = MlsGroupCreateConfig::builder().ciphersuite(SUITE).use_ratchet_tree_extension(true).build();
                self.group = Some(MlsGroup::new(&self.provider, &self.signer, &config, self.credential.clone()).map_err(|x| e(&x))?);
                Ok(json!({}))
            }
            "add" => {
                let bytes = b64(cmd, "key_package")?;
                let kp_in = KeyPackageIn::tls_deserialize_exact(&bytes).map_err(|x| e(&x))?;
                let kp = kp_in.validate(self.provider.crypto(), ProtocolVersion::Mls10).map_err(|x| e(&x))?;
                let (provider, signer) = (&self.provider, &self.signer);
                let group = self.group.as_mut().ok_or("no group")?;
                let (commit, welcome, _) = group.add_members(provider, signer, &[kp]).map_err(|x| e(&x))?;
                group.merge_pending_commit(provider).map_err(|x| e(&x))?;
                Ok(json!({
                    "commit": B64.encode(commit.tls_serialize_detached().map_err(|x| e(&x))?),
                    "welcome": B64.encode(welcome.tls_serialize_detached().map_err(|x| e(&x))?),
                }))
            }
            "join" => {
                let msg = MlsMessageIn::tls_deserialize_exact(&b64(cmd, "welcome")?).map_err(|x| e(&x))?;
                let welcome = match msg.extract() {
                    MlsMessageBodyIn::Welcome(w) => w,
                    _ => return Err("not a Welcome".into()),
                };
                let staged = StagedWelcome::new_from_welcome(&self.provider, &MlsGroupJoinConfig::builder().use_ratchet_tree_extension(true).build(), welcome, None).map_err(|x| e(&x))?;
                self.group = Some(staged.into_group(&self.provider).map_err(|x| e(&x))?);
                Ok(json!({}))
            }
            "send" => {
                let text = cmd["text"].as_str().ok_or("missing text")?.to_string();
                let (provider, signer) = (&self.provider, &self.signer);
                let group = self.group.as_mut().ok_or("no group")?;
                let out = group.create_message(provider, signer, text.as_bytes()).map_err(|x| e(&x))?;
                Ok(json!({ "message": B64.encode(out.tls_serialize_detached().map_err(|x| e(&x))?) }))
            }
            "receive" => {
                let msg = MlsMessageIn::tls_deserialize_exact(&b64(cmd, "message")?).map_err(|x| e(&x))?;
                let protocol = msg.try_into_protocol_message().map_err(|x| e(&x))?;
                let provider = &self.provider;
                let group = self.group.as_mut().ok_or("no group")?;
                let processed = group.process_message(provider, protocol).map_err(|x| e(&x))?;
                match processed.into_content() {
                    ProcessedMessageContent::ApplicationMessage(m) => Ok(json!({ "kind": "application", "text": String::from_utf8_lossy(&m.into_bytes()) })),
                    ProcessedMessageContent::StagedCommitMessage(c) => {
                        let removed = c.self_removed();
                        group.merge_staged_commit(provider, *c).map_err(|x| e(&x))?;
                        Ok(json!({ "kind": "commit", "epoch": group.epoch().as_u64(), "removed": removed, "active": group.is_active() }))
                    }
                    other => Ok(json!({ "kind": format!("{other:?}").split('(').next().unwrap_or("other") })),
                }
            }
            "export" => {
                let label = cmd["label"].as_str().ok_or("missing label")?;
                let length = cmd["length"].as_u64().unwrap_or(32) as usize;
                let provider = &self.provider;
                let group = self.group.as_mut().ok_or("no group")?;
                let secret = group.export_secret(provider.crypto(), label, &[], length).map_err(|x| e(&x))?;
                Ok(json!({ "secret": hex::encode(secret) }))
            }
            "state" => {
                let g = self.group()?;
                let members: Vec<String> = g.members().map(|m| hex::encode(m.credential.serialized_content())).collect();
                Ok(json!({ "epoch": g.epoch().as_u64(), "members": members }))
            }
            other => Err(format!("unknown op {other}")),
        }
    }
}

fn main() {
    let identity = hex::decode(std::env::args().nth(1).expect("identity hex")).expect("identity hex");
    let provider = OpenMlsRustCrypto::default();
    let signer = SignatureKeyPair::new(SUITE.signature_algorithm()).expect("signer");
    signer.store(provider.storage()).expect("store signer");
    let credential = CredentialWithKey { credential: BasicCredential::new(identity).into(), signature_key: signer.public().into() };
    let mut member = Member { provider, signer, credential, group: None };
    let stdin = std::io::stdin();
    let mut out = std::io::stdout();
    for line in stdin.lock().lines() {
        let line = line.expect("stdin");
        let reply = match serde_json::from_str::<Value>(&line) {
            Ok(cmd) => member.handle(&cmd).unwrap_or_else(|err| json!({ "error": err })),
            Err(err) => json!({ "error": err.to_string() }),
        };
        writeln!(out, "{reply}").expect("stdout");
        out.flush().expect("flush");
    }
}
