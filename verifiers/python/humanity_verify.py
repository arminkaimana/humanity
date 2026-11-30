#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""
humanity_verify.py -- independent verifier for the Humanity Memory Protocol (HMP), version 1.

WHAT THIS IS
    A single-file, standard-library-only Python 3 program that checks the
    integrity and authenticity of a HUMANITY archive: the genesis manifest,
    the governance history, every message block, block certificates, message
    certificates, suppression notices and lineage tags.

    It was written from the protocol document (PROTOCOL.md) as a second,
    independent implementation next to the TypeScript reference. If both
    agree on the published test vectors, a future reader can trust that the
    rules are written down correctly, not merely implemented once.

HOW TO RUN (from the repository root)
    python3 -I verifiers/python/humanity_verify.py vectors tests/protocol-vectors
    python3 -I verifiers/python/humanity_verify.py archive tests/protocol-vectors/archive --genesis-hash <hex>
    python3 -I verifiers/python/humanity_verify.py read tests/protocol-vectors/archive

    The "-I" flag ("isolated mode") makes Python ignore environment variables
    and the user's site packages, so nothing but this file and the standard
    library is executed.

EXIT CODES
    0  everything that was checked is valid
    1  verification failure (something does not match the protocol)
    2  usage or input error (missing file, unreadable JSON input, bad arguments)

REQUIREMENTS
    Python 3.9 or newer. No third-party packages. Everything is in this file,
    plus the BIP-39 English word list in "bip39-english.txt" next to it
    (only needed for decoding 12-word family keys).

READING GUIDE
    The file is ordered from the smallest building blocks to the largest:
      1. constants                         7. message payload rules
      2. errors and small helpers          8. attestations and block entries
      3. strict JSON parsing                9. blocks and block certificates
      4. canonical JSON (JCS)              10. genesis and governance replay
      5. hashing and byte encodings        11. archive (chain) verification
      6. Ed25519 signature verification    12. message certificates, suppression
                                            13. lineage tags and BIP-39
                                            14. test vector runner, reader, CLI

License: Apache-2.0 (see the repository LICENSE file).
"""

import argparse
import hashlib
import hmac
import json
import os
import re
import sys
import unicodedata

# =============================================================================
# 1. Constants (PROTOCOL.md Sections 1.2, 3, 5)
# =============================================================================

PROTOCOL = "HMP"
PROTOCOL_VERSION = 1

# Domain separators. Every hash or signature input that is not a raw Merkle
# node is prefixed with one of these strings and a zero byte, so a signature
# made for one purpose can never be replayed for another.
SEP = {
    "MESSAGE": "HMP:MESSAGE:1",
    "ENTRY": "HMP:ENTRY:1",
    "BODY": "HMP:BODY:1",
    "BLOCK": "HMP:BLOCK:1",
    "PUBLISHER_SIG": "HMP:PUBLISHER_SIG:1",
    "WITNESS_SIG": "HMP:WITNESS_SIG:1",
    "AUTHOR": "HMP:AUTHOR:1",
    "MODERATION": "HMP:MODERATION:1",
    "LINEAGE": "HMP:LINEAGE:1",
    "SUPPRESSION": "HMP:SUPPRESSION:1",
    "COLLECTION": "HMP:COLLECTION:1",
    "CONTEXT": "HMP:CONTEXT:1",
    "GENESIS": "HMP:GENESIS:1",
    "GOVERNANCE": "HMP:GOVERNANCE:1",
    "GOVERNANCE_SIG": "HMP:GOVERNANCE_SIG:1",
    "ACCEPTANCE": "HMP:ACCEPTANCE:1",
    "EPOCH_SEAL": "HMP:EPOCH_SEAL:1",
    "ANCHOR": "HMP:ANCHOR:1",
    "KEY_ID": "HMP:KEY_ID:1",
    "SNAPSHOT": "HMP:SNAPSHOT:1",
    "AVAILABILITY": "HMP:AVAILABILITY:1",
    "PARTNER": "HMP:PARTNER:1",
    "SUPPRESSION_RETRACTION": "HMP:SUPPRESSION_RETRACTION:1",
    "KEY_COMPROMISE": "HMP:KEY_COMPROMISE:1",
    "FAMILY_SEAL": "HMP:FAMILY_SEAL:1",
    "ENROLLMENT": "HMP:ENROLLMENT:1",
}

# Largest integer allowed in protocol JSON: 2^53 - 1 (exactly representable
# as an IEEE 754 double, so every language can handle it).
MAX_SAFE_INTEGER = 2 ** 53 - 1

# Nesting limit for JSON values. Protocol objects are shallow; this limit only
# protects the verifier against maliciously deep input. It matches the
# TypeScript reference implementation.
MAX_JSON_DEPTH = 64

# Message limits (PROTOCOL.md Section 3.1).
MIN_CONTENT_CODE_POINTS = 20
MAX_CONTENT_CODE_POINTS = 2000
MAX_CONTENT_BYTES = 8192
MAX_CONTEXT_NOTE_CODE_POINTS = 500
MAX_DISPLAY_NAME_CODE_POINTS = 64
MAX_REGION_CODE_POINTS = 100
# Not stated in PROTOCOL.md; taken from the TypeScript reference.
MAX_LINEAGE_PUBLIC_LABEL_CODE_POINTS = 100
MAX_RECIPIENT_YEAR = 99999

# Block limits (PROTOCOL.md Section 5).
MAX_MESSAGES_PER_BLOCK = 1000
MAX_BLOCK_MESSAGE_BYTES = 8 * 1024 * 1024
MAX_PROOF_LENGTH = 64

LINEAGE_SCHEME = "pbkdf2-sha256-v1"
LINEAGE_ITERATIONS = 600000
FAMILY_SECRET_BYTES = 16

# Sealed family messages (PROTOCOL.md Section 3.5).
SEAL_SCHEME = "hkdf-sha256-aes256gcm-v1"
SEAL_IV_BYTES = 12
SEAL_TAG_BYTES = 16
SEAL_KEY_BYTES = 32
SEAL_MAX_PLAINTEXT_BYTES = 12288

IDENTITY_TYPES = ("anonymous", "pseudonym", "self_declared_name")
AUTHORSHIP_TYPES = ("human", "ai_assisted", "undisclosed", "transcribed")
RECIPIENT_TYPES = ("next_generation", "future_year", "all_future_generations")
REVIEW_TYPES = ("automated", "human", "automated_and_human")
CATEGORIES = (
    "personal_memories",
    "life_lessons",
    "love_and_family",
    "hopes_for_the_future",
    "warnings",
    "philosophy",
    "culture_and_traditions",
    "scientific_knowledge",
    "everyday_life",
    "historical_observations",
    "questions_for_future_generations",
    "other",
)

PAYLOAD_FIELDS = (
    "protocol", "version", "type", "network_id", "nonce", "created_at", "language",
    "author", "origin", "recipient", "category", "content", "context_note",
    "sealed", "lineage", "author_key", "assisted_by", "consent_version", "moderation_policy_version",
)

HEADER_FIELDS = (
    "protocol", "version", "network_id", "type", "height", "epoch",
    "previous_block_hash", "created_at", "message_count", "first_message_sequence",
    "last_message_sequence", "merkle_root", "body_hash", "publisher_key_id",
    "hash_algorithm", "signature_algorithm",
)

EPOCH_CONFIG_FIELDS = (
    "epoch", "publisher_key", "witness_keys", "witness_quorum",
    "moderation_operator_keys", "moderation_policies", "suppression_signer_keys",
    "suppression_threshold", "curator_keys", "context_editor_keys",
    "partner_approver_keys",
)

# Exit codes.
EXIT_OK = 0
EXIT_INVALID = 1
EXIT_USAGE = 2

# Regular expressions. All use re.ASCII so that "[0-9]" style classes never
# match digits from other scripts, and all are applied with fullmatch() so
# that "$" can never match before a trailing newline.
RE_NETWORK_ID = re.compile(r"[a-z0-9][a-z0-9-]{0,62}[a-z0-9]", re.ASCII)
RE_TIMESTAMP = re.compile(r"([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})Z", re.ASCII)
RE_DATE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", re.ASCII)
RE_LANGUAGE = re.compile(r"[A-Za-z]{2,3}(?:-[A-Za-z0-9]{1,8})*", re.ASCII)
RE_VERSION = re.compile(r"[0-9]+\.[0-9]+(?:\.[0-9]+)?", re.ASCII)
RE_NONCE = re.compile(r"[0-9a-f]{32}", re.ASCII)
RE_SHA256_HEX = re.compile(r"[0-9a-f]{64}", re.ASCII)
RE_HEX = re.compile(r"(?:[0-9a-f]{2})*", re.ASCII)
RE_BASE64URL = re.compile(r"[A-Za-z0-9_-]*", re.ASCII)
RE_PUBLIC_KEY_TEXT = re.compile(r"[A-Za-z0-9_-]{43}", re.ASCII)
RE_COUNTRY = re.compile(r"[A-Z]{2}", re.ASCII)
RE_REASON_CODE = re.compile(r"[a-z][a-z0-9_]{1,63}", re.ASCII)


# =============================================================================
# 2. Errors and small helpers
# =============================================================================

class HmpError(Exception):
    """A protocol-level error with a short machine-readable code."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


class GovernanceError(HmpError):
    """The governance chain (genesis plus transitions) is invalid."""

    def __init__(self, message):
        super().__init__("governance_invalid", message)


def is_int(value):
    """True for JSON integers. In Python, True and False are also ints; exclude them."""
    return type(value) is int


def is_safe_int(value):
    return is_int(value) and -MAX_SAFE_INTEGER <= value <= MAX_SAFE_INTEGER


def int_equals(value, expected):
    """Integer equality that does not treat the boolean true as the number 1."""
    return is_int(value) and value == expected


def is_object(value):
    return isinstance(value, dict)


def is_sha256_hex(value):
    return isinstance(value, str) and RE_SHA256_HEX.fullmatch(value) is not None


def utf16_length(text):
    """Length in UTF-16 code units (what JavaScript calls string.length)."""
    return len(text.encode("utf-16-le")) // 2


# =============================================================================
# 3. Strict JSON parsing (PROTOCOL.md Section 2)
# =============================================================================
#
# The standard json module is used for tokenizing, with hooks that enforce the
# HMP profile:
#   - object_pairs_hook rejects duplicate keys,
#   - parse_float rejects fractions and exponents,
#   - parse_int rejects -0 and integers beyond 2^53 - 1,
#   - parse_constant rejects NaN and Infinity (which are not JSON anyway).
# After parsing, every string (keys included) is checked for surrogate code
# points. Python decodes an escaped lone surrogate such as "\ud800" into a
# string containing U+D800; a properly paired escape becomes one scalar value.
# Literal surrogates cannot occur because the bytes are decoded as strict UTF-8.
# json.loads already rejects trailing data ("Extra data") and unescaped control
# characters in strings (strict mode), and a leading byte order mark.

def _reject_float(text):
    raise HmpError("json_number", "Only integers are allowed (found %r)" % text)


def _reject_constant(text):
    raise HmpError("json_number", "Non-finite numbers are not allowed (found %s)" % text)


def _parse_int(text):
    if text == "-0":
        raise HmpError("json_number", "Negative zero is not allowed")
    # Reject absurdly long literals before converting (cheap, and avoids
    # Python's own digit limit error).
    if len(text.lstrip("-")) > 16:
        raise HmpError("json_number", "Integer out of supported range")
    value = int(text)
    if not -MAX_SAFE_INTEGER <= value <= MAX_SAFE_INTEGER:
        raise HmpError("json_number", "Integer out of supported range")
    return value


def _object_pairs(pairs):
    out = {}
    for key, value in pairs:
        if key in out:
            raise HmpError("json_duplicate_key", "Duplicate key %r" % key)
        out[key] = value
    return out


def _has_surrogate(text):
    for ch in text:
        if 0xD800 <= ord(ch) <= 0xDFFF:
            return True
    return False


def _check_parsed(value):
    """Iteratively check depth and Unicode well-formedness of a parsed value."""
    stack = [(value, 0)]
    while stack:
        item, depth = stack.pop()
        if depth > MAX_JSON_DEPTH:
            raise HmpError("json_too_deep", "JSON nesting exceeds limit")
        if isinstance(item, str):
            if _has_surrogate(item):
                raise HmpError("invalid_unicode", "String contains an unpaired surrogate")
        elif isinstance(item, list):
            for child in item:
                stack.append((child, depth + 1))
        elif isinstance(item, dict):
            for key, child in item.items():
                if _has_surrogate(key):
                    raise HmpError("invalid_unicode", "Key contains an unpaired surrogate")
                stack.append((child, depth + 1))


def parse_strict_json(text):
    """Parse JSON text under the HMP profile. Raises HmpError on any violation."""
    if not isinstance(text, str):
        raise HmpError("json_parse", "Expected text")
    try:
        value = json.loads(
            text,
            object_pairs_hook=_object_pairs,
            parse_float=_reject_float,
            parse_int=_parse_int,
            parse_constant=_reject_constant,
        )
    except HmpError:
        raise
    except RecursionError:
        raise HmpError("json_too_deep", "JSON nesting exceeds limit")
    except ValueError as exc:  # json.JSONDecodeError is a ValueError
        raise HmpError("json_parse", str(exc))
    _check_parsed(value)
    return value


def parse_strict_json_bytes(data):
    """Decode bytes as strict UTF-8 (no byte order mark), then parse strictly."""
    try:
        text = data.decode("utf-8")  # 'strict' error handling: rejects invalid UTF-8
    except UnicodeDecodeError as exc:
        raise HmpError("invalid_utf8", "Invalid UTF-8: %s" % exc)
    return parse_strict_json(text)


def load_json_file(path):
    with open(path, "rb") as handle:
        return parse_strict_json_bytes(handle.read())


# =============================================================================
# 4. Canonical JSON: RFC 8785 (JCS), HMP integer profile (PROTOCOL.md Section 2)
# =============================================================================
#
# Python's json.dumps is NOT used for canonicalization: its escaping and key
# ordering differ from RFC 8785. The serializer below is written out in full.

_SHORT_ESCAPES = {
    0x22: '\\"',
    0x5C: "\\\\",
    0x08: "\\b",
    0x09: "\\t",
    0x0A: "\\n",
    0x0C: "\\f",
    0x0D: "\\r",
}


def _canonical_string(text):
    if _has_surrogate(text):
        raise HmpError("invalid_unicode", "String contains an unpaired surrogate")
    parts = ['"']
    for ch in text:
        code = ord(ch)
        if code in _SHORT_ESCAPES:
            parts.append(_SHORT_ESCAPES[code])
        elif code < 0x20:
            parts.append("\\u%04x" % code)  # lowercase hex, as RFC 8785 requires
        else:
            parts.append(ch)  # every other character is written literally
    parts.append('"')
    return "".join(parts)


def _utf16_sort_key(key):
    # RFC 8785 Section 3.2.3: compare keys as sequences of UTF-16 code units.
    # Big-endian UTF-16 bytes compare in exactly that order.
    return key.encode("utf-16-be")


def canonicalize(value, _depth=0):
    """Return the canonical JSON text of a value."""
    if _depth > MAX_JSON_DEPTH:
        raise HmpError("json_too_deep", "JSON nesting exceeds limit")
    if value is None:
        return "null"
    if value is True:
        return "true"
    if value is False:
        return "false"
    if is_int(value):
        if not -MAX_SAFE_INTEGER <= value <= MAX_SAFE_INTEGER:
            raise HmpError("json_number", "Integer out of supported range")
        return str(value)
    if isinstance(value, str):
        return _canonical_string(value)
    if isinstance(value, (list, tuple)):
        return "[" + ",".join(canonicalize(v, _depth + 1) for v in value) + "]"
    if isinstance(value, dict):
        parts = []
        for key in sorted(value.keys(), key=_utf16_sort_key):
            if not isinstance(key, str):
                raise HmpError("json_type", "Object keys must be strings")
            parts.append(_canonical_string(key) + ":" + canonicalize(value[key], _depth + 1))
        return "{" + ",".join(parts) + "}"
    raise HmpError("json_type", "Unsupported value type %s" % type(value).__name__)


def canonical_bytes(value):
    return canonicalize(value).encode("utf-8")


# =============================================================================
# 5. Hashing and byte encodings (PROTOCOL.md Sections 1, 1.1)
# =============================================================================

def sha256(data):
    return hashlib.sha256(data).digest()


def domain_input(separator, data):
    """UTF8(separator) || 0x00 || data"""
    return separator.encode("utf-8") + b"\x00" + data


def domain_hash(separator, data):
    return sha256(domain_input(separator, data))


def object_hash(separator, value):
    """Lowercase hex of SHA-256(UTF8(separator) || 0x00 || JCS(value))."""
    return domain_hash(separator, canonical_bytes(value)).hex()


def from_hex(text, expected_length=None):
    """Strict lowercase hexadecimal decoding."""
    if not isinstance(text, str) or RE_HEX.fullmatch(text) is None:
        raise HmpError("invalid_hex", "Expected lowercase hexadecimal")
    data = bytes.fromhex(text)
    if expected_length is not None and len(data) != expected_length:
        raise HmpError("invalid_length", "Expected %d bytes, got %d" % (expected_length, len(data)))
    return data


_B64URL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"


def to_base64url(data):
    """Base64url without padding (RFC 4648 Section 5)."""
    out = []
    for i in range(0, len(data), 3):
        chunk = data[i:i + 3]
        n = int.from_bytes(chunk + b"\x00" * (3 - len(chunk)), "big")
        chars = [_B64URL_ALPHABET[(n >> shift) & 63] for shift in (18, 12, 6, 0)]
        out.append("".join(chars[:len(chunk) + 1]))
    return "".join(out)


def from_base64url(text, expected_length=None):
    """
    Strict base64url decoding without padding: rejects '=', characters outside
    the URL-safe alphabet, impossible lengths and non-zero unused trailing bits
    (so every byte string has exactly one accepted encoding).
    """
    if not isinstance(text, str) or RE_BASE64URL.fullmatch(text) is None or len(text) % 4 == 1:
        raise HmpError("invalid_base64url", "Invalid base64url string")
    bits = 0
    value = 0
    out = bytearray()
    for ch in text:
        value = (value << 6) | _B64URL_ALPHABET.index(ch)
        bits += 6
        if bits >= 8:
            bits -= 8
            out.append((value >> bits) & 0xFF)
    if bits > 0 and (value & ((1 << bits) - 1)) != 0:
        raise HmpError("invalid_base64url", "Non-canonical base64url encoding")
    data = bytes(out)
    if expected_length is not None and len(data) != expected_length:
        raise HmpError("invalid_length", "Expected %d bytes, got %d" % (expected_length, len(data)))
    return data


# =============================================================================
# 6. Ed25519 signature verification (RFC 8032)
# =============================================================================
#
# Adapted from the Python reference code in RFC 8032 Section 6
# ("Ed25519 Python Illustration"), by S. Josefsson and I. Liusvaara.
# That code is an IETF Code Component: Copyright (c) 2017 IETF Trust and the
# persons identified as the document authors. All rights reserved. It is
# licensed under the Simplified BSD License as described in Section 4.e of the
# IETF Trust's Legal Provisions Relating to IETF Documents.
#
# Only verification (and public-key derivation, used by the test vector
# runner) is implemented; this program never signs anything.
#
# Verification is STRICT (RFC 8032 Section 5.1.7, no ZIP-215 relaxations):
#   - the public key and R must be canonical point encodings (y < p, and
#     x = 0 with the sign bit set is rejected),
#   - S must be canonical (S < L),
#   - the equation checked is the cofactored [8][S]B == [8]R + [8][k]A, the
#     form RFC 8032 Section 5.1.7 specifies and PROTOCOL.md Section 1.3 requires
#     (it matches the TypeScript reference implementation exactly),
#   - public keys of small order (the 8 torsion points) are rejected, as
#     PROTOCOL.md Section 1.3 requires.
#
# This code is not constant time. That is acceptable: verification handles
# only public data. Never use it to sign.

ED_P = 2 ** 255 - 19                                        # field prime
ED_L = 2 ** 252 + 27742317777372353535851937790883648493    # group order


def _inv(x):
    return pow(x, ED_P - 2, ED_P)


ED_D = -121665 * _inv(121666) % ED_P                        # curve constant d
ED_SQRT_M1 = pow(2, (ED_P - 1) // 4, ED_P)                  # square root of -1

# Points are kept in extended homogeneous coordinates (X, Y, Z, T) with
# x = X/Z, y = Y/Z, x*y = T/Z.
ED_IDENTITY = (0, 1, 1, 0)


def _point_add(P, Q):
    A = (P[1] - P[0]) * (Q[1] - Q[0]) % ED_P
    B = (P[1] + P[0]) * (Q[1] + Q[0]) % ED_P
    C = 2 * P[3] * Q[3] * ED_D % ED_P
    D = 2 * P[2] * Q[2] % ED_P
    E, F, G, H = B - A, D - C, D + C, B + A
    return (E * F % ED_P, G * H % ED_P, F * G % ED_P, E * H % ED_P)


def _point_mul(s, P):
    Q = ED_IDENTITY
    while s > 0:
        if s & 1:
            Q = _point_add(Q, P)
        P = _point_add(P, P)
        s >>= 1
    return Q


def _point_equal(P, Q):
    # x1/z1 == x2/z2  <=>  x1*z2 == x2*z1 (and likewise for y)
    if (P[0] * Q[2] - Q[0] * P[2]) % ED_P != 0:
        return False
    if (P[1] * Q[2] - Q[1] * P[2]) % ED_P != 0:
        return False
    return True


def _recover_x(y, sign):
    """RFC 8032 Section 5.1.3, steps 2-4. Returns None if no valid x exists."""
    if y >= ED_P:
        return None                      # non-canonical y
    x2 = (y * y - 1) * _inv(ED_D * y * y + 1)
    if x2 == 0:
        if sign:
            return None                  # x = 0 with sign bit 1 is non-canonical
        return 0
    x = pow(x2, (ED_P + 3) // 8, ED_P)
    if (x * x - x2) % ED_P != 0:
        x = x * ED_SQRT_M1 % ED_P
    if (x * x - x2) % ED_P != 0:
        return None                      # not a point on the curve
    if (x & 1) != sign:
        x = ED_P - x
    return x


_G_Y = 4 * _inv(5) % ED_P
_G_X = _recover_x(_G_Y, 0)
ED_BASE = (_G_X, _G_Y, 1, _G_X * _G_Y % ED_P)


def _point_compress(P):
    zinv = _inv(P[2])
    x = P[0] * zinv % ED_P
    y = P[1] * zinv % ED_P
    return int.to_bytes(y | ((x & 1) << 255), 32, "little")


def _point_decompress(data):
    """Strict decoding of a 32-byte point encoding; None if invalid."""
    if len(data) != 32:
        return None
    y = int.from_bytes(data, "little")
    sign = y >> 255
    y &= (1 << 255) - 1
    x = _recover_x(y, sign)
    if x is None:
        return None
    return (x, y, 1, x * y % ED_P)


def _is_small_order(P):
    return _point_equal(_point_mul(8, P), ED_IDENTITY)


def ed25519_public_key_from_seed(seed):
    """Derive the 32-byte public key from a 32-byte secret seed (RFC 8032 Section 5.1.5)."""
    if len(seed) != 32:
        raise HmpError("invalid_length", "Secret seed must be 32 bytes")
    h = hashlib.sha512(seed).digest()
    a = int.from_bytes(h[:32], "little")
    a &= (1 << 254) - 8
    a |= 1 << 254
    return _point_compress(_point_mul(a, ED_BASE))


def ed25519_is_valid_public_key(public_key):
    """Canonical encoding of a curve point that is not of small order."""
    point = _point_decompress(public_key)
    return point is not None and not _is_small_order(point)


def ed25519_verify(public_key, message, signature):
    """Strict RFC 8032 Ed25519 verification. Returns True or False, never raises."""
    if len(public_key) != 32 or len(signature) != 64:
        return False
    A = _point_decompress(public_key)
    if A is None or _is_small_order(A):
        return False
    R_bytes = signature[:32]
    R = _point_decompress(R_bytes)
    if R is None:
        return False
    s = int.from_bytes(signature[32:], "little")
    if s >= ED_L:
        return False                      # non-canonical S (signature malleability)
    k = int.from_bytes(hashlib.sha512(R_bytes + public_key + message).digest(), "little") % ED_L
    left = _point_mul(8, _point_mul(s, ED_BASE))
    right = _point_mul(8, _point_add(R, _point_mul(k, A)))
    return _point_equal(left, right)


# --- HMP key helpers (PROTOCOL.md Section 1.3) -------------------------------

_public_key_cache = {}


def is_public_key(value):
    """A base64url (43 characters) canonical Ed25519 point that is not of small order."""
    if not isinstance(value, str) or RE_PUBLIC_KEY_TEXT.fullmatch(value) is None:
        return False
    if value in _public_key_cache:
        return _public_key_cache[value]
    try:
        result = ed25519_is_valid_public_key(from_base64url(value, 32))
    except HmpError:
        result = False
    _public_key_cache[value] = result
    return result


def key_id_of(public_key):
    """key_id = HEX(SHA256("HMP:KEY_ID:1" || 0x00 || public_key_bytes))"""
    return domain_hash(SEP["KEY_ID"], from_base64url(public_key, 32)).hex()


def verify_domain(public_key, signature, separator, data):
    """Verify sign(separator, data) made by public_key. Never raises."""
    try:
        sig = from_base64url(signature, 64)
        pub = from_base64url(public_key, 32)
    except HmpError:
        return False
    return ed25519_verify(pub, domain_input(separator, data), sig)


def count_valid_signatures(signatures, authorized_keys, separator, data):
    """
    Count valid signatures from DISTINCT authorized keys. Signatures by unknown
    keys, duplicates and malformed entries are ignored (PROTOCOL.md 5.4).
    """
    by_id = {}
    for key in authorized_keys:
        try:
            by_id[key_id_of(key)] = key
        except HmpError:
            continue
    counted = set()
    if not isinstance(signatures, list):
        return 0
    for item in signatures:
        if not is_object(item):
            continue
        key_id = item.get("key_id")
        if not isinstance(key_id, str) or key_id not in by_id or key_id in counted:
            continue
        if verify_domain(by_id[key_id], item.get("signature"), separator, data):
            counted.add(key_id)
    return len(counted)


# =============================================================================
# 7. Message payload rules (PROTOCOL.md Section 3)
# =============================================================================

# "Whitespace" for the trimming rule. This is the set of characters that the
# JavaScript String.prototype.trim() removes (WhiteSpace and LineTerminator in
# ECMAScript), which the reference implementation uses. It differs from
# Python's str.isspace() mainly in U+FEFF (included here) and some control
# characters (which are forbidden in text anyway).
TRIM_WHITESPACE = frozenset(
    "\u0009\u000a\u000b\u000c\u000d   "
    "           "
    "    　﻿"
)


def _forbidden_multiline(code):
    return (
        code <= 0x09
        or 0x0B <= code <= 0x1F
        or 0x7F <= code <= 0x9F
        or 0xFDD0 <= code <= 0xFDEF
        or code in (0xFFFE, 0xFFFF)
    )


def _forbidden_single_line(code):
    return code <= 0x1F or 0x7F <= code <= 0x9F or code in (0x2028, 0x2029)


def is_rfc3339_utc(value):
    """Exactly YYYY-MM-DDTHH:MM:SSZ and a real calendar time (no leap seconds)."""
    if not isinstance(value, str):
        return False
    m = RE_TIMESTAMP.fullmatch(value)
    if m is None:
        return False
    year, month, day, hour, minute, second = (int(g) for g in m.groups())
    if not 1 <= month <= 12:
        return False
    leap = (year % 4 == 0 and year % 100 != 0) or year % 400 == 0
    days_in_month = [31, 29 if leap else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1]
    if not 1 <= day <= days_in_month:
        return False
    return hour <= 23 and minute <= 59 and second <= 59


class _Issues:
    def __init__(self):
        self.items = []

    def add(self, path, code, message):
        self.items.append({"path": path, "code": code, "message": message})

    def exact_keys(self, path, obj, keys):
        for k in obj:
            if k not in keys:
                self.add("%s.%s" % (path, k), "unknown_field", "Unknown field")
        for k in keys:
            if k not in obj:
                self.add("%s.%s" % (path, k), "missing_field", "Missing field")


def _check_plain_text(issues, base, content, context_note):
    _check_text(issues, base + ".content", content, MIN_CONTENT_CODE_POINTS,
                MAX_CONTENT_CODE_POINTS, multiline=True, max_bytes=MAX_CONTENT_BYTES)
    if context_note is not None:
        _check_text(issues, base + ".context_note", context_note,
                    1, MAX_CONTEXT_NOTE_CODE_POINTS, multiline=True)


def _is_base64url_of_length(value, minimum, maximum):
    if not isinstance(value, str):
        return False
    try:
        n = len(from_base64url(value))
    except HmpError:
        return False
    return minimum <= n <= maximum


def validate_sealed_plaintext(data):
    """Checks decrypted sealed plaintext: JCS of exactly {content, context_note} obeying the text rules."""
    issues = _Issues()
    if len(data) > SEAL_MAX_PLAINTEXT_BYTES:
        issues.add("$sealed", "too_large", "Plaintext too large")
        return issues.items
    try:
        value = parse_strict_json_bytes(data)
    except HmpError:
        issues.add("$sealed", "json", "Sealed plaintext is not strict JSON")
        return issues.items
    if not is_object(value):
        issues.add("$sealed", "type", "Expected object")
        return issues.items
    issues.exact_keys("$sealed", value, ("content", "context_note"))
    _check_plain_text(issues, "$sealed", value.get("content"), value.get("context_note"))
    if not issues.items and canonical_bytes(value) != data:
        issues.add("$sealed", "not_canonical", "Sealed plaintext must be JCS-encoded")
    return issues.items


def _check_text(issues, path, value, minimum, maximum, multiline, max_bytes=None):
    """Text rules of PROTOCOL.md Section 3.2. Verifiers check text; they never normalize it."""
    if not isinstance(value, str):
        issues.add(path, "type", "Expected string")
        return
    if not unicodedata.is_normalized("NFC", value):
        issues.add(path, "not_nfc", "Text must be NFC-normalized")
    forbidden = _forbidden_multiline if multiline else _forbidden_single_line
    if any(forbidden(ord(ch)) for ch in value):
        issues.add(path, "forbidden_character", "Text contains forbidden control characters")
    if value and (value[0] in TRIM_WHITESPACE or value[-1] in TRIM_WHITESPACE):
        issues.add(path, "untrimmed", "Text must not start or end with whitespace")
    n = len(value)  # Python string length is the number of code points
    if n < minimum:
        issues.add(path, "too_short", "Minimum %d characters" % minimum)
    if n > maximum:
        issues.add(path, "too_long", "Maximum %d characters" % maximum)
    if max_bytes is not None and len(value.encode("utf-8")) > max_bytes:
        issues.add(path, "too_large", "Maximum %d UTF-8 bytes" % max_bytes)


def validate_message_payload(value):
    """Return a list of issues (empty when the payload is valid)."""
    issues = _Issues()
    if not is_object(value):
        issues.add("$", "type", "Expected object")
        return issues.items
    issues.exact_keys("$", value, PAYLOAD_FIELDS)
    if value.get("protocol") != PROTOCOL:
        issues.add("$.protocol", "value", "Expected HMP")
    if not int_equals(value.get("version"), PROTOCOL_VERSION):
        issues.add("$.version", "value", "Expected version 1")
    if value.get("type") != "message":
        issues.add("$.type", "value", "Expected message")
    network_id = value.get("network_id")
    if not isinstance(network_id, str) or RE_NETWORK_ID.fullmatch(network_id) is None:
        issues.add("$.network_id", "format", "Invalid network identifier")
    nonce = value.get("nonce")
    if not isinstance(nonce, str) or RE_NONCE.fullmatch(nonce) is None:
        issues.add("$.nonce", "format", "Nonce must be 32 lowercase hex characters")
    created_at = value.get("created_at")
    if not is_rfc3339_utc(created_at):
        issues.add("$.created_at", "format", "Expected RFC 3339 UTC timestamp YYYY-MM-DDTHH:MM:SSZ")
    language = value.get("language")
    if not isinstance(language, str) or len(language) > 35 or RE_LANGUAGE.fullmatch(language) is None:
        issues.add("$.language", "format", "Expected BCP 47 language tag")

    author = value.get("author")
    if not is_object(author):
        issues.add("$.author", "type", "Expected object")
    else:
        issues.exact_keys("$.author", author, ("display_name", "identity_type", "authorship"))
        if author.get("identity_type") not in IDENTITY_TYPES:
            issues.add("$.author.identity_type", "value", "Invalid identity type")
        if author.get("authorship") not in AUTHORSHIP_TYPES:
            issues.add("$.author.authorship", "value", "Invalid authorship")
        if author.get("identity_type") == "anonymous":
            if author.get("display_name") is not None:
                issues.add("$.author.display_name", "value", "Anonymous messages have no display name")
        else:
            _check_text(issues, "$.author.display_name", author.get("display_name"),
                        1, MAX_DISPLAY_NAME_CODE_POINTS, multiline=False)

    origin = value.get("origin")
    if not is_object(origin):
        issues.add("$.origin", "type", "Expected object")
    else:
        issues.exact_keys("$.origin", origin, ("country", "region"))
        country = origin.get("country")
        if country is not None and (not isinstance(country, str) or RE_COUNTRY.fullmatch(country) is None):
            issues.add("$.origin.country", "format", "Expected ISO 3166-1 alpha-2 code or null")
        if origin.get("region") is not None:
            _check_text(issues, "$.origin.region", origin.get("region"),
                        1, MAX_REGION_CODE_POINTS, multiline=False)

    recipient = value.get("recipient")
    if not is_object(recipient):
        issues.add("$.recipient", "type", "Expected object")
    else:
        issues.exact_keys("$.recipient", recipient, ("type", "year"))
        if recipient.get("type") not in RECIPIENT_TYPES:
            issues.add("$.recipient.type", "value", "Invalid recipient type")
        year = recipient.get("year")
        if recipient.get("type") == "future_year":
            created_year = None
            if isinstance(created_at, str) and re.fullmatch(r"[0-9]{4}", created_at[:4], re.ASCII):
                created_year = int(created_at[:4])
            if not is_safe_int(year) or year > MAX_RECIPIENT_YEAR:
                issues.add("$.recipient.year", "value", "Invalid recipient year")
            elif created_year is None or year <= created_year:
                issues.add("$.recipient.year", "value", "Recipient year must be after the creation year")
        elif year is not None:
            issues.add("$.recipient.year", "value", "Year must be null for this recipient type")

    if value.get("category") not in CATEGORIES:
        issues.add("$.category", "value", "Invalid category")
    sealed = value.get("sealed")
    if sealed is None:
        _check_plain_text(issues, "$", value.get("content"), value.get("context_note"))
    elif not is_object(sealed):
        issues.add("$.sealed", "type", "Expected object or null")
    else:
        issues.exact_keys("$.sealed", sealed, ("scheme", "iv", "ciphertext"))
        if sealed.get("scheme") != SEAL_SCHEME:
            issues.add("$.sealed.scheme", "value", "Unsupported seal scheme")
        if not _is_base64url_of_length(sealed.get("iv"), SEAL_IV_BYTES, SEAL_IV_BYTES):
            issues.add("$.sealed.iv", "format", "Expected 12 bytes of base64url")
        if not _is_base64url_of_length(sealed.get("ciphertext"), SEAL_TAG_BYTES + 1,
                                       SEAL_MAX_PLAINTEXT_BYTES + SEAL_TAG_BYTES):
            issues.add("$.sealed.ciphertext", "format", "Ciphertext length out of range")
        if value.get("content") is not None:
            issues.add("$.content", "value", "Sealed messages carry no public content")
        if value.get("context_note") is not None:
            issues.add("$.context_note", "value", "Sealed messages carry no public context note")
        if value.get("lineage") is None:
            issues.add("$.lineage", "value", "Sealed messages require a lineage tag")

    lineage = value.get("lineage")
    if lineage is not None:
        if not is_object(lineage):
            issues.add("$.lineage", "type", "Expected object or null")
        else:
            issues.exact_keys("$.lineage", lineage, ("scheme", "iterations", "tag", "public_label"))
            if lineage.get("scheme") != LINEAGE_SCHEME:
                issues.add("$.lineage.scheme", "value", "Unsupported lineage scheme")
            if not int_equals(lineage.get("iterations"), LINEAGE_ITERATIONS):
                issues.add("$.lineage.iterations", "value", "Expected %d" % LINEAGE_ITERATIONS)
            if not is_sha256_hex(lineage.get("tag")):
                issues.add("$.lineage.tag", "format", "Expected 64 lowercase hex characters")
            if lineage.get("public_label") is not None:
                _check_text(issues, "$.lineage.public_label", lineage.get("public_label"),
                            1, MAX_LINEAGE_PUBLIC_LABEL_CODE_POINTS, multiline=False)

    author_key = value.get("author_key")
    if author_key is not None:
        if not is_object(author_key):
            issues.add("$.author_key", "type", "Expected object or null")
        else:
            issues.exact_keys("$.author_key", author_key, ("algorithm", "public_key"))
            if author_key.get("algorithm") != "ed25519":
                issues.add("$.author_key.algorithm", "value", "Expected ed25519")
            if not is_public_key(author_key.get("public_key")):
                issues.add("$.author_key.public_key", "format", "Invalid Ed25519 public key")

    # assisted_by: the partner that helped record the message (PROTOCOL.md Section 3.1).
    assisted_by = value.get("assisted_by")
    if assisted_by is not None:
        if not is_object(assisted_by):
            issues.add("$.assisted_by", "type", "Expected object or null")
        else:
            issues.exact_keys("$.assisted_by", assisted_by, ("partner_key_id",))
            if not is_sha256_hex(assisted_by.get("partner_key_id")):
                issues.add("$.assisted_by.partner_key_id", "format", "Expected 64 lowercase hex characters")
    author = value.get("author")
    if is_object(author) and author.get("authorship") == "transcribed" and assisted_by is None:
        issues.add("$.assisted_by", "value", "Transcribed messages must name the assisting partner")

    for field in ("consent_version", "moderation_policy_version"):
        v = value.get(field)
        if not isinstance(v, str) or RE_VERSION.fullmatch(v) is None:
            issues.add("$." + field, "format", "Expected version string such as 1.0")
    return issues.items


def compute_message_id(payload):
    """message_id = object_hash("HMP:MESSAGE:1", payload)"""
    return object_hash(SEP["MESSAGE"], payload)


# =============================================================================
# 8. Attestations and block entries (PROTOCOL.md Sections 4, 5.1)
# =============================================================================

MODERATION_FIELDS = ("operator_key_id", "policy_version", "policy_digest", "review_type", "decided_on", "signature")


def is_moderation_attestation_shape(value):
    if not is_object(value) or set(value.keys()) != set(MODERATION_FIELDS):
        return False
    return (
        is_sha256_hex(value["operator_key_id"])
        and isinstance(value["policy_version"], str)
        and is_sha256_hex(value["policy_digest"])
        and value["review_type"] in REVIEW_TYPES
        and isinstance(value["decided_on"], str)
        and RE_DATE.fullmatch(value["decided_on"]) is not None
        and isinstance(value["signature"], str)
    )


def moderation_signing_bytes(message_id, attestation):
    return canonical_bytes({
        "message_id": message_id,
        "operator_key_id": attestation["operator_key_id"],
        "policy_version": attestation["policy_version"],
        "policy_digest": attestation["policy_digest"],
        "review_type": attestation["review_type"],
        "decided_on": attestation["decided_on"],
    })


def verify_author_attestation(public_key, message_id, signature):
    if not is_sha256_hex(message_id) or not is_public_key(public_key) or not isinstance(signature, str):
        return False
    return verify_domain(public_key, signature, SEP["AUTHOR"], bytes.fromhex(message_id))


def verify_moderation_attestation(public_key, message_id, attestation):
    if not is_moderation_attestation_shape(attestation) or key_id_of(public_key) != attestation["operator_key_id"]:
        return False
    return verify_domain(public_key, attestation["signature"], SEP["MODERATION"],
                         moderation_signing_bytes(message_id, attestation))


def is_tombstone(entry):
    return is_object(entry) and entry.get("type") == "redaction_tombstone"


def compute_entry_digest(entry):
    """entry_digest = object_hash("HMP:ENTRY:1", entry)"""
    return object_hash(SEP["ENTRY"], entry)


def compute_body_hash(entry_digests):
    """body_hash = object_hash("HMP:BODY:1", [entry_digest, ...])"""
    return object_hash(SEP["BODY"], list(entry_digests))


def compute_block_hash(header):
    """block_hash = object_hash("HMP:BLOCK:1", header)"""
    return object_hash(SEP["BLOCK"], header)


def _issue(code, message, message_id=None):
    item = {"code": code, "message": message}
    if message_id is not None:
        item["message_id"] = message_id
    return item


def verify_entry(entry, network_id, config):
    """
    Check one (non-tombstone) block entry: payload rules, network, identifier,
    author attestation and moderation attestation under the epoch `config`.
    Returns (issues, canonical_payload_byte_count).
    """
    issues = []
    message_id = entry.get("message_id")
    mid = message_id if isinstance(message_id, str) else None
    payload = entry.get("payload")
    content_bytes = 0
    problems = validate_message_payload(payload)
    if problems:
        detail = "; ".join("%s: %s" % (p["path"], p["message"]) for p in problems)
        issues.append(_issue("payload_invalid", detail, mid))
    else:
        if payload["network_id"] != network_id:
            issues.append(_issue("payload_network", "Payload network mismatch", mid))
        if compute_message_id(payload) != message_id:
            issues.append(_issue("message_id_mismatch", "Message identifier does not match payload", mid))
        content_bytes = len(canonical_bytes(payload))
        author_key = payload["author_key"]
        signature = entry.get("author_signature")
        if author_key is not None:
            if signature is None or not verify_author_attestation(author_key["public_key"], message_id, signature):
                issues.append(_issue("author_signature", "Invalid or missing author signature", mid))
        elif signature is not None:
            issues.append(_issue("author_signature", "Author signature without author key", mid))
        # Moderation: operator key and (version, digest) pair must be authorized
        # in this epoch, the signature must verify, and the policy version must
        # equal the payload's moderation_policy_version.
        attestation = entry.get("moderation")
        operator_key = None
        policy_ok = False
        if is_moderation_attestation_shape(attestation):
            for key in config["moderation_operator_keys"]:
                if key_id_of(key) == attestation["operator_key_id"]:
                    operator_key = key
                    break
            for policy in config["moderation_policies"]:
                if (policy.get("version") == attestation["policy_version"]
                        and policy.get("digest") == attestation["policy_digest"]):
                    policy_ok = True
                    break
        if (operator_key is None or not policy_ok
                or not verify_moderation_attestation(operator_key, message_id, attestation)
                or attestation["policy_version"] != payload["moderation_policy_version"]):
            issues.append(_issue("moderation_attestation",
                                 "Moderation attestation invalid or not authorized in this epoch", mid))
    if set(entry.keys()) != {"message_id", "payload", "author_signature", "moderation"}:
        issues.append(_issue("entry_shape", "Unexpected entry fields", mid))
    return issues, content_bytes


def check_tombstone(entry):
    """A redaction tombstone keeps the message identifier and entry digest in place."""
    if set(entry.keys()) != {"type", "message_id", "entry_digest", "notice_id"}:
        return False
    notice_id = entry["notice_id"]
    return (
        is_sha256_hex(entry["message_id"])
        and is_sha256_hex(entry["entry_digest"])
        and (notice_id is None or (isinstance(notice_id, str) and RE_NONCE.fullmatch(notice_id) is not None))
    )


# =============================================================================
# 9. Merkle trees (RFC 9162 Section 2.1; PROTOCOL.md Section 5.5)
# =============================================================================

def merkle_leaf_hash(id_hex):
    return sha256(b"\x00" + from_hex(id_hex, 32))


def merkle_node_hash(left, right):
    return sha256(b"\x01" + left + right)


def _largest_power_of_two_below(n):
    k = 1
    while k * 2 < n:
        k *= 2
    return k


def _mth(leaves):
    n = len(leaves)
    if n == 0:
        return sha256(b"")
    if n == 1:
        return leaves[0]
    k = _largest_power_of_two_below(n)
    return merkle_node_hash(_mth(leaves[:k]), _mth(leaves[k:]))


def merkle_root(ids):
    """Merkle Tree Hash over a list of hex identifiers, as lowercase hex."""
    return _mth([merkle_leaf_hash(i) for i in ids]).hex()


def verify_inclusion(id_hex, proof, root_hex):
    """RFC 9162 Section 2.1.3.2 inclusion proof verification. Never raises."""
    if not is_sha256_hex(id_hex) or not is_sha256_hex(root_hex) or not is_object(proof):
        return False
    index = proof.get("leaf_index")
    size = proof.get("tree_size")
    path = proof.get("path")
    if not is_safe_int(index) or not is_safe_int(size) or index < 0 or index >= size:
        return False
    if not isinstance(path, list) or len(path) > MAX_PROOF_LENGTH or not all(is_sha256_hex(p) for p in path):
        return False
    fn = index
    sn = size - 1
    r = merkle_leaf_hash(id_hex)
    for p in path:
        sibling = bytes.fromhex(p)
        if sn == 0:
            return False
        if fn % 2 == 1 or fn == sn:
            r = merkle_node_hash(sibling, r)
            if fn % 2 == 0:
                while fn % 2 == 0 and fn != 0:
                    fn >>= 1
                    sn >>= 1
        else:
            r = merkle_node_hash(r, sibling)
        fn >>= 1
        sn >>= 1
    return sn == 0 and r == bytes.fromhex(root_hex)


# =============================================================================
# 9b. Blocks and block certificates (PROTOCOL.md Sections 5.2-5.4)
# =============================================================================

def validate_header_shape(header, network_id):
    """Section 11 step 1: header shape, network, algorithms, ranges."""
    if not is_object(header):
        return [_issue("header_type", "Header must be an object")]
    issues = []
    for k in header:
        if k not in HEADER_FIELDS:
            issues.append(_issue("header_unknown_field", "Unknown header field %s" % k))
    for k in HEADER_FIELDS:
        if k not in header:
            issues.append(_issue("header_missing_field", "Missing header field %s" % k))
    if (header.get("protocol") != PROTOCOL or not int_equals(header.get("version"), PROTOCOL_VERSION)
            or header.get("type") != "message_block"):
        issues.append(_issue("header_kind", "Not an HMP v1 message block"))
    if header.get("network_id") != network_id:
        issues.append(_issue("network_mismatch", "Block belongs to another network"))
    ints_ok = True
    for k in ("height", "epoch", "message_count", "first_message_sequence", "last_message_sequence"):
        if not is_safe_int(header.get(k)) or header.get(k) < 0:
            issues.append(_issue("header_integer", "Invalid %s" % k))
            ints_ok = False
    if ints_ok:
        h = header
        if h["height"] < 1 or h["epoch"] < 1 or h["message_count"] < 1 or h["first_message_sequence"] < 1:
            issues.append(_issue("header_range", "Height, epoch, count and sequence start at 1"))
        if h["message_count"] > MAX_MESSAGES_PER_BLOCK:
            issues.append(_issue("block_too_large", "Too many messages in block"))
        if h["last_message_sequence"] != h["first_message_sequence"] + h["message_count"] - 1:
            issues.append(_issue("sequence_range", "Sequence range does not match message count"))
    for k in ("previous_block_hash", "merkle_root", "body_hash", "publisher_key_id"):
        if not is_sha256_hex(header.get(k)):
            issues.append(_issue("header_hash", "Invalid %s" % k))
    if not is_rfc3339_utc(header.get("created_at")):
        issues.append(_issue("header_timestamp", "Invalid created_at"))
    if header.get("hash_algorithm") != "sha256" or header.get("signature_algorithm") != "ed25519":
        issues.append(_issue("header_algorithm", "Unsupported algorithm"))
    return issues


def verify_block_body(header, body, config):
    """
    Recompute every identifier, digest and root of a block body and compare
    them with its (already shape-checked) header.
    Returns a dict with issues, message_ids, tombstones (list) and content_bytes.
    """
    result = {"issues": [], "message_ids": [], "tombstones": [], "content_bytes": 0}
    issues = result["issues"]
    if (not is_object(body) or body.get("protocol") != PROTOCOL
            or not int_equals(body.get("version"), PROTOCOL_VERSION)
            or body.get("type") != "message_block_body" or not isinstance(body.get("entries"), list)):
        issues.append(_issue("body_kind", "Not an HMP v1 block body"))
        return result
    if set(body.keys()) != {"protocol", "version", "type", "entries"}:
        issues.append(_issue("body_kind", "Unexpected block body fields"))
    entries = body["entries"]
    if len(entries) != header["message_count"]:
        issues.append(_issue("count_mismatch", "Entry count differs from header"))
    digests = []
    message_ids = result["message_ids"]
    seen = set()
    for entry in entries:
        if not is_object(entry):
            issues.append(_issue("entry_shape", "Entry must be an object"))
            continue
        payload = entry.get("payload")
        if (not is_tombstone(entry) and is_object(payload) and isinstance(payload.get("created_at"), str)
                and payload["created_at"] > header["created_at"]):
            # Fixed-width RFC 3339 UTC timestamps compare correctly as strings.
            issues.append(_issue("message_after_block", "Message created_at is later than the block created_at",
                                 entry.get("message_id") if isinstance(entry.get("message_id"), str) else None))
        if is_tombstone(entry):
            if not check_tombstone(entry):
                issues.append(_issue("tombstone_shape", "Malformed tombstone"))
                continue
            digests.append(entry["entry_digest"])
            message_ids.append(entry["message_id"])
            result["tombstones"].append(entry)
        else:
            entry_issues, nbytes = verify_entry(entry, header["network_id"], config)
            issues.extend(entry_issues)
            result["content_bytes"] += nbytes
            digests.append(compute_entry_digest(entry))
            message_ids.append(entry.get("message_id"))
        last = message_ids[-1]
        key = last if isinstance(last, str) else repr(last)
        if key in seen:
            issues.append(_issue("duplicate_message", "Duplicate message in block",
                                 last if isinstance(last, str) else None))
        seen.add(key)
    if result["content_bytes"] > MAX_BLOCK_MESSAGE_BYTES:
        issues.append(_issue("block_too_large", "Block exceeds byte limit"))
    if compute_body_hash(digests) != header["body_hash"]:
        issues.append(_issue("body_hash_mismatch", "Body hash does not match header"))
    if all(is_sha256_hex(i) for i in message_ids) and merkle_root(message_ids) != header["merkle_root"]:
        issues.append(_issue("merkle_root_mismatch", "Merkle root does not match header"))
    return result


def verify_publisher_signature(public_key, block_hash, signature):
    return (
        is_object(signature)
        and signature.get("key_id") == key_id_of(public_key)
        and verify_domain(public_key, signature.get("signature"), SEP["PUBLISHER_SIG"], bytes.fromhex(block_hash))
    )


def verify_block_certificate(header, certificate, config):
    """Section 11 step 5: publisher signature and witness quorum under the epoch."""
    block_hash = compute_block_hash(header)
    if (not is_object(certificate) or certificate.get("type") != "block_certificate"
            or certificate.get("protocol") != PROTOCOL
            or not int_equals(certificate.get("version"), PROTOCOL_VERSION)):
        return [_issue("certificate_kind", "Not an HMP v1 block certificate")]
    issues = []
    if (certificate.get("block_hash") != block_hash
            or not int_equals(certificate.get("height"), header["height"])
            or not int_equals(certificate.get("epoch"), header["epoch"])
            or certificate.get("network_id") != header["network_id"]):
        issues.append(_issue("certificate_mismatch", "Certificate does not reference this block"))
    if header["epoch"] != config["epoch"]:
        issues.append(_issue("epoch_mismatch", "Block epoch does not match governance epoch"))
    if header["publisher_key_id"] != key_id_of(config["publisher_key"]):
        issues.append(_issue("publisher_unauthorized", "Publisher is not authorized in this epoch"))
    if not verify_publisher_signature(config["publisher_key"], block_hash, certificate.get("publisher_signature")):
        issues.append(_issue("publisher_signature", "Invalid publisher signature"))
    valid = count_valid_signatures(certificate.get("witness_signatures"), config["witness_keys"],
                                   SEP["WITNESS_SIG"], bytes.fromhex(block_hash))
    if valid < config["witness_quorum"]:
        issues.append(_issue("witness_quorum", "Only %d valid witness signatures; quorum is %d"
                             % (valid, config["witness_quorum"])))
    return issues


# =============================================================================
# 10. Genesis and governance (PROTOCOL.md Section 7)
# =============================================================================

def compute_genesis_hash(manifest):
    """genesis_hash = object_hash("HMP:GENESIS:1", manifest) -- the trust root."""
    return object_hash(SEP["GENESIS"], manifest)


def compute_transition_hash(transition):
    return object_hash(SEP["GOVERNANCE"], transition)


def validate_epoch_config(config):
    """Return a list of error strings (empty when the configuration is valid)."""
    if not is_object(config):
        return ["epoch configuration must be an object"]
    errors = []
    for k in config:
        if k not in EPOCH_CONFIG_FIELDS:
            errors.append("%s: unknown field" % k)
    for k in EPOCH_CONFIG_FIELDS:
        if k not in config:
            errors.append("%s: missing" % k)

    def key_list(name, minimum):
        value = config.get(name)
        if not isinstance(value, list) or len(value) < minimum or not all(is_public_key(k) for k in value):
            errors.append("%s: invalid key list" % name)
        elif len(set(value)) != len(value):
            errors.append("%s: duplicate keys" % name)

    if not is_safe_int(config.get("epoch")) or config.get("epoch") < 1:
        errors.append("epoch: must be a positive integer")
    if not is_public_key(config.get("publisher_key")):
        errors.append("publisher_key: invalid")
    key_list("witness_keys", 1)
    witnesses = config.get("witness_keys") if isinstance(config.get("witness_keys"), list) else []
    quorum = config.get("witness_quorum")
    if not is_safe_int(quorum) or quorum < 1 or quorum > len(witnesses):
        errors.append("witness_quorum: out of range")
    elif len(witnesses) > 1 and quorum * 2 <= len(witnesses):
        errors.append("witness_quorum: must be a strict majority of witnesses")
    if config.get("publisher_key") in witnesses:
        errors.append("publisher_key: must not be a witness key")
    key_list("moderation_operator_keys", 1)
    policies = config.get("moderation_policies")
    if (not isinstance(policies, list) or len(policies) < 1
            or not all(is_object(p) and isinstance(p.get("version"), str) and is_sha256_hex(p.get("digest"))
                       for p in policies)):
        errors.append("moderation_policies: invalid")
    key_list("suppression_signer_keys", 1)
    signers = config.get("suppression_signer_keys") if isinstance(config.get("suppression_signer_keys"), list) else []
    threshold = config.get("suppression_threshold")
    if not is_safe_int(threshold) or threshold < 1 or threshold > len(signers):
        errors.append("suppression_threshold: out of range")
    key_list("curator_keys", 0)
    key_list("context_editor_keys", 0)
    key_list("partner_approver_keys", 0)
    return errors


def validate_genesis_manifest(m):
    if not is_object(m):
        return ["manifest must be an object"]
    errors = []
    if m.get("protocol") != PROTOCOL or not int_equals(m.get("version"), PROTOCOL_VERSION) or m.get("type") != "genesis_manifest":
        errors.append("header: invalid")
    if not isinstance(m.get("network_id"), str) or RE_NETWORK_ID.fullmatch(m["network_id"]) is None:
        errors.append("network_id: invalid")
    if not is_rfc3339_utc(m.get("created_at")):
        errors.append("created_at: invalid")
    if not is_sha256_hex(m.get("protocol_specification_digest")):
        errors.append("protocol_specification_digest: invalid")
    if not is_sha256_hex(m.get("source_release_digest")):
        errors.append("source_release_digest: invalid")
    if not isinstance(m.get("mission"), str) or len(m["mission"]) == 0:
        errors.append("mission: missing")
    limits = m.get("limits")
    if (not is_object(limits) or not is_safe_int(limits.get("max_messages_per_block"))
            or not is_safe_int(limits.get("max_block_message_bytes"))):
        errors.append("limits: invalid")
    initial = m.get("initial_epoch")
    if not is_object(initial) or not int_equals(initial.get("epoch"), 1):
        errors.append("initial_epoch: must be epoch 1")
    else:
        errors.extend("initial_epoch." + e for e in validate_epoch_config(initial))
    return errors


class EpochRecord:
    """One governance epoch: its configuration and the heights it covers."""

    def __init__(self, config, start_height, start_previous_hash, transition_hash):
        self.config = config
        self.start_height = start_height              # first height allowed in this epoch
        self.start_previous_hash = start_previous_hash  # what that first block must reference
        self.end_height = None                        # last height once sealed; None while active
        self.transition_hash = transition_hash

    def covers(self, height):
        return height >= self.start_height and (self.end_height is None or height <= self.end_height)

    def to_json(self):
        return {
            "epoch": self.config["epoch"],
            "start_height": self.start_height,
            "end_height": self.end_height,
            "publisher_key_id": key_id_of(self.config["publisher_key"]),
            "transition_hash": self.transition_hash,
        }


class GovernanceState:
    def __init__(self, genesis_hash, network_id, epochs):
        self.genesis_hash = genesis_hash
        self.network_id = network_id
        self.epochs = epochs

    def find_epoch(self, height):
        if not is_int(height):
            return None
        for epoch in self.epochs:
            if epoch.covers(height):
                return epoch
        return None


def replay_governance(genesis, certificates):
    """
    Replay the governance chain from genesis (PROTOCOL.md Section 7.3) and
    return the epoch history. Raises GovernanceError on any invalid transition.
    """
    errors = validate_genesis_manifest(genesis)
    if errors:
        raise GovernanceError("Invalid genesis manifest: " + "; ".join(errors))
    if not isinstance(certificates, list):
        raise GovernanceError("Governance transitions must be a list")
    genesis_hash = compute_genesis_hash(genesis)
    epochs = [EpochRecord(genesis["initial_epoch"], 1, genesis_hash, None)]
    previous_transition_hash = genesis_hash
    for number, cert in enumerate(certificates, start=1):
        where = "Transition %d: " % number
        if not is_object(cert) or not is_object(cert.get("transition")):
            raise GovernanceError(where + "certificate must contain a transition object")
        t = cert["transition"]
        current = epochs[-1]
        prev = current.config
        if t.get("protocol") != PROTOCOL or not int_equals(t.get("version"), PROTOCOL_VERSION) or t.get("type") != "governance_transition":
            raise GovernanceError(where + "invalid transition header")
        if t.get("network_id") != genesis["network_id"]:
            raise GovernanceError(where + "transition for another network")
        new_config = t.get("new_config")
        if (not int_equals(t.get("from_epoch"), prev["epoch"]) or not int_equals(t.get("to_epoch"), prev["epoch"] + 1)
                or not is_object(new_config) or not int_equals(new_config.get("epoch"), prev["epoch"] + 1)):
            raise GovernanceError(where + "transition epochs are not consecutive")
        if t.get("previous_transition_hash") != previous_transition_hash:
            raise GovernanceError(where + "transition does not extend the governance chain")
        last_height = t.get("last_finalized_height")
        if (not is_sha256_hex(t.get("last_finalized_block_hash")) or not is_safe_int(last_height)
                or last_height < current.start_height - 1):
            raise GovernanceError(where + "invalid last finalized block reference")
        if not is_rfc3339_utc(t.get("created_at")) or not isinstance(t.get("reason"), str) or len(t["reason"]) == 0:
            raise GovernanceError(where + "invalid transition metadata")
        config_errors = validate_epoch_config(new_config)
        if config_errors:
            raise GovernanceError(where + "invalid new epoch configuration: " + "; ".join(config_errors))
        thash = compute_transition_hash(t)
        hash_bytes = bytes.fromhex(thash)
        # Rule 1: quorum of the OLD epoch's witnesses approves the transition.
        approvals = count_valid_signatures(cert.get("witness_signatures"), prev["witness_keys"],
                                           SEP["GOVERNANCE_SIG"], hash_bytes)
        if approvals < prev["witness_quorum"]:
            raise GovernanceError(where + "has %d valid witness signatures, needs %d"
                                  % (approvals, prev["witness_quorum"]))
        # Rule 2: every newly authorized witness, and a changed publisher, accepts.
        newcomers = [k for k in new_config["witness_keys"] if k not in prev["witness_keys"]]
        if new_config["publisher_key"] != prev["publisher_key"] and new_config["publisher_key"] not in newcomers:
            newcomers.append(new_config["publisher_key"])
        for key in newcomers:
            if count_valid_signatures(cert.get("acceptance_signatures"), [key], SEP["ACCEPTANCE"], hash_bytes) != 1:
                raise GovernanceError(where + "missing acceptance signature from new key %s" % key_id_of(key))
        # Epoch e ends at last_finalized_height; epoch e + 1 starts right after.
        current.end_height = last_height
        epochs.append(EpochRecord(new_config, last_height + 1, t["last_finalized_block_hash"], thash))
        previous_transition_hash = thash
    return GovernanceState(genesis_hash, genesis["network_id"], epochs)


# =============================================================================
# 11. Archive (chain) verification (PROTOCOL.md Section 11)
# =============================================================================

class ChainVerifier:
    """
    Streaming archive verifier: blocks are fed one at a time in height order,
    so an archive of any size can be checked without holding it in memory.
    The verifier keeps going after a problem so that every issue is reported.
    """

    def __init__(self, genesis, transitions):
        self.governance = replay_governance(genesis, transitions)
        self.expected_height = 1
        self.previous_hash = self.governance.genesis_hash
        self.last_sequence = 0
        self.last_created_at = ""
        self.report = {
            "ok": True,
            "genesis_hash": self.governance.genesis_hash,
            "network_id": self.governance.network_id,
            "epochs": [e.to_json() for e in self.governance.epochs],
            "blocks": 0,
            "messages": 0,
            "tombstones": 0,
            "head_height": 0,
            "head_hash": self.governance.genesis_hash,
            "content_unavailable": [],
            "issues": [],
        }

    def record_unreadable(self, height, message):
        """A block file that could not even be parsed as protocol JSON."""
        self.report["ok"] = False
        self.report["issues"].append({"height": height, "code": "block_unreadable", "message": message})

    def verify_next(self, block):
        if not is_object(block):
            block = {}
        header = block.get("header")
        body = block.get("body")
        certificate = block.get("certificate")
        issues = list(validate_header_shape(header, self.governance.network_id))
        shape_ok = not issues
        block_hash = compute_block_hash(header) if shape_ok else ""
        h = header if is_object(header) else {}
        height = h.get("height")

        # Steps 2 and 3: height, chain link and sequence continuity.
        if not int_equals(height, self.expected_height):
            issues.append(_issue("height_gap", "Expected height %d, found %r" % (self.expected_height, height)))
        if h.get("previous_block_hash") != self.previous_hash:
            issues.append(_issue("chain_break", "previous_block_hash does not match the preceding block"))
        if not int_equals(h.get("first_message_sequence"), self.last_sequence + 1):
            issues.append(_issue("sequence_gap", "Message sequence is not continuous"))
        if isinstance(h.get("created_at"), str) and h["created_at"] < self.last_created_at:
            issues.append(_issue("timestamp_regression", "Block created_at is earlier than the preceding block"))

        # Step 4: the epoch covering this height.
        epoch = self.governance.find_epoch(height)
        message_ids = []
        tombstones = []
        if epoch is None:
            issues.append(_issue("no_epoch", "No governance epoch covers this height"))
        elif shape_ok:
            if height == epoch.start_height and header["previous_block_hash"] != epoch.start_previous_hash:
                issues.append(_issue("epoch_boundary", "First block of the epoch does not extend the sealed history"))
            # Step 5: certificate. Steps 6 and 7: body.
            issues.extend(verify_block_certificate(header, certificate, epoch.config))
            body_result = verify_block_body(header, body, epoch.config)
            issues.extend(body_result["issues"])
            message_ids = body_result["message_ids"]
            tombstones = body_result["tombstones"]

        report_height = height if is_int(height) else -1
        for item in issues:
            entry = {"height": report_height}
            entry.update(item)
            self.report["issues"].append(entry)
        if issues:
            self.report["ok"] = False
        for t in tombstones:
            # A tombstone is NOT a failure: the content is unavailable at this source.
            self.report["content_unavailable"].append(
                {"height": report_height, "message_id": t["message_id"], "notice_id": t["notice_id"]})
        self.report["blocks"] += 1
        self.report["messages"] += len(message_ids)
        self.report["tombstones"] += len(tombstones)
        self.report["head_height"] = height if is_int(height) else self.report["head_height"]
        if block_hash:
            self.previous_hash = block_hash
        self.report["head_hash"] = self.previous_hash
        self.expected_height = (height + 1) if is_int(height) else self.expected_height + 1
        if is_int(h.get("last_message_sequence")):
            self.last_sequence = h["last_message_sequence"]
        if isinstance(h.get("created_at"), str) and h["created_at"] > self.last_created_at:
            self.last_created_at = h["created_at"]
        return {"height": height, "block_hash": block_hash, "ok": not issues, "issues": issues}

    def finish(self):
        return self.report


# =============================================================================
# 12. Message certificates, anchors and suppression notices
#     (PROTOCOL.md Sections 8, 9, 10)
# =============================================================================

def verify_anchor_commitment(commitment):
    return (
        is_object(commitment)
        and commitment.get("type") == "anchor_commitment"
        and commitment.get("protocol") == PROTOCOL
        and int_equals(commitment.get("version"), PROTOCOL_VERSION)
        and isinstance(commitment.get("block_hashes"), list)
        and len(commitment["block_hashes"]) > 0
        and all(is_sha256_hex(b) for b in commitment["block_hashes"])
        and merkle_root(commitment["block_hashes"]) == commitment.get("merkle_root")
    )


def anchor_digest(commitment):
    """The 32-byte value submitted to OpenTimestamps, as hex."""
    return object_hash(SEP["ANCHOR"], commitment)


def verify_message_certificate(cert, trusted_genesis_hash=None):
    """
    Verify a message certificate offline (PROTOCOL.md Section 10).
    Returns a dict with ok, message_id, block_hash, genesis_hash, trusted_genesis
    and a list of named checks. The OpenTimestamps proof itself (if any) must be
    checked separately with OpenTimestamps software.
    """
    checks = []

    def add(name, ok, detail):
        checks.append({"name": name, "ok": bool(ok), "detail": detail})

    if not is_object(cert):
        add("certificate_kind", False, "Certificate must be an object")
        return {"ok": False, "message_id": "", "block_hash": "", "genesis_hash": "",
                "trusted_genesis": None, "checks": checks}
    genesis = cert.get("genesis")
    genesis_network = genesis.get("network_id") if is_object(genesis) else None
    kind_ok = (cert.get("protocol") == PROTOCOL and int_equals(cert.get("version"), PROTOCOL_VERSION)
               and cert.get("type") == "message_certificate" and cert.get("network_id") == genesis_network)
    add("certificate_kind", kind_ok,
        "HMP v1 message certificate for network %s" % genesis_network if kind_ok
        else "Not an HMP v1 message certificate, or network differs from genesis")

    genesis_hash = ""
    state = None
    try:
        genesis_hash = compute_genesis_hash(genesis)
        state = replay_governance(genesis, cert.get("governance_transitions", []))
        add("governance", True, "Governance chain valid: %d epoch(s)" % len(state.epochs))
    except HmpError as exc:
        add("governance", False, exc.message)
    trusted = None
    if trusted_genesis_hash is not None:
        trusted = trusted_genesis_hash == genesis_hash
        add("trusted_genesis", trusted, "Genesis matches the trusted reference" if trusted
            else "Genesis does not match the trusted reference")

    header = cert.get("block_header")
    header_issues = validate_header_shape(header, genesis_network)
    add("block_header", not header_issues,
        "; ".join(i["message"] for i in header_issues) or "Header well-formed")
    block_hash = compute_block_hash(header) if not header_issues else ""

    entry = cert.get("entry")
    message_id = entry.get("message_id") if is_object(entry) else ""
    epoch = state.find_epoch(header.get("height")) if (state is not None and is_object(header)) else None
    if epoch is None or header_issues:
        add("message", False, "No epoch covers the block height, or the header is malformed")
        add("block_certificate", False, "Cannot check the block certificate without a valid epoch and header")
    else:
        if not is_object(entry) or is_tombstone(entry):
            add("message", False, "Entry must be a full block entry")
        else:
            entry_issues, _ = verify_entry(entry, header["network_id"], epoch.config)
            add("message", not entry_issues,
                "; ".join(i["message"] for i in entry_issues) or "Payload, identifier and attestations valid")
        cert_issues = verify_block_certificate(header, cert.get("block_certificate"), epoch.config)
        add("block_certificate", not cert_issues,
            "; ".join(i["message"] for i in cert_issues) or "Publisher signature and witness quorum valid")

    proof = cert.get("inclusion_proof")
    inclusion_ok = (
        block_hash != ""
        and is_object(proof)
        and int_equals(proof.get("tree_size"), header["message_count"])
        and verify_inclusion(message_id, proof, header["merkle_root"])
    )
    add("inclusion", inclusion_ok, "Merkle inclusion of the message in the block")

    anchor = cert.get("anchor")
    if anchor is not None:
        commitment = anchor.get("commitment") if is_object(anchor) else None
        anchored = (
            is_object(anchor)
            and block_hash != ""
            and verify_anchor_commitment(commitment)
            and commitment.get("network_id") == genesis_network
            and verify_inclusion(block_hash, anchor.get("inclusion_proof"), commitment["merkle_root"])
        )
        date = commitment.get("date") if is_object(commitment) else None
        status = anchor.get("status") if is_object(anchor) else None
        detail = "Block included in anchor commitment of %s; OpenTimestamps status: %s" % (date, status)
        if anchored:
            detail += "; anchor digest %s" % anchor_digest(commitment)
            if anchor.get("ots_proof"):
                detail += " (verify the .ots proof with OpenTimestamps software)"
        add("anchor_commitment", anchored, detail)

    ok = all(c["ok"] for c in checks)
    return {"ok": ok, "message_id": message_id, "block_hash": block_hash, "genesis_hash": genesis_hash,
            "trusted_genesis": trusted, "checks": checks}


SUPPRESSION_FIELDS = (
    "protocol", "version", "type", "network_id", "notice_id", "message_id", "block_hash",
    "scope", "reason_code", "legal_basis_reference", "issued_at", "epoch",
)


def validate_suppression_notice(n):
    """Field rules for a suppression notice record (taken from the reference implementation)."""
    if not is_object(n):
        return ["record"]
    errors = []
    if set(n.keys()) != set(SUPPRESSION_FIELDS):
        errors.append("fields")
    if n.get("protocol") != PROTOCOL or not int_equals(n.get("version"), PROTOCOL_VERSION) or n.get("type") != "suppression_notice":
        errors.append("kind")
    if not isinstance(n.get("network_id"), str) or RE_NETWORK_ID.fullmatch(n["network_id"]) is None:
        errors.append("network_id")
    if not isinstance(n.get("notice_id"), str) or RE_NONCE.fullmatch(n["notice_id"]) is None:
        errors.append("notice_id")
    if not is_sha256_hex(n.get("message_id")) or not is_sha256_hex(n.get("block_hash")):
        errors.append("references")
    if n.get("scope") not in ("interface", "distribution"):
        errors.append("scope")
    if not isinstance(n.get("reason_code"), str) or RE_REASON_CODE.fullmatch(n["reason_code"]) is None:
        errors.append("reason_code")
    legal = n.get("legal_basis_reference")
    if legal is not None and (not isinstance(legal, str) or utf16_length(legal) > 200):
        errors.append("legal_basis_reference")
    if not is_rfc3339_utc(n.get("issued_at")):
        errors.append("issued_at")
    if not is_safe_int(n.get("epoch")) or n.get("epoch") < 1:
        errors.append("epoch")
    return errors


def verify_suppression_notice(signed, signer_keys, threshold):
    """
    A suppression notice is valid when its record is well-formed and it carries
    valid signatures from at least `threshold` distinct authorized signer keys.
    A notice never changes history; it only asks holders not to distribute.
    """
    if not is_object(signed) or set(signed.keys()) != {"record", "signatures"}:
        return False
    if validate_suppression_notice(signed["record"]):
        return False
    count = count_valid_signatures(signed["signatures"], signer_keys, SEP["SUPPRESSION"],
                                   canonical_bytes(signed["record"]))
    return count >= threshold


RETRACTION_FIELDS = ("protocol", "version", "type", "network_id", "notice_id", "reason_code", "issued_at", "epoch")
COMPROMISE_FIELDS = ("protocol", "version", "type", "network_id", "key_id", "role", "compromised_since", "issued_at", "epoch")
COMPROMISE_ROLES = ("publisher", "witness", "moderation_operator", "suppression_signer", "curator",
                    "context_editor", "partner_approver", "partner", "author", "guardian")


def verify_suppression_retraction(signed, signer_keys, threshold):
    """A retraction withdraws an earlier suppression notice (same signer set and threshold)."""
    if not is_object(signed) or set(signed.keys()) != {"record", "signatures"}:
        return False
    r = signed["record"]
    if not is_object(r) or set(r.keys()) != set(RETRACTION_FIELDS):
        return False
    if r.get("protocol") != PROTOCOL or not int_equals(r.get("version"), PROTOCOL_VERSION) or r.get("type") != "suppression_retraction":
        return False
    if (not isinstance(r.get("network_id"), str) or RE_NETWORK_ID.fullmatch(r["network_id"]) is None
            or not isinstance(r.get("notice_id"), str) or RE_NONCE.fullmatch(r["notice_id"]) is None
            or not isinstance(r.get("reason_code"), str) or RE_REASON_CODE.fullmatch(r["reason_code"]) is None
            or not is_rfc3339_utc(r.get("issued_at")) or not is_safe_int(r.get("epoch")) or r["epoch"] < 1):
        return False
    return count_valid_signatures(signed["signatures"], signer_keys, SEP["SUPPRESSION_RETRACTION"], canonical_bytes(r)) >= threshold


def verify_key_compromise_notice(signed, witness_keys, quorum):
    """A key compromise notice is valid with the Witness quorum. It changes no history."""
    if not is_object(signed) or set(signed.keys()) != {"record", "signatures"}:
        return False
    r = signed["record"]
    if not is_object(r) or set(r.keys()) != set(COMPROMISE_FIELDS):
        return False
    if r.get("protocol") != PROTOCOL or not int_equals(r.get("version"), PROTOCOL_VERSION) or r.get("type") != "key_compromise_notice":
        return False
    if (not isinstance(r.get("network_id"), str) or RE_NETWORK_ID.fullmatch(r["network_id"]) is None
            or not is_sha256_hex(r.get("key_id")) or r.get("role") not in COMPROMISE_ROLES
            or not is_rfc3339_utc(r.get("compromised_since")) or not is_rfc3339_utc(r.get("issued_at"))
            or r["compromised_since"] > r["issued_at"] or not is_safe_int(r.get("epoch")) or r["epoch"] < 1):
        return False
    return count_valid_signatures(signed["signatures"], witness_keys, SEP["KEY_COMPROMISE"], canonical_bytes(r)) >= quorum


# =============================================================================
# 12b. Participant enrollment records (PROTOCOL.md Section 8.1)
# =============================================================================

ORGANIZATION_TYPES = ("university", "library_or_archive", "nonprofit", "technical_organization", "company",
                      "public_institution", "individual", "other")
GUARDIAN_KINDS = ("full", "mirror", "offline")
ENROLLMENT_STATUSES = ("active", "withdrawn")
ENROLLMENT_MAX_URL_LENGTH = 300
ENROLLMENT_MAX_FINGERPRINT_URLS = 5
RE_ENDPOINT_URL = re.compile(
    r"(?:https://[A-Za-z0-9](?:[A-Za-z0-9.-]{0,251}[A-Za-z0-9])?|http://(?:localhost|127\.0\.0\.1))"
    r"(?::[0-9]{1,5})?(?:/[A-Za-z0-9._~!$&'()*+,;=:@%-]*)*", re.ASCII)
RE_JURISDICTION = re.compile(r"[A-Z]{2}", re.ASCII)
CANDIDACY_FIELDS = ("protocol", "version", "type", "network_id", "public_key", "endpoint", "operator",
                    "fingerprint_urls", "contact", "conflicts", "status", "created_at")
OPERATOR_FIELDS = ("name", "organization_type", "jurisdiction", "infrastructure_provider")
ANNOUNCEMENT_FIELDS = ("protocol", "version", "type", "network_id", "public_key", "kind", "endpoint", "label",
                       "region", "status", "created_at")
RECEIPT_FIELDS = ("protocol", "version", "type", "network_id", "public_key", "head_height", "head_hash",
                  "complete", "checked_at")


def is_endpoint_url(value):
    return (isinstance(value, str) and len(value) <= ENROLLMENT_MAX_URL_LENGTH
            and RE_ENDPOINT_URL.fullmatch(value) is not None)


def _optional_line(issues, path, value, maximum):
    if value is not None:
        _check_text(issues, path, value, 1, maximum, multiline=False)


def validate_enrollment_record(r):
    """Shape rules for witness_candidacy, guardian_announcement and availability_receipt records."""
    issues = _Issues()
    if not is_object(r):
        issues.add("record", "type", "Expected object")
        return issues.items
    kind = r.get("type")
    fields = {"witness_candidacy": CANDIDACY_FIELDS, "guardian_announcement": ANNOUNCEMENT_FIELDS,
              "availability_receipt": RECEIPT_FIELDS}.get(kind) if isinstance(kind, str) else None
    if fields is None:
        issues.add("record.type", "invalid", "Unknown enrollment record type")
        return issues.items
    issues.exact_keys("record", r, fields)
    if r.get("protocol") != PROTOCOL:
        issues.add("record.protocol", "invalid", "Expected HMP")
    if not int_equals(r.get("version"), PROTOCOL_VERSION):
        issues.add("record.version", "invalid", "Expected version 1")
    if not isinstance(r.get("network_id"), str) or RE_NETWORK_ID.fullmatch(r["network_id"]) is None:
        issues.add("record.network_id", "invalid", "Invalid network identifier")
    if not is_public_key(r.get("public_key")):
        issues.add("record.public_key", "invalid", "Invalid Ed25519 public key")
    if kind == "witness_candidacy":
        if not is_endpoint_url(r.get("endpoint")):
            issues.add("record.endpoint", "invalid", "Endpoint must be an https URL")
        o = r.get("operator")
        if not is_object(o):
            issues.add("record.operator", "type", "Expected object")
        else:
            issues.exact_keys("record.operator", o, OPERATOR_FIELDS)
            _optional_line(issues, "record.operator.name", o.get("name"), 100)
            if o.get("organization_type") not in ORGANIZATION_TYPES:
                issues.add("record.operator.organization_type", "invalid", "Unknown organization type")
            if not isinstance(o.get("jurisdiction"), str) or RE_JURISDICTION.fullmatch(o["jurisdiction"]) is None:
                issues.add("record.operator.jurisdiction", "invalid", "Expected an ISO 3166-1 alpha-2 code")
            _check_text(issues, "record.operator.infrastructure_provider", o.get("infrastructure_provider"), 1, 100,
                        multiline=False)
        urls = r.get("fingerprint_urls")
        if not isinstance(urls, list) or len(urls) > ENROLLMENT_MAX_FINGERPRINT_URLS:
            issues.add("record.fingerprint_urls", "invalid", "Expected at most 5 URLs")
        else:
            for i, u in enumerate(urls):
                if not is_endpoint_url(u):
                    issues.add("record.fingerprint_urls[%d]" % i, "invalid", "Expected an https URL")
            if all(isinstance(u, str) for u in urls) and len(set(urls)) != len(urls):
                issues.add("record.fingerprint_urls", "duplicate", "Duplicate URL")
        _optional_line(issues, "record.contact", r.get("contact"), 200)
        _check_text(issues, "record.conflicts", r.get("conflicts"), 1, 1000, multiline=False)
    elif kind == "guardian_announcement":
        if r.get("kind") not in GUARDIAN_KINDS:
            issues.add("record.kind", "invalid", "Expected full, mirror or offline")
        endpoint = r.get("endpoint")
        if endpoint is not None and not is_endpoint_url(endpoint):
            issues.add("record.endpoint", "invalid", "Endpoint must be null or an https URL")
        if r.get("kind") == "offline" and endpoint is not None:
            issues.add("record.endpoint", "invalid", "An offline Guardian has no endpoint")
        _optional_line(issues, "record.label", r.get("label"), 64)
        _optional_line(issues, "record.region", r.get("region"), 100)
    else:
        if not is_safe_int(r.get("head_height")) or r["head_height"] < 0:
            issues.add("record.head_height", "invalid", "Expected a non-negative safe integer")
        if not is_sha256_hex(r.get("head_hash")):
            issues.add("record.head_hash", "invalid", "Expected lowercase SHA-256 hex")
        if not isinstance(r.get("complete"), bool):
            issues.add("record.complete", "type", "Expected boolean")
        if not is_rfc3339_utc(r.get("checked_at")):
            issues.add("record.checked_at", "invalid", "Expected an RFC 3339 UTC timestamp")
    if kind != "availability_receipt":
        if r.get("status") not in ENROLLMENT_STATUSES:
            issues.add("record.status", "invalid", "Expected active or withdrawn")
        if not is_rfc3339_utc(r.get("created_at")):
            issues.add("record.created_at", "invalid", "Expected an RFC 3339 UTC timestamp")
    return issues.items


def verify_enrollment(signed, network_id=None):
    """
    Returns (ok, key_id_or_issues). A valid enrollment record carries exactly one signature by its own public_key:
    HMP:AVAILABILITY:1 for availability receipts, HMP:ENROLLMENT:1 otherwise. It proves possession of the key only.
    """
    if not is_object(signed) or set(signed.keys()) != {"record", "signatures"}:
        return False, [{"path": "", "code": "invalid", "message": "Expected { record, signatures }"}]
    issues = validate_enrollment_record(signed["record"])
    if issues:
        return False, issues
    r = signed["record"]
    if network_id is not None and r["network_id"] != network_id:
        return False, [{"path": "record.network_id", "code": "wrong_network", "message": "Record is for another network"}]
    sigs = signed["signatures"]
    if (not isinstance(sigs, list) or len(sigs) != 1 or not is_object(sigs[0])
            or set(sigs[0].keys()) != {"key_id", "signature"}):
        return False, [{"path": "signatures", "code": "invalid", "message": "Expected exactly one signature"}]
    key_id = key_id_of(r["public_key"])
    separator = SEP["AVAILABILITY"] if r["type"] == "availability_receipt" else SEP["ENROLLMENT"]
    if (sigs[0]["key_id"] != key_id or not isinstance(sigs[0]["signature"], str)
            or not verify_domain(r["public_key"], sigs[0]["signature"], separator, canonical_bytes(r))):
        return False, [{"path": "signatures[0]", "code": "bad_signature", "message": "Signature does not verify"}]
    return True, key_id


# =============================================================================
# 13. Lineage tags and BIP-39 family keys (PROTOCOL.md Section 6)
# =============================================================================

WORDLIST_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "bip39-english.txt")
# SHA-256 of the 2048 words joined by "\n" with a final "\n" (the canonical
# english.txt of the BIP-39 repository). Protects against a damaged copy.
WORDLIST_SHA256 = "2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda"
_wordlist = None


def load_wordlist(path=WORDLIST_PATH):
    global _wordlist
    if _wordlist is not None and path == WORDLIST_PATH:
        return _wordlist
    with open(path, "r", encoding="utf-8") as handle:
        words = [line.strip() for line in handle if line.strip() and not line.startswith("#")]
    digest = hashlib.sha256(("\n".join(words) + "\n").encode("utf-8")).hexdigest()
    if len(words) != 2048 or digest != WORDLIST_SHA256:
        raise HmpError("wordlist", "BIP-39 word list at %s is damaged (expected 2048 words, SHA-256 %s)"
                       % (path, WORDLIST_SHA256))
    if path == WORDLIST_PATH:
        _wordlist = words
    return words


def mnemonic_to_entropy(mnemonic):
    """
    Decode a 12-word BIP-39 English mnemonic into its 16 bytes of entropy.
    Each word is an 11-bit index: 12 x 11 = 132 bits = 128 bits of entropy
    followed by a 4-bit checksum (the first 4 bits of SHA-256(entropy)).
    """
    words = mnemonic.strip().lower().split()
    if len(words) != 12:
        raise HmpError("invalid_family_key", "A family key has exactly 12 words")
    wordlist = load_wordlist()
    index = {w: i for i, w in enumerate(wordlist)}
    bits = 0
    for w in words:
        if w not in index:
            raise HmpError("invalid_family_key", "Unknown word: %s" % w)
        bits = (bits << 11) | index[w]
    entropy = (bits >> 4).to_bytes(16, "big")
    checksum = bits & 0xF
    if checksum != sha256(entropy)[0] >> 4:
        raise HmpError("invalid_family_key", "Checksum mismatch: a word is wrong or out of order")
    return entropy


def entropy_to_mnemonic(entropy):
    if len(entropy) != FAMILY_SECRET_BYTES:
        raise HmpError("invalid_length", "Family secret must be 16 bytes")
    wordlist = load_wordlist()
    bits = (int.from_bytes(entropy, "big") << 4) | (sha256(entropy)[0] >> 4)
    return " ".join(wordlist[(bits >> (11 * (11 - i))) & 0x7FF] for i in range(12))


def parse_family_hex(text):
    """32 hex characters; spaces, dashes and letter case are ignored."""
    compact = re.sub(r"[\s-]", "", text.strip().lower())
    if re.fullmatch(r"[0-9a-f]{32}", compact, re.ASCII) is None:
        raise HmpError("invalid_family_key", "Expected 32 hexadecimal characters")
    return bytes.fromhex(compact)


def lineage_salt(network_id):
    return domain_input(SEP["LINEAGE"], network_id.encode("utf-8"))


def derive_lineage_tag(secret, network_id, iterations=LINEAGE_ITERATIONS):
    """lineage_tag = HEX(PBKDF2-HMAC-SHA256(secret, "HMP:LINEAGE:1" || 0x00 || network_id, iterations, 32))"""
    if len(secret) != FAMILY_SECRET_BYTES:
        raise HmpError("invalid_length", "Family secret must be 16 bytes")
    return hashlib.pbkdf2_hmac("sha256", secret, lineage_salt(network_id), iterations, 32).hex()


def hkdf_sha256(ikm, salt, info, length):
    """RFC 5869 HKDF with HMAC-SHA256 (standard library only)."""
    prk = hmac.new(salt, ikm, hashlib.sha256).digest()
    okm, block, counter = b"", b"", 1
    while len(okm) < length:
        block = hmac.new(prk, block + info + bytes([counter]), hashlib.sha256).digest()
        okm += block
        counter += 1
    return okm[:length]


def derive_seal_key(secret, network_id, payload_nonce_hex):
    """seal_key = HKDF-SHA256(secret, "HMP:FAMILY_SEAL:1" || 0x00 || network_id, nonce bytes, 32).

    AES-256-GCM is not in the Python standard library, so this verifier derives keys and checks
    sealed message structure but does not decrypt. Decryption is covered by the TypeScript
    implementation and the offline reader (Web Crypto)."""
    if len(secret) != FAMILY_SECRET_BYTES:
        raise HmpError("invalid_length", "Family secret must be 16 bytes")
    return hkdf_sha256(secret, domain_input(SEP["FAMILY_SEAL"], network_id.encode("utf-8")),
                       from_hex(payload_nonce_hex, 16), SEAL_KEY_BYTES)


# =============================================================================
# 14a. Archive loading
# =============================================================================
#
# Two layouts are understood:
#   (a) the test vector layout:  genesis.json, governance.json, blocks/<height>.json
#       where each block file is {"header", "body", "certificate"};
#   (b) the archive layout of PROTOCOL.md Section 12:
#       genesis/genesis.json, governance/<epoch>/transition.json (epochs 2, 3, ...),
#       blocks/<height:012>/<block_hash>/{header,body,certificate}.json

class InputError(Exception):
    """The input could not be read (exit code 2)."""


def _read_json_input(path, what):
    try:
        return load_json_file(path)
    except OSError as exc:
        raise InputError("Cannot read %s %s: %s" % (what, path, exc))
    except HmpError as exc:
        raise InputError("%s %s is not valid protocol JSON: %s" % (what, path, exc.message))


def load_archive_metadata(directory):
    """Return (genesis, transitions, layout)."""
    if not os.path.isdir(directory):
        raise InputError("Not a directory: %s" % directory)
    flat = os.path.join(directory, "genesis.json")
    nested = os.path.join(directory, "genesis", "genesis.json")
    if os.path.isfile(flat):
        genesis = _read_json_input(flat, "genesis manifest")
        gov_path = os.path.join(directory, "governance.json")
        layout = "flat"
    elif os.path.isfile(nested):
        genesis = _read_json_input(nested, "genesis manifest")
        # One immutable file per transition, read in epoch order until the first gap.
        transitions = []
        epoch = 2
        while True:
            path = os.path.join(directory, "governance", str(epoch), "transition.json")
            if not os.path.isfile(path):
                break
            transitions.append(_read_json_input(path, "governance transition"))
            epoch += 1
        return genesis, transitions, "nested"
    else:
        raise InputError("No genesis.json or genesis/genesis.json in %s" % directory)
    transitions = _read_json_input(gov_path, "governance transitions") if os.path.isfile(gov_path) else []
    return genesis, transitions, layout


def iter_archive_blocks(directory, layout):
    """
    Yield (height_hint, block_or_None, error_message_or_None) in height order,
    reading one block at a time.
    """
    blocks_dir = os.path.join(directory, "blocks")
    if not os.path.isdir(blocks_dir):
        return
    names = sorted(os.listdir(blocks_dir))
    for name in names:
        path = os.path.join(blocks_dir, name)
        stem = name[:-5] if name.endswith(".json") else name
        hint = int(stem) if stem.isdigit() else -1
        try:
            if layout == "flat":
                if not name.endswith(".json") or not os.path.isfile(path):
                    continue
                yield hint, load_json_file(path), None
            else:
                if not os.path.isdir(path):
                    continue
                subdirs = sorted(d for d in os.listdir(path) if os.path.isdir(os.path.join(path, d)))
                if len(subdirs) != 1:
                    yield hint, None, "Expected exactly one block hash directory under %s, found %d" % (path, len(subdirs))
                    continue
                base = os.path.join(path, subdirs[0])
                block = {part: load_json_file(os.path.join(base, part + ".json"))
                         for part in ("header", "body", "certificate")}
                yield hint, block, None
        except OSError as exc:
            yield hint, None, "Cannot read %s: %s" % (path, exc)
        except HmpError as exc:
            yield hint, None, "%s is not valid protocol JSON: %s" % (path, exc.message)


def verify_archive_directory(directory, trusted_genesis_hash=None):
    """Verify a whole archive directory. Returns the report dict."""
    genesis, transitions, layout = load_archive_metadata(directory)
    try:
        verifier = ChainVerifier(genesis, transitions)
    except HmpError as exc:
        genesis_hash = ""
        try:
            genesis_hash = compute_genesis_hash(genesis)
        except HmpError:
            pass
        return {"ok": False, "genesis_hash": genesis_hash, "trusted_genesis": None, "blocks": 0,
                "messages": 0, "tombstones": 0, "issues": [{"height": 0, "code": exc.code, "message": exc.message}]}
    for hint, block, error in iter_archive_blocks(directory, layout):
        if error is not None:
            verifier.record_unreadable(hint, error)
        else:
            verifier.verify_next(block)
    report = verifier.finish()
    if trusted_genesis_hash is None:
        report["trusted_genesis"] = None
    else:
        report["trusted_genesis"] = report["genesis_hash"] == trusted_genesis_hash
        if not report["trusted_genesis"]:
            report["ok"] = False
            report["issues"].append({"height": 0, "code": "genesis_mismatch",
                                     "message": "Genesis hash does not match the trusted reference"})
    return report


# =============================================================================
# 14b. Test vector runner (tests/protocol-vectors)
# =============================================================================

class VectorRunner:
    """Runs every published vector and records each check as passed or failed."""

    def __init__(self, directory, out=None):
        self.dir = directory
        self.out = out
        self.results = []  # (name, ok, detail)

    def check(self, name, ok, detail=""):
        self.results.append((name, bool(ok), detail))
        if self.out is not None:
            self.out.write("%s  %s%s\n" % ("PASS" if ok else "FAIL", name, (" -- " + detail) if (detail and not ok) else ""))

    def load(self, relative):
        return load_json_file(os.path.join(self.dir, relative))

    def guarded(self, name, func):
        try:
            func()
        except Exception as exc:  # any crash is a failed check, reported by name
            self.check(name, False, "%s: %s" % (type(exc).__name__, exc))

    # --- individual vector files ---------------------------------------------

    def run_jcs(self):
        v = self.load("jcs.json")
        for i, case in enumerate(v["valid"]):
            name = "jcs valid #%d" % i
            try:
                text = canonicalize(parse_strict_json(case["input_json"]))
                ok = text == case["canonical"] and text.encode("utf-8").hex() == case["canonical_utf8_hex"]
                self.check(name, ok, "got %r" % text)
            except HmpError as exc:
                self.check(name, False, exc.message)
        for case in v["invalid"]:
            name = "jcs rejects %s" % case["reason"]
            try:
                canonicalize(parse_strict_json(case["input_json"]))
                self.check(name, False, "input was accepted")
            except HmpError:
                self.check(name, True)

    def run_signatures(self):
        v = self.load("signatures.json")
        for name, value in v["separators"].items():
            self.check("separator %s" % name, SEP.get(name) == value, "expected %s" % value)
        self.check("separator registry complete", set(v["separators"]) == set(SEP))
        for i, case in enumerate(v["cases"]):
            prefix = "signature #%d (%s)" % (i, case["separator"])
            derived = to_base64url(ed25519_public_key_from_seed(from_base64url(case["secret_key"], 32)))
            self.check(prefix + " public key from seed", derived == case["public_key"], derived)
            self.check(prefix + " key_id", key_id_of(case["public_key"]) == case["key_id"])
            data = from_hex(case["data_hex"])
            self.check(prefix + " verifies",
                       verify_domain(case["public_key"], case["signature"], case["separator"], data))
            other = "HMP:MESSAGE:1"
            self.check(prefix + " rejected under another separator",
                       not verify_domain(case["public_key"], case["signature"], other, data))
            self.check(prefix + " rejected for altered data",
                       not verify_domain(case["public_key"], case["signature"], case["separator"], data + b"!"))

    def run_merkle(self):
        v = self.load("merkle.json")
        for case in v["cases"]:
            n = len(case["ids"])
            self.check("merkle root n=%d" % n, merkle_root(case["ids"]) == case["root"])
            for i, proof in enumerate(case["proofs"]):
                self.check("merkle proof n=%d i=%d" % (n, i), verify_inclusion(case["ids"][i], proof, case["root"]))
                if n > 1:
                    wrong = case["ids"][(i + 1) % n]
                    self.check("merkle proof n=%d i=%d rejects other leaf" % (n, i),
                               not verify_inclusion(wrong, proof, case["root"]))

    def run_lineage(self):
        v = self.load("lineage.json")
        for case in v["cases"]:
            prefix = "lineage %s iterations=%d" % (case["network_id"], case["iterations"])
            secret = from_hex(case["secret_hex"], 16)
            self.check(prefix + " words decode", mnemonic_to_entropy(case["words"]) == secret)
            self.check(prefix + " words encode", entropy_to_mnemonic(secret) == case["words"])
            tag = derive_lineage_tag(secret, case["network_id"], case["iterations"])
            self.check(prefix + " tag", tag == case["tag"], tag)

    def run_seal(self):
        v = self.load("seal.json")
        for case in v["cases"]:
            secret = from_hex(case["family_secret_hex"], 16)
            key = derive_seal_key(secret, case["network_id"], case["payload_nonce"])
            self.check("seal key derivation", key.hex() == case["seal_key_hex"], key.hex())
            plaintext = from_hex(case["plaintext_utf8_hex"])
            self.check("sealed plaintext is valid JCS", validate_sealed_plaintext(plaintext) == [])
            sealed = case["sealed"]
            self.check("sealed iv matches", from_base64url(sealed["iv"], SEAL_IV_BYTES).hex() == case["iv_hex"])
            self.check("ciphertext length is plaintext plus tag",
                       len(from_base64url(sealed["ciphertext"])) == len(plaintext) + SEAL_TAG_BYTES)
            other = derive_seal_key(from_hex("ffeeddccbbaa99887766554433221100", 16), case["network_id"], case["payload_nonce"])
            self.check("other family secret gives another key", other.hex() == v["wrong_key_hex"] and other != key)
        bad = canonical_bytes({"content": "Too short", "context_note": None})
        self.check("sealed plaintext with short content rejected", validate_sealed_plaintext(bad) != [])
        self.check("non-canonical sealed plaintext rejected",
                   validate_sealed_plaintext(b'{ "content": "A sufficiently long message for the future.", "context_note": null}') != [])

    def run_messages(self):
        v = self.load("messages.json")
        genesis = self.load("archive/genesis.json")
        config = genesis["initial_epoch"]
        for i, case in enumerate(v["cases"]):
            prefix = "message #%d (%s)" % (i, case["payload"].get("language"))
            problems = validate_message_payload(case["payload"])
            self.check(prefix + " payload valid", not problems, "; ".join(p["path"] + ": " + p["code"] for p in problems))
            self.check(prefix + " canonical form", canonicalize(case["payload"]) == case["canonical"])
            self.check(prefix + " message_id", compute_message_id(case["payload"]) == case["message_id"])
            self.check(prefix + " entry_digest", compute_entry_digest(case["entry"]) == case["entry_digest"])
            entry_issues, _ = verify_entry(case["entry"], genesis["network_id"], config)
            self.check(prefix + " entry attestations", not entry_issues,
                       "; ".join(x["code"] for x in entry_issues))
        for case in v["invalid_payloads"]:
            self.check("message rejects %s" % case["reason"], bool(validate_message_payload(case["payload"])))

    def _run_chain(self, blocks):
        genesis = self.load("archive/genesis.json")
        governance = self.load("archive/governance.json")
        verifier = ChainVerifier(genesis, governance)
        for block in blocks:
            verifier.verify_next(block)
        return verifier.finish()

    def run_archive(self):
        expected = self.load("archive/expected.json")
        genesis = self.load("archive/genesis.json")
        governance = self.load("archive/governance.json")
        with open(os.path.join(self.dir, "genesis-hash.txt"), "r", encoding="utf-8") as handle:
            pinned = handle.read().strip().strip('"')
        genesis_hash = compute_genesis_hash(genesis)
        self.check("genesis hash matches genesis-hash.txt", genesis_hash == pinned, genesis_hash)
        self.check("genesis hash matches expected.json", genesis_hash == expected["genesis_hash"])
        self.check("transition hash", compute_transition_hash(governance[0]["transition"]) == expected["transition_hash"])
        for label, key in expected.get("trusted_public_keys", {}).items():
            self.check("trusted key %s is a valid public key" % label, is_public_key(key))

        blocks_dir = os.path.join(self.dir, "archive", "blocks")
        blocks = [load_json_file(os.path.join(blocks_dir, f)) for f in sorted(os.listdir(blocks_dir)) if f.endswith(".json")]
        report = self._run_chain(blocks)
        self.check("archive verifies with no issues", report["ok"] and not report["issues"],
                   json.dumps(report["issues"]))
        self.check("archive head height", report["head_height"] == expected["head_height"])
        self.check("archive head hash", report["head_hash"] == expected["head_hash"])
        self.check("archive message count", report["messages"] == expected["messages"])
        self.check("archive block hashes",
                   [compute_block_hash(b["header"]) for b in blocks] == expected["block_hashes"])
        self.check("archive body hashes", [b["header"]["body_hash"] for b in blocks] == expected["body_hashes"])
        epochs = report["epochs"]
        self.check("archive epoch publishers match trusted keys",
                   [e["publisher_key_id"] for e in epochs]
                   == [key_id_of(expected["trusted_public_keys"]["publisher_epoch1"]),
                       key_id_of(expected["trusted_public_keys"]["publisher_epoch2"])])
        directory_report = verify_archive_directory(os.path.join(self.dir, "archive"), expected["genesis_hash"])
        self.check("archive directory verification", directory_report["ok"] and directory_report["trusted_genesis"])
        wrong = verify_archive_directory(os.path.join(self.dir, "archive"), "00" * 32)
        self.check("archive directory rejects wrong pinned genesis", not wrong["ok"])

        redacted = [blocks[0], self.load("archive/redacted-block-000000000002.json"), blocks[2]]
        r2 = self._run_chain(redacted)
        self.check("redacted archive still verifies", r2["ok"], json.dumps(r2["issues"]))
        self.check("redacted archive reports one unavailable message", r2["tombstones"] == 1
                   and len(r2["content_unavailable"]) == 1)
        self.check("redacted archive keeps head hash", r2["head_hash"] == expected["head_hash"])

        for case in self.load("archive/tampered.json"):
            r = self._run_chain(case["blocks"])
            found = any(i["code"] == case["expect_issue_code"] and i["height"] == case["expect_at_height"]
                        for i in r["issues"])
            self.check("tampered archive '%s' rejected with %s at height %d"
                       % (case["name"], case["expect_issue_code"], case["expect_at_height"]),
                       (not r["ok"]) and found,
                       json.dumps([(i["height"], i["code"]) for i in r["issues"]]))

    def run_certificate(self):
        v = self.load("certificate.json")
        result = verify_message_certificate(v["certificate"], v["trusted_genesis_hash"])
        failed = [c for c in result["checks"] if not c["ok"]]
        self.check("message certificate verifies", result["ok"], json.dumps(failed))
        self.check("message certificate anchor digest",
                   anchor_digest(v["certificate"]["anchor"]["commitment"]) == v["anchor_digest"])
        wrong = verify_message_certificate(v["certificate"], "00" * 32)
        self.check("message certificate rejects wrong pinned genesis", not wrong["ok"])
        tampered = json.loads(json.dumps(v["certificate"]))
        tampered["entry"]["payload"]["content"] = tampered["entry"]["payload"]["content"] + " (altered)"
        self.check("message certificate rejects altered content",
                   not verify_message_certificate(tampered, v["trusted_genesis_hash"])["ok"])

    def run_suppression(self):
        v = self.load("suppression.json")
        self.check("suppression notice verifies", verify_suppression_notice(v["notice"], v["signer_keys"], v["threshold"]))
        self.check("suppression notice below threshold rejected",
                   not verify_suppression_notice(v["notice"], v["signer_keys"], v["threshold"] + 1))
        tampered = json.loads(json.dumps(v["notice"]))
        tampered["record"]["scope"] = "interface"
        self.check("suppression notice with altered record rejected",
                   not verify_suppression_notice(tampered, v["signer_keys"], v["threshold"]))

    def run_records(self):
        v = self.load("records.json")
        self.check("suppression retraction verifies",
                   verify_suppression_retraction(v["retraction"], v["retraction_signer_keys"], v["retraction_threshold"]))
        self.check("key compromise notice verifies with quorum",
                   verify_key_compromise_notice(v["key_compromise"], v["witness_keys"], v["witness_quorum"]))
        self.check("key compromise notice below quorum rejected",
                   not verify_key_compromise_notice(v["key_compromise"], v["witness_keys"], v["witness_quorum"] + 1))

    def run_enrollment(self):
        v = self.load("enrollment.json")
        for case in v["valid"]:
            ok, result = verify_enrollment(case["signed"], v["network_id"])
            self.check("enrollment valid: %s" % case["name"], ok and result == case["key_id"], result)
        for case in v["invalid"]:
            ok, _ = verify_enrollment(case["signed"], v["network_id"])
            self.check("enrollment invalid: %s" % case["name"], not ok)
        ok, _ = verify_enrollment(v["valid"][0]["signed"], "another-network")
        self.check("enrollment for another network rejected", not ok)

    def run_all(self):
        for name, func in (
            ("jcs.json", self.run_jcs),
            ("signatures.json", self.run_signatures),
            ("merkle.json", self.run_merkle),
            ("lineage.json", self.run_lineage),
            ("seal.json", self.run_seal),
            ("messages.json", self.run_messages),
            ("archive/", self.run_archive),
            ("certificate.json", self.run_certificate),
            ("suppression.json", self.run_suppression),
            ("records.json", self.run_records),
            ("enrollment.json", self.run_enrollment),
        ):
            if self.out is not None:
                self.out.write("== %s\n" % name)
            self.guarded(name, func)
        passed = sum(1 for _, ok, _ in self.results if ok)
        return passed, len(self.results) - passed


# =============================================================================
# 14c. Plain-text reader for archivists
# =============================================================================

def describe_recipient(recipient):
    kind = recipient.get("type")
    if kind == "future_year":
        return "the people of the year %s" % recipient.get("year")
    if kind == "next_generation":
        return "the next generation"
    if kind == "all_future_generations":
        return "all future generations"
    return str(kind)


def describe_author(author):
    name = author.get("display_name")
    identity = {"anonymous": "anonymous", "pseudonym": "pseudonym",
                "self_declared_name": "self-declared name"}.get(author.get("identity_type"), author.get("identity_type"))
    authorship = {"human": "written by a human", "ai_assisted": "written with AI assistance",
                  "undisclosed": "authorship not disclosed",
                  "transcribed": "transcribed"}.get(author.get("authorship"), author.get("authorship"))
    label = name if name else "Anonymous"
    return "%s (%s; %s)" % (label, identity, authorship)


def read_archive(directory, out):
    """Print every message of an archive as plain text. This does NOT verify anything."""
    genesis, _, layout = load_archive_metadata(directory)
    out.write("HUMANITY archive, network %s\n" % genesis.get("network_id"))
    out.write("Mission: %s\n" % genesis.get("mission"))
    out.write("NOTE: this listing does not verify the archive. Run the 'archive' command for that.\n\n")
    for hint, block, error in iter_archive_blocks(directory, layout):
        if error is not None:
            out.write("[block %s could not be read: %s]\n\n" % (hint, error))
            continue
        header = block.get("header") if is_object(block) else None
        body = block.get("body") if is_object(block) else None
        if not is_object(header) or not is_object(body) or not isinstance(body.get("entries"), list):
            out.write("[block %s is malformed]\n\n" % hint)
            continue
        sequence = header.get("first_message_sequence")
        for entry in body["entries"]:
            number = "#%s" % sequence if is_int(sequence) else "#?"
            out.write("=" * 72 + "\n")
            if is_tombstone(entry):
                out.write("Message %s (block %s)\n" % (number, header.get("height")))
                out.write("Identifier: %s\n" % entry.get("message_id"))
                out.write("[content unavailable at this source]\n\n")
            elif is_object(entry) and is_object(entry.get("payload")):
                p = entry["payload"]
                author = p.get("author") if is_object(p.get("author")) else {}
                recipient = p.get("recipient") if is_object(p.get("recipient")) else {}
                origin = p.get("origin") if is_object(p.get("origin")) else {}
                out.write("Message %s (block %s)\n" % (number, header.get("height")))
                out.write("Identifier: %s\n" % entry.get("message_id"))
                out.write("Date:       %s\n" % p.get("created_at"))
                out.write("Language:   %s\n" % p.get("language"))
                out.write("To:         %s\n" % describe_recipient(recipient))
                out.write("From:       %s\n" % describe_author(author))
                place = ", ".join(str(x) for x in (origin.get("region"), origin.get("country")) if x)
                if place:
                    out.write("Origin:     %s\n" % place)
                out.write("Category:   %s\n" % str(p.get("category")).replace("_", " "))
                lineage = p.get("lineage")
                if is_object(lineage):
                    out.write("Lineage:    %s (tag %s)\n" % (lineage.get("public_label") or "unlabelled", lineage.get("tag")))
                if p.get("sealed") is not None:
                    out.write("\n[sealed family message: readable only with the family key]\n")
                else:
                    out.write("\n%s\n" % p.get("content"))
                if p.get("context_note"):
                    out.write("\nContext note: %s\n" % p.get("context_note"))
                out.write("\n")
            else:
                out.write("[malformed entry]\n\n")
            if is_int(sequence):
                sequence += 1


# =============================================================================
# 14d. Command-line interface
# =============================================================================

def _print_json(obj):
    sys.stdout.write(json.dumps(obj, indent=2, ensure_ascii=False) + "\n")


def _normalize_hex_arg(value, name):
    value = value.strip().strip('"').lower()
    if not is_sha256_hex(value):
        raise InputError("%s must be 64 hexadecimal characters" % name)
    return value


def cmd_vectors(args):
    if not os.path.isdir(args.directory):
        raise InputError("Not a directory: %s" % args.directory)
    runner = VectorRunner(args.directory, out=sys.stdout)
    passed, failed = runner.run_all()
    sys.stdout.write("\n%d checks passed, %d failed.\n" % (passed, failed))
    return EXIT_OK if failed == 0 and passed > 0 else EXIT_INVALID


def cmd_archive(args):
    trusted = _normalize_hex_arg(args.genesis_hash, "--genesis-hash") if args.genesis_hash else None
    report = verify_archive_directory(args.directory, trusted)
    _print_json(report)
    if trusted is None:
        sys.stderr.write("WARNING: no --genesis-hash given. The archive is internally consistent only if 'ok' is true;\n"
                         "it is authentic only if its genesis_hash matches one you obtained independently.\n")
    return EXIT_OK if report["ok"] else EXIT_INVALID


def cmd_certificate(args):
    trusted = _normalize_hex_arg(args.genesis_hash, "--genesis-hash")
    data = _read_json_input(args.file, "certificate")
    if is_object(data) and "certificate" in data and data.get("type") != "message_certificate":
        data = data["certificate"]
    result = verify_message_certificate(data, trusted)
    _print_json(result)
    return EXIT_OK if result["ok"] else EXIT_INVALID


def cmd_enrollment(args):
    data = _read_json_input(args.file, "enrollment record")
    ok, result = verify_enrollment(data, args.network)
    if ok:
        _print_json({"ok": True, "type": data["record"]["type"], "key_id": result,
                     "network_id": data["record"]["network_id"],
                     "note": "A valid signature proves possession of the key, not identity, independence or authority."})
        return EXIT_OK
    _print_json({"ok": False, "issues": result})
    return EXIT_INVALID


def cmd_lineage_tag(args):
    if RE_NETWORK_ID.fullmatch(args.network) is None:
        raise InputError("--network must be a valid network identifier")
    if args.iterations < 1:
        raise InputError("--iterations must be positive")
    try:
        secret = mnemonic_to_entropy(args.words) if args.words is not None else parse_family_hex(args.hex)
    except HmpError as exc:
        raise InputError(exc.message)
    sys.stdout.write(derive_lineage_tag(secret, args.network, args.iterations) + "\n")
    return EXIT_OK


def cmd_read(args):
    read_archive(args.directory, sys.stdout)
    return EXIT_OK


def build_parser():
    parser = argparse.ArgumentParser(
        prog="humanity_verify.py",
        description="Independent verifier for the Humanity Memory Protocol (HMP) version 1. "
                    "Exit codes: 0 valid, 1 verification failure, 2 usage or input error.",
    )
    sub = parser.add_subparsers(dest="command", metavar="COMMAND")
    sub.required = True

    p = sub.add_parser("vectors", help="run every check in the published test vectors")
    p.add_argument("directory", help="path to tests/protocol-vectors")
    p.set_defaults(func=cmd_vectors)

    p = sub.add_parser("archive", help="verify an archive directory and print a JSON report")
    p.add_argument("directory", help="archive directory (genesis.json, governance.json, blocks/)")
    p.add_argument("--genesis-hash", metavar="HEX", help="genesis hash obtained from an independent source")
    p.set_defaults(func=cmd_archive)

    p = sub.add_parser("certificate", help="verify a message certificate offline")
    p.add_argument("file", help="certificate JSON file (the certificate itself or {\"certificate\": ...})")
    p.add_argument("--genesis-hash", metavar="HEX", required=True, help="genesis hash obtained from an independent source")
    p.set_defaults(func=cmd_certificate)

    p = sub.add_parser("enrollment", help="verify a Witness candidacy, Guardian announcement or availability receipt")
    p.add_argument("file", help="signed enrollment record JSON file")
    p.add_argument("--network", metavar="ID", help="require this network identifier")
    p.set_defaults(func=cmd_enrollment)

    p = sub.add_parser("lineage-tag", help="derive a lineage tag from a family key")
    p.add_argument("--network", metavar="ID", required=True, help="network identifier, e.g. humanity-test")
    group = p.add_mutually_exclusive_group(required=True)
    group.add_argument("--words", help="the 12-word family key")
    group.add_argument("--hex", help="the family key as 32 hexadecimal characters")
    p.add_argument("--iterations", type=int, default=LINEAGE_ITERATIONS, help="PBKDF2 iterations (default 600000)")
    p.set_defaults(func=cmd_lineage_tag)

    p = sub.add_parser("read", help="print the messages of an archive as plain text (no verification)")
    p.add_argument("directory", help="archive directory")
    p.set_defaults(func=cmd_read)
    return parser


def main(argv=None):
    try:
        sys.stdout.reconfigure(errors="backslashreplace")
    except (AttributeError, ValueError):
        pass
    parser = build_parser()
    try:
        args = parser.parse_args(argv)
    except SystemExit as exc:  # argparse exits with 2 on usage errors, 0 for --help
        return exc.code if isinstance(exc.code, int) else EXIT_USAGE
    try:
        return args.func(args)
    except InputError as exc:
        sys.stderr.write("error: %s\n" % exc)
        return EXIT_USAGE
    except HmpError as exc:
        sys.stderr.write("error: %s\n" % exc.message)
        return EXIT_USAGE


if __name__ == "__main__":
    sys.exit(main())
