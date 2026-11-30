#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""
hmp2_verify.py -- independent verifier for the Humanity Memory Protocol (HMP), version 2.

WHAT THIS IS
    A standard-library-only Python 3 program that checks HMP 2 signed events,
    identifier sets, timestamp commitments and archives, written from
    docs/specification/HMP-2.md as a second, independent implementation next
    to the TypeScript reference in packages/protocol/src/v2.

    It reuses the building blocks of humanity_verify.py that HMP 2 shares with
    HMP 1 unchanged: strict JSON parsing, canonical JSON (JCS), SHA-256 with
    domain separation, strict Ed25519 verification, text rules, RFC 3339
    timestamps and RFC 9162 Merkle trees. When HMP 1 is removed from the
    repository, those sections move into this file.

HOW TO RUN (from the repository root)
    python3 -I verifiers/python/hmp2_verify.py vectors tests/protocol-vectors/v2
    python3 -I verifiers/python/hmp2_verify.py event FILE [--network NAME]
    python3 -I verifiers/python/hmp2_verify.py archive DIRECTORY

EXIT CODES
    0  everything that was checked is valid
    1  verification failure
    2  usage or input error

WHAT IS NOT CHECKED HERE
    The Bitcoin part of a timestamp proof (the .ots file) must be checked with
    OpenTimestamps software. This program checks that the identifier is
    committed to and prints the 32-byte digest that OpenTimestamps attests.

License: Apache-2.0 (see the repository LICENSE file).
"""

import argparse
import hashlib
import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import humanity_verify as hv  # noqa: E402  (shared HMP primitives, same directory)

# =============================================================================
# 1. Constants (HMP-2.md Sections 1.2, 3, 4)
# =============================================================================

PROTOCOL = "HMP"
VERSION = 2
PUBLIC_NETWORK = "humanity"

SEP_EVENT = "HMP:EVENT:2"
SEP_EVENT_SIG = "HMP:EVENT_SIG:2"
SEP_KEY_LINK = "HMP:KEY_LINK:2"
SEP_SEGMENT = "HMP:SEGMENT:2"
SEP_TIMESTAMP = "HMP:TIMESTAMP:2"
SEP_LINEAGE = "HMP:LINEAGE:2"

KINDS = ("attestation", "filter_list", "key_rotation", "manifest", "memory", "peer_hint", "retraction")
EVENT_FIELDS = ("protocol", "version", "network", "kind", "author", "created_at", "nonce", "difficulty", "prev", "body")

MAX_EVENT_BYTES = 16384
MAX_FILTER_LIST_EVENT_BYTES = 262144
MAX_DIFFICULTY = 64
MAX_SEGMENT_BITS = 16
MAX_FILTER_ENTRIES = 2000
MAX_ENDPOINTS = 5
MAX_ENDPOINT_LENGTH = 300

LINEAGE_SCHEME = "pbkdf2-sha256-v2"
LINEAGE_ITERATIONS = 600000

RETRACTION_REASONS = ("author_withdrawal", "mistake", "safety", "other")
ROTATION_REASONS = ("rotation", "compromise")
ATTESTATION_CLAIMS = ("observed", "verified", "holds")
FILTER_REASONS = ("illegal", "personal_data", "spam", "harassment", "author_request", "other")
PEER_ROLES = ("guardian", "relay", "witness")
PEER_STATUSES = ("active", "withdrawn")
TOMBSTONE_REASONS = ("retracted", "filtered", "policy", "unavailable")

EMPTY_SET_ROOT = hashlib.sha256(b"").hexdigest()

RE_LANGUAGE = re.compile(r"[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*", re.ASCII)
RE_NONCE = re.compile(r"[0-9a-f]{32}", re.ASCII)
RE_SIGNATURE = re.compile(r"[A-Za-z0-9_-]{86}", re.ASCII)
RE_COUNTRY = re.compile(r"[A-Z]{2}", re.ASCII)
RE_HTTPS_ENDPOINT = re.compile(
    r"https://[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?(?::[0-9]{1,5})?(?:/[A-Za-z0-9._~!$&'()*+,;=:@%-]*)*", re.ASCII)
RE_LOCAL_ENDPOINT = re.compile(
    r"http://(?:localhost|127\.0\.0\.1)(?::[0-9]{1,5})?(?:/[A-Za-z0-9._~!$&'()*+,;=:@%-]*)*", re.ASCII)
RE_BASE64 = re.compile(r"[A-Za-z0-9+/]*={0,2}", re.ASCII)

EXIT_OK, EXIT_INVALID, EXIT_USAGE = 0, 1, 2


# =============================================================================
# 2. Small helpers
# =============================================================================

def is_int_in(value, minimum, maximum):
    return hv.is_safe_int(value) and minimum <= value <= maximum


def strictly_ascending(values):
    return all(values[i - 1] < values[i] for i in range(1, len(values)))


def _line(issues, path, value, maximum, nullable):
    if nullable and value is None:
        return
    hv._check_text(issues, path, value, 1, maximum, multiline=False)


def leading_zero_bits(id_hex):
    """Leading zero bits of a 32-byte digest, most significant bit of the first byte first."""
    n = 0
    for b in hv.from_hex(id_hex, 32):
        if b == 0:
            n += 8
            continue
        n += 8 - b.bit_length()
        break
    return n


def compute_event_id(event):
    """event_id = HEX(SHA256("HMP:EVENT:2" || 0x00 || JCS(event)))"""
    return hv.object_hash(SEP_EVENT, event)


def segment_of(id_hex, bits):
    """First `bits` bits of SHA256("HMP:SEGMENT:2" || 0x00 || id_bytes) as an unsigned integer."""
    if not is_int_in(bits, 0, MAX_SEGMENT_BITS):
        raise ValueError("segment bits must be 0..16")
    if bits == 0:
        return 0
    h = hv.domain_hash(SEP_SEGMENT, hv.from_hex(id_hex, 32))
    return int.from_bytes(h[:3], "big") >> (24 - bits)


def is_endpoint(value, network):
    if not isinstance(value, str) or len(value) > MAX_ENDPOINT_LENGTH:
        return False
    if RE_HTTPS_ENDPOINT.fullmatch(value):
        return True
    return network != PUBLIC_NETWORK and RE_LOCAL_ENDPOINT.fullmatch(value) is not None


def derive_lineage_tag(secret, network, iterations=LINEAGE_ITERATIONS):
    salt = hv.domain_input(SEP_LINEAGE, network.encode("utf-8"))
    return hashlib.pbkdf2_hmac("sha256", secret, salt, iterations, 32).hex()


# =============================================================================
# 3. Event body rules (HMP-2.md Section 4)
# =============================================================================

def _check_memory(issues, b, created_at):
    issues.exact_keys("$.body", b, ("language", "display_name", "identity_type", "authorship", "assisted_by", "origin",
                                    "recipient", "category", "content", "context_note", "lineage"))
    lang = b.get("language")
    if not isinstance(lang, str) or len(lang) > 35 or RE_LANGUAGE.fullmatch(lang) is None:
        issues.add("$.body.language", "format", "Expected BCP 47 language tag")
    if b.get("identity_type") not in hv.IDENTITY_TYPES:
        issues.add("$.body.identity_type", "value", "Invalid identity type")
    if b.get("identity_type") == "anonymous":
        if b.get("display_name") is not None:
            issues.add("$.body.display_name", "value", "Anonymous memories have no display name")
    else:
        _line(issues, "$.body.display_name", b.get("display_name"), 64, False)
    if b.get("authorship") not in hv.AUTHORSHIP_TYPES:
        issues.add("$.body.authorship", "value", "Invalid authorship")
    if b.get("assisted_by") is not None and not hv.is_public_key(b.get("assisted_by")):
        issues.add("$.body.assisted_by", "format", "Expected Ed25519 public key or null")
    if b.get("authorship") == "transcribed" and b.get("assisted_by") is None:
        issues.add("$.body.assisted_by", "value", "Transcribed memories name who assisted")

    origin = b.get("origin")
    if origin is not None:
        if not hv.is_object(origin):
            issues.add("$.body.origin", "type", "Expected object or null")
        else:
            issues.exact_keys("$.body.origin", origin, ("country", "region"))
            country = origin.get("country")
            if country is not None and (not isinstance(country, str) or RE_COUNTRY.fullmatch(country) is None):
                issues.add("$.body.origin.country", "format", "Expected ISO 3166-1 alpha-2 code or null")
            _line(issues, "$.body.origin.region", origin.get("region"), 100, True)
            if origin.get("country") is None and origin.get("region") is None:
                issues.add("$.body.origin", "value", "Use null instead of an empty origin")

    recipient = b.get("recipient")
    if not hv.is_object(recipient):
        issues.add("$.body.recipient", "type", "Expected object")
    else:
        issues.exact_keys("$.body.recipient", recipient, ("type", "year"))
        if recipient.get("type") not in hv.RECIPIENT_TYPES:
            issues.add("$.body.recipient.type", "value", "Invalid recipient type")
        year = recipient.get("year")
        if recipient.get("type") == "future_year":
            created_year = None
            if isinstance(created_at, str) and len(created_at) >= 4 and created_at[:4].isdigit():
                created_year = int(created_at[:4])
            if not is_int_in(year, 1, 99999):
                issues.add("$.body.recipient.year", "value", "Invalid recipient year")
            elif created_year is None or not year > created_year:
                issues.add("$.body.recipient.year", "value", "Recipient year must be after the creation year")
        elif year is not None:
            issues.add("$.body.recipient.year", "value", "Year must be null for this recipient type")

    if b.get("category") not in hv.CATEGORIES:
        issues.add("$.body.category", "value", "Invalid category")
    hv._check_text(issues, "$.body.content", b.get("content"), 20, 2000, multiline=True, max_bytes=8192)
    if b.get("context_note") is not None:
        hv._check_text(issues, "$.body.context_note", b.get("context_note"), 1, 500, multiline=True)

    lineage = b.get("lineage")
    if lineage is not None:
        if not hv.is_object(lineage):
            issues.add("$.body.lineage", "type", "Expected object or null")
        else:
            issues.exact_keys("$.body.lineage", lineage, ("scheme", "iterations", "tag", "public_label"))
            if lineage.get("scheme") != LINEAGE_SCHEME:
                issues.add("$.body.lineage.scheme", "value", "Unsupported lineage scheme")
            if not hv.int_equals(lineage.get("iterations"), LINEAGE_ITERATIONS):
                issues.add("$.body.lineage.iterations", "value", "Expected 600000")
            if not hv.is_sha256_hex(lineage.get("tag")):
                issues.add("$.body.lineage.tag", "format", "Expected 64 lowercase hex characters")
            _line(issues, "$.body.lineage.public_label", lineage.get("public_label"), 64, True)


def _check_retraction(issues, b):
    issues.exact_keys("$.body", b, ("target", "reason", "note"))
    if not hv.is_sha256_hex(b.get("target")):
        issues.add("$.body.target", "format", "Expected event identifier")
    if b.get("reason") not in RETRACTION_REASONS:
        issues.add("$.body.reason", "value", "Invalid reason")
    _line(issues, "$.body.note", b.get("note"), 500, True)


def _check_key_rotation(issues, b, author):
    issues.exact_keys("$.body", b, ("new_key", "reason", "compromised_since", "new_key_sig"))
    new_key = b.get("new_key")
    if not hv.is_public_key(new_key):
        issues.add("$.body.new_key", "format", "Invalid Ed25519 public key")
    elif new_key == author:
        issues.add("$.body.new_key", "value", "The new key must differ from the author key")
    if b.get("reason") not in ROTATION_REASONS:
        issues.add("$.body.reason", "value", "Invalid reason")
    if b.get("reason") == "compromise":
        if not hv.is_rfc3339_utc(b.get("compromised_since")):
            issues.add("$.body.compromised_since", "format", "Required for a compromise")
    elif b.get("compromised_since") is not None:
        issues.add("$.body.compromised_since", "value", "Must be null unless the reason is compromise")
    sig = b.get("new_key_sig")
    if not isinstance(sig, str) or RE_SIGNATURE.fullmatch(sig) is None:
        issues.add("$.body.new_key_sig", "format", "Expected base64url signature")
    elif hv.is_public_key(new_key) and hv.is_public_key(author):
        if not hv.verify_domain(new_key, sig, SEP_KEY_LINK, hv.from_hex(hv.key_id_of(author), 32)):
            issues.add("$.body.new_key_sig", "signature", "The new key did not accept the link")


def _check_kind_list(issues, path, kinds):
    if not isinstance(kinds, list) or not kinds:
        issues.add(path, "type", "Expected a non-empty array of kinds")
    elif not all(isinstance(k, str) and k in KINDS for k in kinds):
        issues.add(path, "value", "Unknown kind")
    elif not strictly_ascending(kinds):
        issues.add(path, "order", "Kinds must be distinct and sorted")


def _check_manifest(issues, b):
    issues.exact_keys("$.body", b, ("label", "scope", "count", "merkle_root", "as_of"))
    _line(issues, "$.body.label", b.get("label"), 100, True)
    scope = b.get("scope")
    if not hv.is_object(scope):
        issues.add("$.body.scope", "type", "Expected object")
    else:
        issues.exact_keys("$.body.scope", scope, ("kinds", "segment_bits", "segment"))
        _check_kind_list(issues, "$.body.scope.kinds", scope.get("kinds"))
        bits = scope.get("segment_bits")
        if not is_int_in(bits, 0, MAX_SEGMENT_BITS):
            issues.add("$.body.scope.segment_bits", "value", "Expected 0..16")
        elif not is_int_in(scope.get("segment"), 0, 2 ** bits - 1):
            issues.add("$.body.scope.segment", "value", "Segment out of range")
    if not is_int_in(b.get("count"), 0, hv.MAX_SAFE_INTEGER):
        issues.add("$.body.count", "value", "Expected a non-negative integer")
    root = b.get("merkle_root")
    if not hv.is_sha256_hex(root):
        issues.add("$.body.merkle_root", "format", "Expected 64 lowercase hex characters")
    elif hv.int_equals(b.get("count"), 0) and root != EMPTY_SET_ROOT:
        issues.add("$.body.merkle_root", "value", "An empty set has the empty-tree root")
    if not hv.is_rfc3339_utc(b.get("as_of")):
        issues.add("$.body.as_of", "format", "Expected RFC 3339 UTC timestamp")


def _check_attestation(issues, b):
    issues.exact_keys("$.body", b, ("subject", "claim"))
    if not hv.is_sha256_hex(b.get("subject")):
        issues.add("$.body.subject", "format", "Expected identifier")
    if b.get("claim") not in ATTESTATION_CLAIMS:
        issues.add("$.body.claim", "value", "Invalid claim")


def _check_filter_list(issues, b):
    issues.exact_keys("$.body", b, ("label", "policy", "entries", "replaces"))
    _line(issues, "$.body.label", b.get("label"), 100, False)
    hv._check_text(issues, "$.body.policy", b.get("policy"), 1, 2000, multiline=True)
    entries = b.get("entries")
    if not isinstance(entries, list) or len(entries) > MAX_FILTER_ENTRIES:
        issues.add("$.body.entries", "type", "Expected an array of at most 2000 entries")
    else:
        ids = []
        for i, e in enumerate(entries):
            p = "$.body.entries[%d]" % i
            if not hv.is_object(e):
                issues.add(p, "type", "Expected object")
                continue
            issues.exact_keys(p, e, ("id", "reason"))
            if not hv.is_sha256_hex(e.get("id")):
                issues.add(p + ".id", "format", "Expected identifier")
            else:
                ids.append(e.get("id"))
            if e.get("reason") not in FILTER_REASONS:
                issues.add(p + ".reason", "value", "Invalid reason")
        if len(ids) == len(entries) and not strictly_ascending(ids):
            issues.add("$.body.entries", "order", "Entries must have distinct identifiers sorted ascending")
    if b.get("replaces") is not None and not hv.is_sha256_hex(b.get("replaces")):
        issues.add("$.body.replaces", "format", "Expected identifier or null")


def _check_peer_hint(issues, b, network):
    issues.exact_keys("$.body", b, ("roles", "endpoints", "segments", "label", "region", "status"))
    roles = b.get("roles")
    if not isinstance(roles, list) or not roles or not all(isinstance(r, str) and r in PEER_ROLES for r in roles):
        issues.add("$.body.roles", "value", "Expected a non-empty array of roles")
    elif not strictly_ascending(roles):
        issues.add("$.body.roles", "order", "Roles must be distinct and sorted")
    endpoints = b.get("endpoints")
    if not isinstance(endpoints, list) or len(endpoints) > MAX_ENDPOINTS:
        issues.add("$.body.endpoints", "type", "Expected at most 5 endpoints")
    else:
        for i, u in enumerate(endpoints):
            if not is_endpoint(u, network):
                issues.add("$.body.endpoints[%d]" % i, "format", "Invalid endpoint URL")
        hashable = [json.dumps(u, sort_keys=True) for u in endpoints]
        if len(set(hashable)) != len(hashable):
            issues.add("$.body.endpoints", "duplicate", "Endpoints must be distinct")
    segs = b.get("segments")
    if segs is not None:
        if not hv.is_object(segs):
            issues.add("$.body.segments", "type", "Expected object or null")
        else:
            issues.exact_keys("$.body.segments", segs, ("segment_bits", "segments"))
            bits = segs.get("segment_bits")
            values = segs.get("segments")
            if not is_int_in(bits, 1, MAX_SEGMENT_BITS):
                issues.add("$.body.segments.segment_bits", "value", "Expected 1..16")
            elif not isinstance(values, list) or not values or not all(is_int_in(s, 0, 2 ** bits - 1) for s in values):
                issues.add("$.body.segments.segments", "value", "Expected a non-empty array of segments in range")
            elif not strictly_ascending(values):
                issues.add("$.body.segments.segments", "order", "Segments must be distinct and sorted")
    _line(issues, "$.body.label", b.get("label"), 64, True)
    _line(issues, "$.body.region", b.get("region"), 100, True)
    if b.get("status") not in PEER_STATUSES:
        issues.add("$.body.status", "value", "Invalid status")


# =============================================================================
# 4. Event validity (HMP-2.md Section 3.6)
# =============================================================================

def validate_event_shape(value):
    issues = hv._Issues()
    if not hv.is_object(value):
        issues.add("$", "type", "Expected object")
        return issues.items
    issues.exact_keys("$", value, EVENT_FIELDS)
    if value.get("protocol") != PROTOCOL:
        issues.add("$.protocol", "value", "Expected HMP")
    if not hv.int_equals(value.get("version"), VERSION):
        issues.add("$.version", "value", "Expected version 2")
    network = value.get("network")
    if not isinstance(network, str) or hv.RE_NETWORK_ID.fullmatch(network) is None:
        issues.add("$.network", "format", "Invalid network name")
    kind = value.get("kind")
    if not isinstance(kind, str) or kind not in KINDS:
        issues.add("$.kind", "value", "Unknown kind")
    if not hv.is_public_key(value.get("author")):
        issues.add("$.author", "format", "Invalid Ed25519 public key")
    if not hv.is_rfc3339_utc(value.get("created_at")):
        issues.add("$.created_at", "format", "Expected RFC 3339 UTC timestamp")
    nonce = value.get("nonce")
    if not isinstance(nonce, str) or RE_NONCE.fullmatch(nonce) is None:
        issues.add("$.nonce", "format", "Nonce must be 32 lowercase hex characters")
    if not is_int_in(value.get("difficulty"), 0, MAX_DIFFICULTY):
        issues.add("$.difficulty", "value", "Expected an integer 0..64")
    if value.get("prev") is not None and not hv.is_sha256_hex(value.get("prev")):
        issues.add("$.prev", "format", "Expected event identifier or null")
    body = value.get("body")
    if not hv.is_object(body):
        issues.add("$.body", "type", "Expected object")
    elif kind == "memory":
        _check_memory(issues, body, value.get("created_at"))
    elif kind == "retraction":
        _check_retraction(issues, body)
    elif kind == "key_rotation":
        _check_key_rotation(issues, body, value.get("author"))
    elif kind == "manifest":
        _check_manifest(issues, body)
    elif kind == "attestation":
        _check_attestation(issues, body)
    elif kind == "filter_list":
        _check_filter_list(issues, body)
    elif kind == "peer_hint":
        _check_peer_hint(issues, body, network)
    return issues.items


def verify_signed_event(signed, expected_network=None):
    """Returns (id or None, list of issues). The event is valid when the list is empty. Never raises."""
    issues = hv._Issues()
    if not hv.is_object(signed):
        issues.add("$", "type", "Expected { event, sig }")
        return None, issues.items
    issues.exact_keys("$envelope", signed, ("event", "sig"))
    shape = validate_event_shape(signed.get("event"))
    issues.items.extend(shape)
    sig = signed.get("sig")
    if not isinstance(sig, str) or RE_SIGNATURE.fullmatch(sig) is None:
        issues.add("$envelope.sig", "format", "Expected base64url signature")
    if issues.items:
        return None, issues.items
    event = signed["event"]
    try:
        limit = MAX_FILTER_LIST_EVENT_BYTES if event["kind"] == "filter_list" else MAX_EVENT_BYTES
        if len(hv.canonical_bytes(event)) > limit:
            issues.add("$", "size", "Event too large")
            return None, issues.items
        event_id = compute_event_id(event)
    except hv.HmpError:
        issues.add("$", "encoding", "Event cannot be canonicalized")
        return None, issues.items
    if expected_network is not None and event["network"] != expected_network:
        issues.add("$.network", "network_mismatch", "Event belongs to another network")
    if leading_zero_bits(event_id) < event["difficulty"]:
        issues.add("$.difficulty", "difficulty", "Identifier does not meet the stated difficulty")
    if not hv.verify_domain(event["author"], sig, SEP_EVENT_SIG, hv.from_hex(event_id, 32)):
        issues.add("$envelope.sig", "signature", "Signature does not verify")
    return event_id, issues.items


# =============================================================================
# 5. Sets, manifests, timestamps (HMP-2.md Sections 4.4, 5, 7)
# =============================================================================

def is_sorted_id_set(ids):
    return isinstance(ids, list) and all(hv.is_sha256_hex(i) for i in ids) and strictly_ascending(ids)


def parse_id_list(data):
    """One lowercase hex identifier per line, each followed by LF. Returns None if malformed."""
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        return None
    if text == "":
        return []
    if not text.endswith("\n"):
        return None
    lines = text[:-1].split("\n")
    return lines if all(hv.is_sha256_hex(x) for x in lines) else None


def check_manifest_list(body, ids):
    if not is_sorted_id_set(ids):
        return ["manifest_unsorted"]
    out = []
    if len(ids) != body["count"]:
        out.append("manifest_count_mismatch")
    if hv.merkle_root(ids) != body["merkle_root"]:
        out.append("manifest_root_mismatch")
    return out


def in_scope(event, event_id, scope):
    return event["kind"] in scope["kinds"] and segment_of(event_id, scope["segment_bits"]) == scope["segment"]


def is_timestamp_commitment(value):
    return (hv.is_object(value)
            and set(value) == {"protocol", "version", "type", "network", "count", "merkle_root"}
            and value["protocol"] == PROTOCOL and hv.int_equals(value["version"], VERSION)
            and value["type"] == "timestamp_commitment"
            and isinstance(value["network"], str) and hv.RE_NETWORK_ID.fullmatch(value["network"]) is not None
            and is_int_in(value["count"], 1, hv.MAX_SAFE_INTEGER)
            and hv.is_sha256_hex(value["merkle_root"]))


def timestamp_digest(commitment):
    """SHA256("HMP:TIMESTAMP:2" || 0x00 || JCS(commitment)), the digest attested by OpenTimestamps."""
    return hv.domain_hash(SEP_TIMESTAMP, hv.canonical_bytes(commitment)).hex()


def verify_timestamp_proof_structure(value):
    """HMP part of a timestamp proof. Returns the digest to check with OpenTimestamps, or None."""
    if not hv.is_object(value) or set(value) != {"protocol", "version", "type", "id", "commitment", "inclusion_proof", "ots"}:
        return None
    if value["protocol"] != PROTOCOL or not hv.int_equals(value["version"], VERSION) or value["type"] != "timestamp_proof":
        return None
    if not hv.is_sha256_hex(value["id"]) or not is_timestamp_commitment(value["commitment"]):
        return None
    ots = value["ots"]
    if not isinstance(ots, str) or not ots or len(ots) % 4 != 0 or RE_BASE64.fullmatch(ots) is None:
        return None
    p = value["inclusion_proof"]
    if not hv.is_object(p) or set(p) != {"leaf_index", "tree_size", "path"}:
        return None
    if not hv.int_equals(p["tree_size"], value["commitment"]["count"]):
        return None
    if not hv.verify_inclusion(value["id"], p, value["commitment"]["merkle_root"]):
        return None
    return timestamp_digest(value["commitment"])


# =============================================================================
# 6. Interpretation (HMP-2.md Sections 3.5, 4.2, 4.3)
# =============================================================================

def interpret_events(events):
    """events: dict id -> event (all valid). Deterministic, sorted report."""
    ids = sorted(events)
    rotations = {}
    compromised_since = {}
    for i in ids:
        e = events[i]
        if e["kind"] != "key_rotation":
            continue
        b = e["body"]
        rotations.setdefault(e["author"], set()).add(b["new_key"])
        if b["reason"] == "compromise" and b["compromised_since"] is not None:
            prev = compromised_since.get(e["author"])
            if prev is None or b["compromised_since"] < prev:
                compromised_since[e["author"]] = b["compromised_since"]

    def successor(key):
        s = rotations.get(key)
        return next(iter(s)) if s and len(s) == 1 else None

    def same_or_successor(key, later):
        seen = set()
        k = key
        while k is not None and k not in seen:
            if k == later:
                return True
            seen.add(k)
            k = successor(k)
        return False

    rotation_conflicts = [{"key": k, "new_keys": sorted(s)} for k, s in sorted(rotations.items()) if len(s) > 1]
    chains = {}
    invalid_prev, retractions, after_compromise = [], [], []
    for i in ids:
        e = events[i]
        if e["prev"] is not None:
            chains.setdefault((e["author"], e["prev"]), []).append(i)
            p = events.get(e["prev"])
            if p is not None and not same_or_successor(p["author"], e["author"]):
                invalid_prev.append({"id": i, "prev": e["prev"]})
        if e["kind"] == "retraction":
            target = e["body"]["target"]
            t = events.get(target)
            if t is None:
                status = "target_unknown"
            elif same_or_successor(t["author"], e["author"]):
                status = "applies"
            else:
                status = "not_author"
            retractions.append({"id": i, "target": target, "status": status})
        since = compromised_since.get(e["author"])
        if since is not None and e["created_at"] > since and e["kind"] != "key_rotation":
            after_compromise.append({"id": i, "key": e["author"]})
    forks = [{"author": a, "prev": p, "ids": sorted(lst)} for (a, p), lst in sorted(chains.items()) if len(lst) > 1]
    return {"forks": forks, "rotation_conflicts": rotation_conflicts, "retractions": retractions,
            "invalid_prev": invalid_prev, "after_compromise": after_compromise}


# =============================================================================
# 7. Archives (HMP-2.md Section 9)
# =============================================================================

RE_EVENT_PATH = re.compile(r"events/([0-9a-f]{2})/([0-9a-f]{64})\.json", re.ASCII)
RE_TOMBSTONE_PATH = re.compile(r"tombstones/([0-9a-f]{2})/([0-9a-f]{64})\.json", re.ASCII)
RE_MANIFEST_PATH = re.compile(r"manifests/([0-9a-f]{64})\.ids", re.ASCII)
RE_TIMESTAMP_PATH = re.compile(r"timestamps/([0-9a-f]{64})\.(json|ids|ots)", re.ASCII)
EVENT_ERROR_CODES = ("size", "difficulty", "signature", "network_mismatch", "encoding")


def _parse_canonical(data):
    try:
        value = hv.parse_strict_json_bytes(data)
        return value, hv.canonical_bytes(value) == data
    except hv.HmpError:
        return None


def is_archive_info(value):
    return (hv.is_object(value) and set(value) == {"protocol", "version", "type", "network"}
            and value["protocol"] == PROTOCOL and hv.int_equals(value["version"], VERSION)
            and value["type"] == "archive" and isinstance(value["network"], str)
            and hv.RE_NETWORK_ID.fullmatch(value["network"]) is not None)


def is_tombstone(value):
    return (hv.is_object(value) and set(value) == {"id", "reason", "by"} and hv.is_sha256_hex(value["id"])
            and isinstance(value["reason"], str) and value["reason"] in TOMBSTONE_REASONS
            and (value["by"] is None or hv.is_sha256_hex(value["by"])))


def verify_archive(files):
    """files: dict of relative path ('/' separators) -> bytes. Returns the report (a dict)."""
    errors = []

    def err(path, code):
        errors.append({"path": path, "code": code})

    network = None
    info = files.get("hmp-archive.json")
    if info is None:
        err("hmp-archive.json", "archive_info_missing")
    else:
        parsed = _parse_canonical(info)
        if parsed is None or not is_archive_info(parsed[0]):
            err("hmp-archive.json", "archive_info_invalid")
        else:
            network = parsed[0]["network"]

    events, tombstones, manifest_lists, timestamp_files, ignored = {}, {}, [], {}, []
    for path in sorted(files):
        data = files[path]
        if path == "hmp-archive.json":
            continue
        m = RE_EVENT_PATH.fullmatch(path)
        if m:
            prefix, file_id = m.groups()
            parsed = _parse_canonical(data)
            if parsed is None:
                err(path, "json")
                continue
            value, canonical = parsed
            if not canonical:
                err(path, "not_canonical")
            event_id, issues = verify_signed_event(value, network)
            if issues:
                codes = sorted({i["code"] if i["code"] in EVENT_ERROR_CODES else "shape" for i in issues})
                for c in codes:
                    err(path, c)
                continue
            if event_id != file_id:
                err(path, "id_mismatch")
            elif prefix != file_id[:2]:
                err(path, "misplaced")
            elif canonical:
                events[event_id] = value["event"]
            continue
        m = RE_TOMBSTONE_PATH.fullmatch(path)
        if m:
            prefix, file_id = m.groups()
            parsed = _parse_canonical(data)
            if parsed is None or not parsed[1] or not is_tombstone(parsed[0]):
                err(path, "tombstone_invalid")
            elif parsed[0]["id"] != file_id or prefix != file_id[:2]:
                err(path, "id_mismatch")
            else:
                tombstones[file_id] = parsed[0]
            continue
        m = RE_MANIFEST_PATH.fullmatch(path)
        if m:
            manifest_lists.append((path, m.group(1), data))
            continue
        m = RE_TIMESTAMP_PATH.fullmatch(path)
        if m:
            timestamp_files.setdefault(m.group(1), set()).add(m.group(2))
            continue
        ignored.append(path)

    incomplete = []
    for path, manifest_id, data in manifest_lists:
        manifest = events.get(manifest_id)
        if manifest is None or manifest["kind"] != "manifest":
            err(path, "manifest_missing")
            continue
        ids = parse_id_list(data)
        if ids is None:
            err(path, "manifest_unsorted")
            continue
        body = manifest["body"]
        list_issues = check_manifest_list(body, ids)
        for c in list_issues:
            err(path, c)
        if list_issues:
            continue
        missing, out_of_scope = 0, False
        for i in ids:
            e = events.get(i)
            if e is not None:
                if not in_scope(e, i, body["scope"]):
                    out_of_scope = True
            elif i not in tombstones:
                missing += 1
        if out_of_scope:
            err(path, "out_of_scope")
        if missing:
            incomplete.append({"manifest": manifest_id, "missing": missing})

    without_ots = []
    for root in sorted(timestamp_files):
        kinds = timestamp_files[root]
        json_path = "timestamps/%s.json" % root
        data = files.get(json_path)
        if data is None:
            err(json_path, "timestamp_missing")
            continue
        parsed = _parse_canonical(data)
        if parsed is None or not parsed[1] or not is_timestamp_commitment(parsed[0]):
            err(json_path, "timestamp_invalid")
            continue
        c = parsed[0]
        if c["merkle_root"] != root:
            err(json_path, "timestamp_root_mismatch")
        if network is not None and c["network"] != network:
            err(json_path, "network_mismatch")
        if "ids" in kinds:
            ids_path = "timestamps/%s.ids" % root
            ids = parse_id_list(files[ids_path])
            if ids is None or not is_sorted_id_set(ids) or len(ids) != c["count"] or hv.merkle_root(ids) != c["merkle_root"]:
                err(ids_path, "timestamp_inclusion")
        if "ots" not in kinds:
            without_ots.append(root)

    errors.sort(key=lambda x: (x["path"], x["code"]))
    return {
        "ok": not errors,
        "network": network,
        "counts": {"events": len(events), "tombstones": len(tombstones), "manifests": len(manifest_lists),
                   "timestamps": len(timestamp_files)},
        "errors": errors,
        "incomplete_manifests": sorted(incomplete, key=lambda x: x["manifest"]),
        "timestamps_without_ots": without_ots,
        "ignored_paths": ignored,
        "interpretation": interpret_events(events),
    }


def read_tree(directory):
    out = {}
    for base, _dirs, names in os.walk(directory):
        for name in names:
            full = os.path.join(base, name)
            rel = os.path.relpath(full, directory).replace(os.sep, "/")
            with open(full, "rb") as handle:
                out[rel] = handle.read()
    return out


# =============================================================================
# 8. Vector runner and command line
# =============================================================================

class VectorRunner(hv.VectorRunner):
    def run_events(self):
        v = self.load("events.json")
        for c in v["valid"]:
            event_id, issues = verify_signed_event(c["signed"])
            self.check("event valid: " + c["name"], not issues and event_id == c["id"], json.dumps(issues)[:300])
            self.check("event canonical: " + c["name"], hv.canonical_bytes(c["signed"]["event"]).decode("utf-8") == c["canonical"])
        for c in v["invalid"]:
            _id, issues = verify_signed_event(c["signed"])
            self.check("event invalid: " + c["name"], bool(issues))
        _id, issues = verify_signed_event(v["valid"][0]["signed"], "humanity")
        self.check("event of another network", bool(issues))

    def run_pow_segments(self):
        for c in self.load("pow.json")["cases"]:
            self.check("pow %s" % c["id"][:12], leading_zero_bits(c["id"]) == c["leading_zero_bits"])
        for c in self.load("segments.json")["cases"]:
            self.check("segment %s/%d" % (c["id"][:12], c["bits"]), segment_of(c["id"], c["bits"]) == c["segment"])

    def run_sets(self):
        v = self.load("sets.json")
        for n, c in enumerate(v["cases"]):
            self.check("set root #%d" % n, hv.merkle_root(c["ids"]) == c["root"] and is_sorted_id_set(c["ids"]))
            self.check("set proofs #%d" % n, all(hv.verify_inclusion(c["ids"][i], p, c["root"]) for i, p in enumerate(c["proofs"])))
        for c in v["invalid_lists"]:
            self.check("set invalid: " + c["reason"], not is_sorted_id_set(c["ids"]))

    def run_timestamps(self):
        v = self.load("timestamps.json")
        self.check("timestamp digest", timestamp_digest(v["commitment"]) == v["digest"])
        self.check("timestamp commitment root", hv.merkle_root(v["ids"]) == v["commitment"]["merkle_root"])
        for n, p in enumerate(v["valid_proofs"]):
            self.check("timestamp proof #%d" % n, verify_timestamp_proof_structure(p) == v["digest"])
        for c in v["invalid_proofs"]:
            self.check("timestamp invalid: " + c["name"], verify_timestamp_proof_structure(c["proof"]) is None)

    def run_lineage(self):
        for c in self.load("lineage.json")["cases"]:
            tag = derive_lineage_tag(bytes.fromhex(c["secret_hex"]), c["network"], c["iterations"])
            self.check("lineage %s" % c["network"], tag == c["tag"])

    def run_interpretation(self):
        v = self.load("interpretation.json")
        events = {}
        for s in v["events"]:
            event_id, issues = verify_signed_event(s)
            self.check("interpretation event valid", not issues)
            events[event_id] = s["event"]
        self.check("interpretation report", interpret_events(events) == v["expected"])

    def run_archive(self):
        v = self.load("archive-report.json")
        files = read_tree(os.path.join(self.dir, "archive"))
        self.check("archive report", verify_archive(files) == v["report"])
        for t in v["tampered"]:
            copy = dict(files)
            if t["content"] is None:
                copy.pop(t["path"], None)
            else:
                copy[t["path"]] = t["content"].encode("utf-8")
            if t.get("add"):
                copy[t["add"]["path"]] = t["add"]["content"].encode("utf-8")
            self.check("archive tampered: " + t["name"], verify_archive(copy)["errors"] == t["errors"])

    def run_agreement(self):
        cases = self.load("agreement.json")["cases"]
        disagreements = []
        for n, c in enumerate(cases):
            _id, issues = verify_signed_event(c["signed"])
            if (not issues) != c["valid"]:
                disagreements.append(n)
        self.check("agreement with the reference on %d mutated events" % len(cases), not disagreements,
                   "disagreeing cases: %s" % disagreements[:20])

    def run_all(self):
        for name, func in (
            ("events.json", self.run_events),
            ("agreement.json", self.run_agreement),
            ("pow.json, segments.json", self.run_pow_segments),
            ("sets.json", self.run_sets),
            ("timestamps.json", self.run_timestamps),
            ("lineage.json", self.run_lineage),
            ("interpretation.json", self.run_interpretation),
            ("archive/", self.run_archive),
        ):
            if self.out is not None:
                self.out.write("== %s\n" % name)
            self.guarded(name, func)
        passed = sum(1 for _, ok, _ in self.results if ok)
        return passed, len(self.results) - passed


def cmd_vectors(args):
    if not os.path.isdir(args.directory):
        raise hv.InputError("not a directory: %s" % args.directory)
    passed, failed = VectorRunner(args.directory, sys.stdout).run_all()
    sys.stdout.write("\n%d passed, %d failed\n" % (passed, failed))
    return EXIT_OK if failed == 0 else EXIT_INVALID


def cmd_event(args):
    try:
        with open(args.file, "rb") as handle:
            value = hv.parse_strict_json_bytes(handle.read())
    except OSError as exc:
        raise hv.InputError(str(exc))
    event_id, issues = verify_signed_event(value, args.network)
    json.dump({"valid": not issues, "id": event_id, "issues": issues}, sys.stdout, indent=2, ensure_ascii=False)
    sys.stdout.write("\n")
    return EXIT_OK if not issues else EXIT_INVALID


def cmd_archive(args):
    if not os.path.isdir(args.directory):
        raise hv.InputError("not a directory: %s" % args.directory)
    report = verify_archive(read_tree(args.directory))
    json.dump(report, sys.stdout, indent=2, ensure_ascii=False)
    sys.stdout.write("\n")
    return EXIT_OK if report["ok"] else EXIT_INVALID


def build_parser():
    parser = argparse.ArgumentParser(
        prog="hmp2_verify.py",
        description="Independent verifier for the Humanity Memory Protocol (HMP) version 2. "
                    "Exit codes: 0 valid, 1 verification failure, 2 usage or input error.",
    )
    sub = parser.add_subparsers(dest="command", metavar="COMMAND")
    sub.required = True
    p = sub.add_parser("vectors", help="run every check in the published HMP 2 test vectors")
    p.add_argument("directory", help="path to tests/protocol-vectors/v2")
    p.set_defaults(func=cmd_vectors)
    p = sub.add_parser("event", help="verify one signed event")
    p.add_argument("file", help="signed event JSON file { event, sig }")
    p.add_argument("--network", metavar="NAME", help="require this network name")
    p.set_defaults(func=cmd_event)
    p = sub.add_parser("archive", help="verify an HMP 2 archive directory and print a JSON report")
    p.add_argument("directory", help="archive directory (hmp-archive.json, events/, ...)")
    p.set_defaults(func=cmd_archive)
    return parser


def main(argv=None):
    try:
        sys.stdout.reconfigure(errors="backslashreplace")
    except (AttributeError, ValueError):
        pass
    parser = build_parser()
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:
        return exc.code if isinstance(exc.code, int) else EXIT_USAGE
    try:
        return args.func(args)
    except hv.InputError as exc:
        sys.stderr.write("error: %s\n" % exc)
        return EXIT_USAGE
    except hv.HmpError as exc:
        sys.stderr.write("error: %s\n" % exc.message)
        return EXIT_USAGE


if __name__ == "__main__":
    sys.exit(main())
