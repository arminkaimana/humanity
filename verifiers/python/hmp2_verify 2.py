#!/usr/bin/env python3
# SPDX-License-Identifier: Apache-2.0
"""
hmp2_verify.py -- independent verifier for the Humanity Memory Protocol (HMP), version 2.

WHAT THIS IS
    A standard-library-only Python 3 program that checks HMP 2 signed events,
    identifier sets, timestamp commitments and archives, written from
    docs/specification/HMP-2.md as a second, independent implementation next
    to the TypeScript reference in packages/protocol/src/v2.

    Everything is in this one file: strict JSON parsing, canonical JSON (JCS),
    SHA-256 with domain separation, strict Ed25519 verification, text rules,
    RFC 3339 timestamps, RFC 9162 Merkle trees and the HMP 2 rules.

HOW TO RUN (from the repository root)
    python3 -I verifiers/python/hmp2_verify.py vectors tests/protocol-vectors/v2
    python3 -I verifiers/python/hmp2_verify.py event FILE [--network NAME]
    python3 -I verifiers/python/hmp2_verify.py archive DIRECTORY
    python3 -I verifiers/python/hmp2_verify.py read DIRECTORY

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

import hmac
import unicodedata

# =============================================================================
# 0. Shared building blocks (identical in HMP 1 and HMP 2)
# =============================================================================
#
# Strict JSON, canonical JSON (RFC 8785, HMP integer profile), SHA-256 with domain
# separation, base64url, strict Ed25519 (RFC 8032), text rules and RFC 9162 Merkle
# trees. Written out in full so that this file needs only the Python standard library.


# Largest integer allowed in protocol JSON: 2^53 - 1 (exactly representable
# as an IEEE 754 double, so every language can handle it).
MAX_SAFE_INTEGER = 2 ** 53 - 1

# Nesting limit for JSON values. Protocol objects are shallow; this limit only
# protects the verifier against maliciously deep input. It matches the
# TypeScript reference implementation.
MAX_JSON_DEPTH = 64

MAX_PROOF_LENGTH = 64

# Separators shared with HMP 1 and kept unchanged (HMP-2.md Section 1.2).
SEP = {"KEY_ID": "HMP:KEY_ID:1"}

IDENTITY_TYPES = ("anonymous", "pseudonym", "self_declared_name")
AUTHORSHIP_TYPES = ("human", "ai_assisted", "undisclosed", "transcribed")
RECIPIENT_TYPES = ("next_generation", "future_year", "all_future_generations")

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

RE_NETWORK_ID = re.compile(r"[a-z0-9][a-z0-9-]{0,62}[a-z0-9]", re.ASCII)

RE_TIMESTAMP = re.compile(r"([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})Z", re.ASCII)

RE_SHA256_HEX = re.compile(r"[0-9a-f]{64}", re.ASCII)

RE_HEX = re.compile(r"(?:[0-9a-f]{2})*", re.ASCII)

RE_BASE64URL = re.compile(r"[A-Za-z0-9_-]*", re.ASCII)

RE_PUBLIC_KEY_TEXT = re.compile(r"[A-Za-z0-9_-]{43}", re.ASCII)

class HmpError(Exception):
    """A protocol-level error with a short machine-readable code."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message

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


# =============================================================================
# 6b. ML-DSA-65 signature verification (FIPS 204)
# =============================================================================
#
# Written from the algorithms of FIPS 204 (August 2024): pkDecode (Alg. 23),
# sigDecode (Alg. 27), HintBitUnpack (Alg. 21), SampleInBall (Alg. 29),
# RejNTTPoly and ExpandA (Alg. 30, 32), NTT and NTT^-1 (Alg. 41, 42),
# Decompose and UseHint (Alg. 36, 40), w1Encode (Alg. 28), ML-DSA.Verify
# (Alg. 3) and ML-DSA.Verify_internal (Alg. 8), for the parameter set ML-DSA-65.
# Only verification is implemented; this program never signs anything. It is
# not constant time, which is acceptable because it handles only public data.
# The shared vectors check it against the TypeScript implementation
# (@noble/post-quantum) and the Rust one (RustCrypto ml-dsa).

DSA_Q = 8380417
DSA_D = 13
DSA_ZETA = 1753
DSA65 = {"k": 6, "l": 5, "tau": 49, "lambda": 192, "gamma1": 1 << 19, "gamma2": (DSA_Q - 1) // 32,
         "eta": 4, "beta": 196, "omega": 55}
DSA65_PUBLIC_KEY_BYTES = 1952
DSA65_SIGNATURE_BYTES = 3309


def _bit_reverse8(n):
    return int("{:08b}".format(n)[::-1], 2)


_DSA_ZETAS = [pow(DSA_ZETA, _bit_reverse8(k), DSA_Q) for k in range(256)]
_DSA_N_INV = 8347681   # 256^-1 mod q


def _dsa_ntt(w):
    a = list(w)
    m = 0
    length = 128
    while length >= 1:
        start = 0
        while start < 256:
            m += 1
            z = _DSA_ZETAS[m]
            for j in range(start, start + length):
                t = z * a[j + length] % DSA_Q
                a[j + length] = (a[j] - t) % DSA_Q
                a[j] = (a[j] + t) % DSA_Q
            start += 2 * length
        length //= 2
    return a


def _dsa_ntt_inverse(w):
    a = list(w)
    m = 256
    length = 1
    while length < 256:
        start = 0
        while start < 256:
            m -= 1
            z = -_DSA_ZETAS[m]
            for j in range(start, start + length):
                t = a[j]
                a[j] = (t + a[j + length]) % DSA_Q
                a[j + length] = z * (t - a[j + length]) % DSA_Q
            start += 2 * length
        length *= 2
    return [x * _DSA_N_INV % DSA_Q for x in a]


def _unpack_bits(data, bits, count):
    value = int.from_bytes(data, "little")
    mask = (1 << bits) - 1
    return [(value >> (i * bits)) & mask for i in range(count)]


def _pack_bits(values, bits):
    value = 0
    for i, v in enumerate(values):
        value |= v << (i * bits)
    return value.to_bytes(len(values) * bits // 8, "little")


def _shake256(data, n):
    return hashlib.shake_256(data).digest(n)


def _rej_ntt_poly(seed):
    """RejNTTPoly: coefficients below q from SHAKE128(seed), three bytes at a time, top bit cleared."""
    length = 840
    while True:
        stream = hashlib.shake_128(seed).digest(length)
        out = []
        pos = 0
        while len(out) < 256 and pos + 3 <= length:
            v = stream[pos] | (stream[pos + 1] << 8) | ((stream[pos + 2] & 0x7F) << 16)
            pos += 3
            if v < DSA_Q:
                out.append(v)
        if len(out) == 256:
            return out
        length *= 2


def _sample_in_ball(seed, tau):
    length = 272
    while True:
        stream = _shake256(seed, length)
        signs = int.from_bytes(stream[:8], "little")
        c = [0] * 256
        pos = 8
        ok = True
        for i in range(256 - tau, 256):
            while True:
                if pos >= length:
                    ok = False
                    break
                j = stream[pos]
                pos += 1
                if j <= i:
                    break
            if not ok:
                break
            c[i] = c[j]
            c[j] = -1 if (signs >> (i + tau - 256)) & 1 else 1
        if ok:
            return c
        length *= 2


def _hint_bit_unpack(y, omega, k):
    h = [[0] * 256 for _ in range(k)]
    index = 0
    for i in range(k):
        if y[omega + i] < index or y[omega + i] > omega:
            return None
        first = index
        while index < y[omega + i]:
            if index > first and y[index - 1] >= y[index]:
                return None
            h[i][y[index]] = 1
            index += 1
    for i in range(index, omega):
        if y[i] != 0:
            return None
    return h


def _use_hint(hint, r, gamma2):
    m = (DSA_Q - 1) // (2 * gamma2)
    r_plus = r % DSA_Q
    r0 = r_plus % (2 * gamma2)
    if r0 > gamma2:
        r0 -= 2 * gamma2
    if r_plus - r0 == DSA_Q - 1:
        r1 = 0
        r0 -= 1
    else:
        r1 = (r_plus - r0) // (2 * gamma2)
    if hint == 1 and r0 > 0:
        return (r1 + 1) % m
    if hint == 1 and r0 <= 0:
        return (r1 - 1) % m
    return r1


def ml_dsa65_verify(public_key, message, signature, ctx=b""):
    """FIPS 204 ML-DSA.Verify for ML-DSA-65 (pure, with a context string). Returns True or False, never raises."""
    P = DSA65
    k, l, gamma1, gamma2 = P["k"], P["l"], P["gamma1"], P["gamma2"]
    if len(public_key) != DSA65_PUBLIC_KEY_BYTES or len(signature) != DSA65_SIGNATURE_BYTES or len(ctx) > 255:
        return False
    # pkDecode
    rho = public_key[:32]
    t1 = [_unpack_bits(public_key[32 + 320 * i:32 + 320 * (i + 1)], 10, 256) for i in range(k)]
    # sigDecode
    c_len = P["lambda"] // 4
    c_tilde = signature[:c_len]
    z_bytes = 32 * 20
    z = []
    for i in range(l):
        raw = _unpack_bits(signature[c_len + z_bytes * i:c_len + z_bytes * (i + 1)], 20, 256)
        z.append([gamma1 - v for v in raw])
    h = _hint_bit_unpack(signature[c_len + z_bytes * l:], P["omega"], k)
    if h is None:
        return False
    if max(abs(v) for poly in z for v in poly) >= gamma1 - P["beta"]:
        return False
    # Verify_internal with M' = 0 || len(ctx) || ctx || M
    m_prime = bytes([0, len(ctx)]) + ctx + message
    tr = _shake256(public_key, 64)
    mu = _shake256(tr + m_prime, 64)
    c = _sample_in_ball(c_tilde, P["tau"])
    c_hat = _dsa_ntt([v % DSA_Q for v in c])
    z_hat = [_dsa_ntt([v % DSA_Q for v in poly]) for poly in z]
    w1 = []
    for r in range(k):
        acc = [0] * 256
        for s_ in range(l):
            a_hat = _rej_ntt_poly(rho + bytes([s_, r]))
            zs = z_hat[s_]
            for j in range(256):
                acc[j] += a_hat[j] * zs[j]
        t1_hat = _dsa_ntt([(v << DSA_D) % DSA_Q for v in t1[r]])
        w_approx = _dsa_ntt_inverse([(acc[j] - c_hat[j] * t1_hat[j]) % DSA_Q for j in range(256)])
        w1.append([_use_hint(h[r][j], w_approx[j], gamma2) for j in range(256)])
    w1_encoded = b"".join(_pack_bits(poly, 4) for poly in w1)
    return _shake256(mu + w1_encoded, c_len) == c_tilde


# --- HMP key helpers (HMP-2 Section 1.3) -------------------------------------
#
# Two key types: composite ML-DSA-65 + Ed25519 keys (RFC 10073,
# id-MLDSA65-Ed25519-SHA512), the author type of every kind except
# mls_message; and Ed25519 keys, the one-time author type of mls_message.

COMPOSITE_PUBLIC_KEY_BYTES = 1984
COMPOSITE_SIGNATURE_BYTES = 3373
COMPOSITE_PREFIX = b"CompositeAlgorithmSignatures2025"
COMPOSITE_LABEL = b"COMPSIG-MLDSA65-Ed25519-SHA512"
RE_COMPOSITE_KEY_TEXT = re.compile(r"[A-Za-z0-9_-]{2646}", re.ASCII)

_public_key_cache = {}


def is_ed25519_public_key(value):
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


def is_public_key(value):
    """A composite public key: 1984 bytes (2646 characters) whose Ed25519 component is a valid Ed25519 key."""
    if not isinstance(value, str) or RE_COMPOSITE_KEY_TEXT.fullmatch(value) is None:
        return False
    if value in _public_key_cache:
        return _public_key_cache[value]
    try:
        raw = from_base64url(value, COMPOSITE_PUBLIC_KEY_BYTES)
        result = ed25519_is_valid_public_key(raw[DSA65_PUBLIC_KEY_BYTES:])
    except HmpError:
        result = False
    _public_key_cache[value] = result
    return result


def key_id_of(public_key):
    """key_id = HEX(SHA256("HMP:KEY_ID:1" || 0x00 || public_key_bytes)), for either key type."""
    length = COMPOSITE_PUBLIC_KEY_BYTES if len(public_key) == 2646 else 32
    return domain_hash(SEP["KEY_ID"], from_base64url(public_key, length)).hex()


def composite_verify(public_key, message, signature):
    """RFC 10073 Composite-ML-DSA.Verify for id-MLDSA65-Ed25519-SHA512 with an empty ctx. Both components must verify."""
    if len(public_key) != COMPOSITE_PUBLIC_KEY_BYTES or len(signature) != COMPOSITE_SIGNATURE_BYTES:
        return False
    m_prime = COMPOSITE_PREFIX + COMPOSITE_LABEL + bytes([0]) + hashlib.sha512(message).digest()
    if not ml_dsa65_verify(public_key[:DSA65_PUBLIC_KEY_BYTES], m_prime, signature[:DSA65_SIGNATURE_BYTES], COMPOSITE_LABEL):
        return False
    return ed25519_verify(public_key[DSA65_PUBLIC_KEY_BYTES:], m_prime, signature[DSA65_SIGNATURE_BYTES:])


def verify_domain(public_key, signature, separator, data):
    """Verify sign(separator, data) made by a composite or Ed25519 public key. Never raises."""
    try:
        if isinstance(public_key, str) and len(public_key) == 2646:
            pub = from_base64url(public_key, COMPOSITE_PUBLIC_KEY_BYTES)
            sig = from_base64url(signature, COMPOSITE_SIGNATURE_BYTES)
            return composite_verify(pub, domain_input(separator, data), sig)
        sig = from_base64url(signature, 64)
        pub = from_base64url(public_key, 32)
    except HmpError:
        return False
    return ed25519_verify(pub, domain_input(separator, data), sig)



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

class InputError(Exception):
    """The input could not be read (exit code 2)."""


class BaseVectorRunner:
    """Runs published vectors and records each check as passed or failed."""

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



# =============================================================================
# 1. Constants (HMP-2.md Sections 1.2, 3, 4)
# =============================================================================

PROTOCOL = "HMP"
VERSION = 2
PUBLIC_NETWORK = "humanity"

SEP_EVENT = "HMP:EVENT:2Q"            # "2Q": composite post-quantum signatures (HIP-0004)
SEP_EVENT_SIG = "HMP:EVENT_SIG:2Q"
SEP_KEY_LINK = "HMP:KEY_LINK:2Q"
SEP_SEGMENT = "HMP:SEGMENT:2"
SEP_TIMESTAMP = "HMP:TIMESTAMP:2"
SEP_LINEAGE = "HMP:LINEAGE:2"
SEP_LETTER = "HMP:LETTER:2"
SEP_LETTER_KEY = "HMP:LETTER_KEY:2"
SEP_LETTER_SLOT = "HMP:LETTER_SLOT:2"
SEP_LETTER_CODE = "HMP:LETTER_CODE:2"
SEP_MAILBOX = "HMP:MAILBOX:2"

KINDS = ("attestation", "filter_list", "key_package", "key_rotation", "letter", "manifest", "memory", "mls_message", "peer_hint", "retraction")
TRANSIENT_KINDS = ("key_package", "mls_message")
EVENT_FIELDS = ("protocol", "version", "network", "kind", "author", "created_at", "nonce", "difficulty", "prev", "body")

MAX_EVENT_BYTES = 24576
MAX_FILTER_LIST_EVENT_BYTES = 262144
MAX_LETTER_EVENT_BYTES = 81920
MAX_KEY_PACKAGE_EVENT_BYTES = 32768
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
RE_SIGNATURE = re.compile(r"[A-Za-z0-9_-]{4498}", re.ASCII)            # composite
RE_ED25519_SIGNATURE = re.compile(r"[A-Za-z0-9_-]{86}", re.ASCII)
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
    return is_safe_int(value) and minimum <= value <= maximum


def strictly_ascending(values):
    return all(values[i - 1] < values[i] for i in range(1, len(values)))


def _line(issues, path, value, maximum, nullable):
    if nullable and value is None:
        return
    _check_text(issues, path, value, 1, maximum, multiline=False)


def leading_zero_bits(id_hex):
    """Leading zero bits of a 32-byte digest, most significant bit of the first byte first."""
    n = 0
    for b in from_hex(id_hex, 32):
        if b == 0:
            n += 8
            continue
        n += 8 - b.bit_length()
        break
    return n


def compute_event_id(event):
    """event_id = HEX(SHA256("HMP:EVENT:2Q" || 0x00 || JCS(event)))"""
    return object_hash(SEP_EVENT, event)


def segment_of(id_hex, bits):
    """First `bits` bits of SHA256("HMP:SEGMENT:2" || 0x00 || id_bytes) as an unsigned integer."""
    if not is_int_in(bits, 0, MAX_SEGMENT_BITS):
        raise ValueError("segment bits must be 0..16")
    if bits == 0:
        return 0
    h = domain_hash(SEP_SEGMENT, from_hex(id_hex, 32))
    return int.from_bytes(h[:3], "big") >> (24 - bits)


def is_endpoint(value, network):
    if not isinstance(value, str) or len(value) > MAX_ENDPOINT_LENGTH:
        return False
    if RE_HTTPS_ENDPOINT.fullmatch(value):
        return True
    return network != PUBLIC_NETWORK and RE_LOCAL_ENDPOINT.fullmatch(value) is not None


def derive_lineage_tag(secret, network, iterations=LINEAGE_ITERATIONS):
    salt = domain_input(SEP_LINEAGE, network.encode("utf-8"))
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
    if b.get("identity_type") not in IDENTITY_TYPES:
        issues.add("$.body.identity_type", "value", "Invalid identity type")
    if b.get("identity_type") == "anonymous":
        if b.get("display_name") is not None:
            issues.add("$.body.display_name", "value", "Anonymous memories have no display name")
    else:
        _line(issues, "$.body.display_name", b.get("display_name"), 64, False)
    if b.get("authorship") not in AUTHORSHIP_TYPES:
        issues.add("$.body.authorship", "value", "Invalid authorship")
    if b.get("assisted_by") is not None and not is_public_key(b.get("assisted_by")):
        issues.add("$.body.assisted_by", "format", "Expected Ed25519 public key or null")
    if b.get("authorship") == "transcribed" and b.get("assisted_by") is None:
        issues.add("$.body.assisted_by", "value", "Transcribed memories name who assisted")

    origin = b.get("origin")
    if origin is not None:
        if not is_object(origin):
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
    if not is_object(recipient):
        issues.add("$.body.recipient", "type", "Expected object")
    else:
        issues.exact_keys("$.body.recipient", recipient, ("type", "year"))
        if recipient.get("type") not in RECIPIENT_TYPES:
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

    if b.get("category") not in CATEGORIES:
        issues.add("$.body.category", "value", "Invalid category")
    _check_text(issues, "$.body.content", b.get("content"), 20, 2000, multiline=True, max_bytes=8192)
    if b.get("context_note") is not None:
        _check_text(issues, "$.body.context_note", b.get("context_note"), 1, 500, multiline=True)

    lineage = b.get("lineage")
    if lineage is not None:
        if not is_object(lineage):
            issues.add("$.body.lineage", "type", "Expected object or null")
        else:
            issues.exact_keys("$.body.lineage", lineage, ("scheme", "iterations", "tag", "public_label"))
            if lineage.get("scheme") != LINEAGE_SCHEME:
                issues.add("$.body.lineage.scheme", "value", "Unsupported lineage scheme")
            if not int_equals(lineage.get("iterations"), LINEAGE_ITERATIONS):
                issues.add("$.body.lineage.iterations", "value", "Expected 600000")
            if not is_sha256_hex(lineage.get("tag")):
                issues.add("$.body.lineage.tag", "format", "Expected 64 lowercase hex characters")
            _line(issues, "$.body.lineage.public_label", lineage.get("public_label"), 64, True)


def _check_retraction(issues, b):
    issues.exact_keys("$.body", b, ("target", "reason", "note"))
    if not is_sha256_hex(b.get("target")):
        issues.add("$.body.target", "format", "Expected event identifier")
    if b.get("reason") not in RETRACTION_REASONS:
        issues.add("$.body.reason", "value", "Invalid reason")
    _line(issues, "$.body.note", b.get("note"), 500, True)


def _check_key_rotation(issues, b, author):
    issues.exact_keys("$.body", b, ("new_key", "reason", "compromised_since", "new_key_sig"))
    new_key = b.get("new_key")
    if not is_public_key(new_key):
        issues.add("$.body.new_key", "format", "Invalid composite public key")
    elif new_key == author:
        issues.add("$.body.new_key", "value", "The new key must differ from the author key")
    if b.get("reason") not in ROTATION_REASONS:
        issues.add("$.body.reason", "value", "Invalid reason")
    if b.get("reason") == "compromise":
        if not is_rfc3339_utc(b.get("compromised_since")):
            issues.add("$.body.compromised_since", "format", "Required for a compromise")
    elif b.get("compromised_since") is not None:
        issues.add("$.body.compromised_since", "value", "Must be null unless the reason is compromise")
    sig = b.get("new_key_sig")
    if not isinstance(sig, str) or RE_SIGNATURE.fullmatch(sig) is None:
        issues.add("$.body.new_key_sig", "format", "Expected base64url signature")
    elif is_public_key(new_key) and is_public_key(author):
        if not verify_domain(new_key, sig, SEP_KEY_LINK, from_hex(key_id_of(author), 32)):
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
    if not is_object(scope):
        issues.add("$.body.scope", "type", "Expected object")
    else:
        issues.exact_keys("$.body.scope", scope, ("kinds", "segment_bits", "segment"))
        _check_kind_list(issues, "$.body.scope.kinds", scope.get("kinds"))
        bits = scope.get("segment_bits")
        if not is_int_in(bits, 0, MAX_SEGMENT_BITS):
            issues.add("$.body.scope.segment_bits", "value", "Expected 0..16")
        elif not is_int_in(scope.get("segment"), 0, 2 ** bits - 1):
            issues.add("$.body.scope.segment", "value", "Segment out of range")
    if not is_int_in(b.get("count"), 0, MAX_SAFE_INTEGER):
        issues.add("$.body.count", "value", "Expected a non-negative integer")
    root = b.get("merkle_root")
    if not is_sha256_hex(root):
        issues.add("$.body.merkle_root", "format", "Expected 64 lowercase hex characters")
    elif int_equals(b.get("count"), 0) and root != EMPTY_SET_ROOT:
        issues.add("$.body.merkle_root", "value", "An empty set has the empty-tree root")
    if not is_rfc3339_utc(b.get("as_of")):
        issues.add("$.body.as_of", "format", "Expected RFC 3339 UTC timestamp")


def _check_attestation(issues, b):
    issues.exact_keys("$.body", b, ("subject", "claim"))
    if not is_sha256_hex(b.get("subject")):
        issues.add("$.body.subject", "format", "Expected identifier")
    if b.get("claim") not in ATTESTATION_CLAIMS:
        issues.add("$.body.claim", "value", "Invalid claim")


def _check_filter_list(issues, b):
    issues.exact_keys("$.body", b, ("label", "policy", "entries", "replaces"))
    _line(issues, "$.body.label", b.get("label"), 100, False)
    _check_text(issues, "$.body.policy", b.get("policy"), 1, 2000, multiline=True)
    entries = b.get("entries")
    if not isinstance(entries, list) or len(entries) > MAX_FILTER_ENTRIES:
        issues.add("$.body.entries", "type", "Expected an array of at most 2000 entries")
    else:
        ids = []
        for i, e in enumerate(entries):
            p = "$.body.entries[%d]" % i
            if not is_object(e):
                issues.add(p, "type", "Expected object")
                continue
            issues.exact_keys(p, e, ("id", "reason"))
            if not is_sha256_hex(e.get("id")):
                issues.add(p + ".id", "format", "Expected identifier")
            else:
                ids.append(e.get("id"))
            if e.get("reason") not in FILTER_REASONS:
                issues.add(p + ".reason", "value", "Invalid reason")
        if len(ids) == len(entries) and not strictly_ascending(ids):
            issues.add("$.body.entries", "order", "Entries must have distinct identifiers sorted ascending")
    if b.get("replaces") is not None and not is_sha256_hex(b.get("replaces")):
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
        if not is_object(segs):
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


# =============================================================================
# 4b. Sealed letters (HMP-2.md Section 4.8, HIP-0002)
# =============================================================================
#
# Validity of a letter is structural: nobody can check the encrypted content. The key
# schedule (HKDF-SHA256), letter codes, round times and padding are reproduced here with
# the standard library. X-Wing, XChaCha20-Poly1305 and the drand time lock are not in the
# standard library, so opening letters is left to implementations that have them.

LETTER_SCHEME = "hmp-letter-1"
QUICKNET_BEACON = "drand-quicknet"
QUICKNET_CHAIN_HASH = "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971"
QUICKNET_GENESIS = 1692803367
QUICKNET_PERIOD = 3
LETTER_SIZE_CLASSES = (1024, 2048, 4096, 8192, 16384, 32768)
LETTER_MAX_SLOTS = 8
LETTER_MAX_TIMELOCK_BYTES = 1024
LETTER_TIMELOCK_PAYLOAD_BYTES = 64
XWING_CIPHERTEXT_BYTES = 1120
LETTER_WRAPPED_BYTES = 72
LETTER_SALT_BYTES = 16
LETTER_CODE_LENGTH = 30
CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
RE_AGE_LINE = re.compile(r"[A-Za-z0-9+/]{1,64}", re.ASCII)
RE_AGE_MAC = re.compile(r"[A-Za-z0-9+/]{43}", re.ASCII)


def time_of_round(round_number):
    seconds = QUICKNET_GENESIS + (round_number - 1) * QUICKNET_PERIOD
    days, rest = divmod(seconds, 86400)
    # Civil date from days since 1970-01-01 (proleptic Gregorian), without time zone libraries.
    z = days + 719468
    era = z // 146097
    doe = z - era * 146097
    yoe = (doe - doe // 1460 + doe // 36524 - doe // 146096) // 365
    doy = doe - (365 * yoe + yoe // 4 - yoe // 100)
    mp = (5 * doy + 2) // 153
    day = doy - (153 * mp + 2) // 5 + 1
    month = mp + 3 if mp < 10 else mp - 9
    year = yoe + era * 400 + (1 if month <= 2 else 0)
    return "%04d-%02d-%02dT%02d:%02d:%02dZ" % (year, month, day, rest // 3600, rest // 60 % 60, rest % 60)


def _epoch_seconds(timestamp):
    year, month, day, hour, minute, second = (int(g) for g in RE_TIMESTAMP.fullmatch(timestamp).groups())
    y = year - (1 if month <= 2 else 0)
    era = y // 400
    yoe = y - era * 400
    mp = month - 3 if month > 2 else month + 9
    doy = (153 * mp + 2) // 5 + day - 1
    doe = yoe * 365 + yoe // 4 - yoe // 100 + doy
    days = era * 146097 + doe - 719468
    return days * 86400 + hour * 3600 + minute * 60 + second


def round_at_or_after(timestamp):
    seconds = _epoch_seconds(timestamp)
    if seconds <= QUICKNET_GENESIS:
        return 1
    return -(-(seconds - QUICKNET_GENESIS) // QUICKNET_PERIOD) + 1


def normalize_letter_code(text):
    s = re.sub(r"[\s-]", "", text.upper()).replace("I", "1").replace("L", "1").replace("O", "0")
    if len(s) != LETTER_CODE_LENGTH or any(ch not in CROCKFORD for ch in s):
        return None
    return s


def hkdf_sha256(ikm, salt, info, length=32):
    """RFC 5869 with SHA-256. An absent salt is 32 zero bytes."""
    prk = hmac.new(salt if salt else b"\x00" * 32, ikm, hashlib.sha256).digest()
    out, block, counter = b"", b"", 1
    while len(out) < length:
        block = hmac.new(prk, block + info + bytes([counter]), hashlib.sha256).digest()
        out += block
        counter += 1
    return out[:length]


def derive_letter_key(k_r, k_t):
    return hkdf_sha256(k_r + k_t, b"", SEP_LETTER_KEY.encode("utf-8"))


def derive_code_key(code, salt):
    return hkdf_sha256(code.encode("ascii"), salt, SEP_LETTER_CODE.encode("utf-8"))


def pad_letter_length(length):
    for size in LETTER_SIZE_CLASSES:
        if size >= length + 1:
            return size
    return None


def unpad_letter(padded):
    i = len(padded) - 1
    while i >= 0 and padded[i] == 0:
        i -= 1
    if i < 0 or padded[i] != 0x80:
        raise HmpError("damaged", "Invalid padding")
    return padded[:i]


def check_timelock_ciphertext(data, round_number):
    """Binary age file with exactly one 'tlock {round} {chain}' stanza holding one 32-byte key."""
    text = data.decode("latin-1")
    head = "age-encryption.org/v1\n-> tlock %d %s\n" % (round_number, QUICKNET_CHAIN_HASH)
    if not text.startswith(head):
        return "Expected an age header with one tlock stanza for this round"
    mac_at = text.find("\n--- ", len(head) - 1)
    if mac_at < 0:
        return "Missing age header MAC"
    lines = text[len(head):mac_at].split("\n")
    if not all(RE_AGE_LINE.fullmatch(line) for line in lines) or len(lines[-1]) == 64:
        return "Invalid stanza body"
    after = text[mac_at + 5:]
    nl = after.find("\n")
    if nl < 0 or RE_AGE_MAC.fullmatch(after[:nl]) is None:
        return "Invalid age header MAC"
    if len(after) - nl - 1 != LETTER_TIMELOCK_PAYLOAD_BYTES:
        return "The time lock must hold exactly one 32-byte key"
    return None


def _b64_length(issues, path, value, allowed, what):
    try:
        data = from_base64url(value)
    except HmpError:
        issues.add(path, "format", "Expected canonical base64url")
        return None
    if not allowed(len(data)):
        issues.add(path, "length", "Unexpected length for %s" % what)
        return None
    return data


def _check_letter(issues, b, created_at):
    issues.exact_keys("$.body", b, ("scheme", "open_after", "timelock", "slots", "payload"))
    if b.get("scheme") != LETTER_SCHEME:
        issues.add("$.body.scheme", "value", "Unsupported letter scheme")
    tl = b.get("timelock")
    round_number = None
    if not is_object(tl):
        issues.add("$.body.timelock", "type", "Expected object")
    else:
        issues.exact_keys("$.body.timelock", tl, ("beacon", "chain_hash", "round", "ciphertext"))
        if tl.get("beacon") != QUICKNET_BEACON:
            issues.add("$.body.timelock.beacon", "value", "Unsupported beacon")
        if tl.get("chain_hash") != QUICKNET_CHAIN_HASH:
            issues.add("$.body.timelock.chain_hash", "value", "Unknown beacon chain")
        if not is_int_in(tl.get("round"), 1, MAX_SAFE_INTEGER):
            issues.add("$.body.timelock.round", "value", "Expected a positive integer")
        else:
            round_number = tl["round"]
        ct = _b64_length(issues, "$.body.timelock.ciphertext", tl.get("ciphertext"),
                         lambda n: 0 < n <= LETTER_MAX_TIMELOCK_BYTES, "the time lock")
        if ct is not None and round_number is not None and tl.get("chain_hash") == QUICKNET_CHAIN_HASH:
            problem = check_timelock_ciphertext(ct, round_number)
            if problem:
                issues.add("$.body.timelock.ciphertext", "timelock", problem)
    open_after = b.get("open_after")
    if not is_rfc3339_utc(open_after):
        issues.add("$.body.open_after", "format", "Expected RFC 3339 UTC timestamp")
    else:
        if round_number is not None and open_after != time_of_round(round_number):
            issues.add("$.body.open_after", "value", "Must equal the start time of the time-lock round")
        if is_rfc3339_utc(created_at) and not open_after > created_at:
            issues.add("$.body.open_after", "value", "Must be later than created_at")
    slots = b.get("slots")
    if not isinstance(slots, list) or not 1 <= len(slots) <= LETTER_MAX_SLOTS:
        issues.add("$.body.slots", "type", "Expected 1..%d slots" % LETTER_MAX_SLOTS)
    else:
        for i, slot in enumerate(slots):
            p = "$.body.slots[%d]" % i
            if not is_object(slot):
                issues.add(p, "type", "Expected object")
                continue
            if slot.get("type") == "key":
                issues.exact_keys(p, slot, ("type", "kem", "enc", "wrapped"))
                if slot.get("kem") != "x-wing":
                    issues.add(p + ".kem", "value", "Unsupported KEM")
                _b64_length(issues, p + ".enc", slot.get("enc"), lambda n: n == XWING_CIPHERTEXT_BYTES, "an X-Wing ciphertext")
            elif slot.get("type") == "code":
                issues.exact_keys(p, slot, ("type", "kdf", "salt", "wrapped"))
                if slot.get("kdf") != "hkdf-sha256":
                    issues.add(p + ".kdf", "value", "Unsupported KDF")
                _b64_length(issues, p + ".salt", slot.get("salt"), lambda n: n == LETTER_SALT_BYTES, "a salt")
            else:
                issues.add(p + ".type", "value", "Unknown slot type")
                continue
            _b64_length(issues, p + ".wrapped", slot.get("wrapped"), lambda n: n == LETTER_WRAPPED_BYTES, "a wrapped key")
    _b64_length(issues, "$.body.payload", b.get("payload"), lambda n: n - 40 in LETTER_SIZE_CLASSES, "a padded payload")



# -----------------------------------------------------------------------------
# 4c. Transient messaging kinds (HMP-2.md Sections 3.7, 4.9, 4.10, HIP-0003)
# -----------------------------------------------------------------------------
# Validity is structural; MLS itself is not parsed here.

MLS_SCHEME = "hmp-mls-1"
KEY_PACKAGE_ROLES = ("bot", "person")
MAX_KEY_PACKAGE_BYTES = 16384
MAX_MLS_PAYLOAD_BYTES = 16384
MAX_MLS_PARTS = 64
MAX_KEY_PACKAGE_RELAYS = 5
MAX_KEY_PACKAGE_DAYS = 90
MAX_MESSAGE_DAYS = 30


def welcome_mailbox(key_package_ref):
    return domain_hash(SEP_MAILBOX, key_package_ref).hex()


def _check_expiry(issues, expires_at, created_at, max_days):
    if not is_rfc3339_utc(expires_at):
        issues.add("$.body.expires_at", "format", "Expected RFC 3339 UTC timestamp")
        return
    if not is_rfc3339_utc(created_at):
        return
    span = _epoch_seconds(expires_at) - _epoch_seconds(created_at)
    if span <= 0:
        issues.add("$.body.expires_at", "value", "Must be later than created_at")
    elif span > max_days * 86400:
        issues.add("$.body.expires_at", "value", "Must be at most %d days after created_at" % max_days)


def _check_key_package(issues, b, created_at, network):
    issues.exact_keys("$.body", b, ("scheme", "cipher_suite", "key_package", "role", "relays", "expires_at"))
    if b.get("scheme") != MLS_SCHEME:
        issues.add("$.body.scheme", "value", "Unsupported messaging scheme")
    if not is_int_in(b.get("cipher_suite"), 1, 65535):
        issues.add("$.body.cipher_suite", "value", "Expected an integer 1..65535")
    _b64_length(issues, "$.body.key_package", b.get("key_package"), lambda n: 1 <= n <= MAX_KEY_PACKAGE_BYTES, "a KeyPackage")
    if not (isinstance(b.get("role"), str) and b.get("role") in KEY_PACKAGE_ROLES):
        issues.add("$.body.role", "value", "Expected person or bot")
    relays = b.get("relays")
    if not isinstance(relays, list) or not 1 <= len(relays) <= MAX_KEY_PACKAGE_RELAYS:
        issues.add("$.body.relays", "type", "Expected 1..5 relay URLs")
    else:
        for i, u in enumerate(relays):
            if not is_endpoint(u, network):
                issues.add("$.body.relays[%d]" % i, "format", "Invalid relay URL")
        hashable = [json.dumps(u, sort_keys=True) for u in relays]
        if len(set(hashable)) != len(hashable):
            issues.add("$.body.relays", "duplicate", "Relays must be distinct")
    _check_expiry(issues, b.get("expires_at"), created_at, MAX_KEY_PACKAGE_DAYS)


def _check_mls_message(issues, b, created_at):
    issues.exact_keys("$.body", b, ("scheme", "mailbox", "payload", "part", "expires_at"))
    if b.get("scheme") != MLS_SCHEME:
        issues.add("$.body.scheme", "value", "Unsupported messaging scheme")
    if not is_sha256_hex(b.get("mailbox")):
        issues.add("$.body.mailbox", "format", "Expected 64 lowercase hex characters")
    _b64_length(issues, "$.body.payload", b.get("payload"), lambda n: 1 <= n <= MAX_MLS_PAYLOAD_BYTES, "an MLS message")
    part = b.get("part")
    if part is not None:
        if not is_object(part):
            issues.add("$.body.part", "type", "Expected null or { of, index, count }")
        else:
            issues.exact_keys("$.body.part", part, ("of", "index", "count"))
            if not is_sha256_hex(part.get("of")):
                issues.add("$.body.part.of", "format", "Expected 64 lowercase hex characters")
            if not is_int_in(part.get("count"), 2, MAX_MLS_PARTS):
                issues.add("$.body.part.count", "value", "Expected an integer 2..64")
            if not is_int_in(part.get("index"), 0, MAX_MLS_PARTS - 1):
                issues.add("$.body.part.index", "value", "Expected an integer 0..63")
            elif is_int(part.get("count")) and part["index"] >= part["count"]:
                issues.add("$.body.part.index", "value", "Must be less than count")
    _check_expiry(issues, b.get("expires_at"), created_at, MAX_MESSAGE_DAYS)


def _letter_content_issues(c):
    issues = _Issues()
    if not is_object(c):
        issues.add("$", "type", "Expected object")
        return issues.items
    issues.exact_keys("$", c, ("to", "from", "body", "language", "written_at"))
    _check_text(issues, "$.to", c.get("to"), 1, 120, False)
    if c.get("from") is not None:
        _check_text(issues, "$.from", c.get("from"), 1, 120, False)
    _check_text(issues, "$.body", c.get("body"), 1, 10000, True, 30000)
    lang = c.get("language")
    if not isinstance(lang, str) or len(lang) > 35 or RE_LANGUAGE.fullmatch(lang) is None:
        issues.add("$.language", "format", "Expected BCP 47 language tag")
    if not is_rfc3339_utc(c.get("written_at")):
        issues.add("$.written_at", "format", "Expected RFC 3339 UTC timestamp")
    return issues.items

def validate_event_shape(value):
    issues = _Issues()
    if not is_object(value):
        issues.add("$", "type", "Expected object")
        return issues.items
    issues.exact_keys("$", value, EVENT_FIELDS)
    if value.get("protocol") != PROTOCOL:
        issues.add("$.protocol", "value", "Expected HMP")
    if not int_equals(value.get("version"), VERSION):
        issues.add("$.version", "value", "Expected version 2")
    network = value.get("network")
    if not isinstance(network, str) or RE_NETWORK_ID.fullmatch(network) is None:
        issues.add("$.network", "format", "Invalid network name")
    kind = value.get("kind")
    if not isinstance(kind, str) or kind not in KINDS:
        issues.add("$.kind", "value", "Unknown kind")
    if kind == "mls_message":
        if not is_ed25519_public_key(value.get("author")):
            issues.add("$.author", "format", "Invalid Ed25519 public key")
    elif not is_public_key(value.get("author")):
        issues.add("$.author", "format", "Invalid composite public key")
    if not is_rfc3339_utc(value.get("created_at")):
        issues.add("$.created_at", "format", "Expected RFC 3339 UTC timestamp")
    nonce = value.get("nonce")
    if not isinstance(nonce, str) or RE_NONCE.fullmatch(nonce) is None:
        issues.add("$.nonce", "format", "Nonce must be 32 lowercase hex characters")
    if not is_int_in(value.get("difficulty"), 0, MAX_DIFFICULTY):
        issues.add("$.difficulty", "value", "Expected an integer 0..64")
    if value.get("prev") is not None and not is_sha256_hex(value.get("prev")):
        issues.add("$.prev", "format", "Expected event identifier or null")
    body = value.get("body")
    if not is_object(body):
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
    elif kind == "letter":
        _check_letter(issues, body, value.get("created_at"))
        if value.get("prev") is not None:
            issues.add("$.prev", "value", "Letters are never linked to other events")
    elif kind == "key_package":
        _check_key_package(issues, body, value.get("created_at"), network)
        if value.get("prev") is not None:
            issues.add("$.prev", "value", "Key packages are never linked to other events")
    elif kind == "mls_message":
        _check_mls_message(issues, body, value.get("created_at"))
        if value.get("prev") is not None:
            issues.add("$.prev", "value", "Messages are never linked to other events")
    return issues.items


def verify_signed_event(signed, expected_network=None):
    """Returns (id or None, list of issues). The event is valid when the list is empty. Never raises."""
    issues = _Issues()
    if not is_object(signed):
        issues.add("$", "type", "Expected { event, sig }")
        return None, issues.items
    issues.exact_keys("$envelope", signed, ("event", "sig"))
    shape = validate_event_shape(signed.get("event"))
    issues.items.extend(shape)
    sig = signed.get("sig")
    event_value = signed.get("event")
    sig_pattern = RE_ED25519_SIGNATURE if is_object(event_value) and event_value.get("kind") == "mls_message" else RE_SIGNATURE
    if not isinstance(sig, str) or sig_pattern.fullmatch(sig) is None:
        issues.add("$envelope.sig", "format", "Expected base64url signature")
    if issues.items:
        return None, issues.items
    event = signed["event"]
    try:
        limit = {"filter_list": MAX_FILTER_LIST_EVENT_BYTES, "letter": MAX_LETTER_EVENT_BYTES, "key_package": MAX_KEY_PACKAGE_EVENT_BYTES}.get(event["kind"], MAX_EVENT_BYTES)
        if len(canonical_bytes(event)) > limit:
            issues.add("$", "size", "Event too large")
            return None, issues.items
        event_id = compute_event_id(event)
    except HmpError:
        issues.add("$", "encoding", "Event cannot be canonicalized")
        return None, issues.items
    if expected_network is not None and event["network"] != expected_network:
        issues.add("$.network", "network_mismatch", "Event belongs to another network")
    if leading_zero_bits(event_id) < event["difficulty"]:
        issues.add("$.difficulty", "difficulty", "Identifier does not meet the stated difficulty")
    if not verify_domain(event["author"], sig, SEP_EVENT_SIG, from_hex(event_id, 32)):
        issues.add("$envelope.sig", "signature", "Signature does not verify")
    return event_id, issues.items


# =============================================================================
# 5. Sets, manifests, timestamps (HMP-2.md Sections 4.4, 5, 7)
# =============================================================================

def is_sorted_id_set(ids):
    return isinstance(ids, list) and all(is_sha256_hex(i) for i in ids) and strictly_ascending(ids)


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
    return lines if all(is_sha256_hex(x) for x in lines) else None


def check_manifest_list(body, ids):
    if not is_sorted_id_set(ids):
        return ["manifest_unsorted"]
    out = []
    if len(ids) != body["count"]:
        out.append("manifest_count_mismatch")
    if merkle_root(ids) != body["merkle_root"]:
        out.append("manifest_root_mismatch")
    return out


def in_scope(event, event_id, scope):
    return event["kind"] in scope["kinds"] and segment_of(event_id, scope["segment_bits"]) == scope["segment"]


def is_timestamp_commitment(value):
    return (is_object(value)
            and set(value) == {"protocol", "version", "type", "network", "count", "merkle_root"}
            and value["protocol"] == PROTOCOL and int_equals(value["version"], VERSION)
            and value["type"] == "timestamp_commitment"
            and isinstance(value["network"], str) and RE_NETWORK_ID.fullmatch(value["network"]) is not None
            and is_int_in(value["count"], 1, MAX_SAFE_INTEGER)
            and is_sha256_hex(value["merkle_root"]))


def timestamp_digest(commitment):
    """SHA256("HMP:TIMESTAMP:2" || 0x00 || JCS(commitment)), the digest attested by OpenTimestamps."""
    return domain_hash(SEP_TIMESTAMP, canonical_bytes(commitment)).hex()


def verify_timestamp_proof_structure(value):
    """HMP part of a timestamp proof. Returns the digest to check with OpenTimestamps, or None."""
    if not is_object(value) or set(value) != {"protocol", "version", "type", "id", "commitment", "inclusion_proof", "ots"}:
        return None
    if value["protocol"] != PROTOCOL or not int_equals(value["version"], VERSION) or value["type"] != "timestamp_proof":
        return None
    if not is_sha256_hex(value["id"]) or not is_timestamp_commitment(value["commitment"]):
        return None
    ots = value["ots"]
    if not isinstance(ots, str) or not ots or len(ots) % 4 != 0 or RE_BASE64.fullmatch(ots) is None:
        return None
    p = value["inclusion_proof"]
    if not is_object(p) or set(p) != {"leaf_index", "tree_size", "path"}:
        return None
    if not int_equals(p["tree_size"], value["commitment"]["count"]):
        return None
    if not verify_inclusion(value["id"], p, value["commitment"]["merkle_root"]):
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
        value = parse_strict_json_bytes(data)
        return value, canonical_bytes(value) == data
    except HmpError:
        return None


def is_archive_info(value):
    return (is_object(value) and set(value) == {"protocol", "version", "type", "network"}
            and value["protocol"] == PROTOCOL and int_equals(value["version"], VERSION)
            and value["type"] == "archive" and isinstance(value["network"], str)
            and RE_NETWORK_ID.fullmatch(value["network"]) is not None)


def is_tombstone(value):
    return (is_object(value) and set(value) == {"id", "reason", "by"} and is_sha256_hex(value["id"])
            and isinstance(value["reason"], str) and value["reason"] in TOMBSTONE_REASONS
            and (value["by"] is None or is_sha256_hex(value["by"])))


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
            if ids is None or not is_sorted_id_set(ids) or len(ids) != c["count"] or merkle_root(ids) != c["merkle_root"]:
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

class VectorRunner(BaseVectorRunner):
    def run_events(self):
        v = self.load("events.json")
        for c in v["valid"]:
            event_id, issues = verify_signed_event(c["signed"])
            self.check("event valid: " + c["name"], not issues and event_id == c["id"], json.dumps(issues)[:300])
            self.check("event canonical: " + c["name"], canonical_bytes(c["signed"]["event"]).decode("utf-8") == c["canonical"])
        for c in v["invalid"]:
            _id, issues = verify_signed_event(c["signed"])
            self.check("event invalid: " + c["name"], bool(issues))
        _id, issues = verify_signed_event(v["valid"][0]["signed"], "humanity")
        self.check("event of another network", bool(issues))

    def run_composite(self):
        v = self.load("composite.json")
        for key in v["keys"]:
            pub = from_base64url(key["public_key"])
            seed = from_base64url(key["secret_key"])
            # Python checks only the Ed25519 part of key derivation; ML-DSA key generation is not implemented here.
            ed_pub = pub[-32:]
            ed_seed = seed[-32:]
            self.check("key %s: Ed25519 component" % key["name"], ed25519_public_key_from_seed(ed_seed) == ed_pub)
            self.check("key %s: key_id" % key["name"], key_id_of(key["public_key"]) == key["key_id"])
            checker = is_public_key if key["name"] == "composite" else is_ed25519_public_key
            self.check("key %s: valid public key" % key["name"], checker(key["public_key"]))
        for c in v["cases"]:
            ok = verify_domain(c["public_key"], c["signature"], c["separator"], bytes.fromhex(c["data_hex"]))
            self.check("signature: " + c["name"], ok == c["valid"])

    def run_pow_segments(self):
        for c in self.load("pow.json")["cases"]:
            self.check("pow %s" % c["id"][:12], leading_zero_bits(c["id"]) == c["leading_zero_bits"])
        for c in self.load("segments.json")["cases"]:
            self.check("segment %s/%d" % (c["id"][:12], c["bits"]), segment_of(c["id"], c["bits"]) == c["segment"])

    def run_sets(self):
        v = self.load("sets.json")
        for n, c in enumerate(v["cases"]):
            self.check("set root #%d" % n, merkle_root(c["ids"]) == c["root"] and is_sorted_id_set(c["ids"]))
            self.check("set proofs #%d" % n, all(verify_inclusion(c["ids"][i], p, c["root"]) for i, p in enumerate(c["proofs"])))
        for c in v["invalid_lists"]:
            self.check("set invalid: " + c["reason"], not is_sorted_id_set(c["ids"]))

    def run_timestamps(self):
        v = self.load("timestamps.json")
        self.check("timestamp digest", timestamp_digest(v["commitment"]) == v["digest"])
        self.check("timestamp commitment root", merkle_root(v["ids"]) == v["commitment"]["merkle_root"])
        for n, p in enumerate(v["valid_proofs"]):
            self.check("timestamp proof #%d" % n, verify_timestamp_proof_structure(p) == v["digest"])
        for c in v["invalid_proofs"]:
            self.check("timestamp invalid: " + c["name"], verify_timestamp_proof_structure(c["proof"]) is None)

    def run_lineage(self):
        for c in self.load("lineage.json")["cases"]:
            tag = derive_lineage_tag(bytes.fromhex(c["secret_hex"]), c["network"], c["iterations"])
            self.check("lineage %s" % c["network"], tag == c["tag"])

    def run_messaging(self):
        v = self.load("messaging.json")
        for c in v["welcome_mailbox"]:
            self.check("welcome mailbox", welcome_mailbox(bytes.fromhex(c["key_package_ref"])) == c["mailbox"])
        for c in v["expired"]:
            expired = _epoch_seconds(c["expires_at"]) <= _epoch_seconds(c["now"])
            self.check("expiry at %s" % c["now"], expired == c["expired"])

    def run_letters(self):
        v = self.load("letters.json")
        for c in v["letter_key"]:
            k = derive_letter_key(bytes.fromhex(c["k_r"]), bytes.fromhex(c["k_t"]))
            self.check("letter key", k.hex() == c["k"])
        for c in v["code_keys"]:
            k = derive_code_key(c["code"], bytes.fromhex(c["salt"]))
            self.check("letter code key", k.hex() == c["key"])
        for c in v["codes"]:
            self.check("letter code %r" % c["input"], normalize_letter_code(c["input"]) == c["normalized"])
        for c in v["rounds"]:
            self.check("round %d time" % c["round"], time_of_round(c["round"]) == c["time"])
        for c in v["round_at_or_after"]:
            self.check("round at or after %s" % c["time"], round_at_or_after(c["time"]) == c["round"])
        for c in v["padding"]:
            self.check("padding of %d bytes" % (len(c["data"]) // 2), pad_letter_length(len(c["data"]) // 2) == c["padded_length"])
        for h in v["unpad_invalid"]:
            try:
                unpad_letter(bytes.fromhex(h))
                ok = False
            except HmpError:
                ok = True
            self.check("invalid padding rejected", ok)
        events = {c["id"]: c["signed"]["event"] for c in self.load("events.json")["valid"]}
        for c in v["opening"]:
            # Python checks what it can of an opened letter: the event exists and the content is a valid letter object.
            self.check("opened letter content is valid", c["event_id"] in events and not _letter_content_issues(c["content"]))
        if self.out is not None:
            self.out.write("SKIP  opening letters needs X-Wing, XChaCha20-Poly1305 and tlock (not in the standard library)\n")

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
            ("composite.json", self.run_composite),
            ("events.json", self.run_events),
            ("agreement.json", self.run_agreement),
            ("pow.json, segments.json", self.run_pow_segments),
            ("sets.json", self.run_sets),
            ("timestamps.json", self.run_timestamps),
            ("lineage.json", self.run_lineage),
            ("letters.json", self.run_letters),
            ("messaging.json", self.run_messaging),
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
        raise InputError("not a directory: %s" % args.directory)
    passed, failed = VectorRunner(args.directory, sys.stdout).run_all()
    sys.stdout.write("\n%d passed, %d failed\n" % (passed, failed))
    return EXIT_OK if failed == 0 else EXIT_INVALID


def cmd_event(args):
    try:
        with open(args.file, "rb") as handle:
            value = parse_strict_json_bytes(handle.read())
    except OSError as exc:
        raise InputError(str(exc))
    event_id, issues = verify_signed_event(value, args.network)
    json.dump({"valid": not issues, "id": event_id, "issues": issues}, sys.stdout, indent=2, ensure_ascii=False)
    sys.stdout.write("\n")
    return EXIT_OK if not issues else EXIT_INVALID


def cmd_archive(args):
    if not os.path.isdir(args.directory):
        raise InputError("not a directory: %s" % args.directory)
    report = verify_archive(read_tree(args.directory))
    json.dump(report, sys.stdout, indent=2, ensure_ascii=False)
    sys.stdout.write("\n")
    return EXIT_OK if report["ok"] else EXIT_INVALID


RECIPIENT_TEXT = {"next_generation": "the next generation", "all_future_generations": "all future generations"}


def cmd_read(args):
    """Prints the verified memories of an archive as plain text, oldest claimed date first. Needs nothing else."""
    if not os.path.isdir(args.directory):
        raise InputError("not a directory: %s" % args.directory)
    files = read_tree(args.directory)
    memories = []
    skipped = 0
    for path, data in files.items():
        if not RE_EVENT_PATH.fullmatch(path):
            continue
        try:
            value = parse_strict_json_bytes(data)
        except HmpError:
            skipped += 1
            continue
        event_id, issues = verify_signed_event(value)
        if issues or value["event"]["kind"] != "memory":
            skipped += issues and 1 or 0
            continue
        memories.append((value["event"]["created_at"], event_id, value["event"]))
    for created_at, event_id, event in sorted(memories):
        b = event["body"]
        to = RECIPIENT_TEXT.get(b["recipient"]["type"], "humanity in %s" % b["recipient"]["year"])
        who = b["display_name"] or "Anonymous"
        sys.stdout.write("=" * 72 + "\n")
        sys.stdout.write("To %s. From %s. Written %s (stated by the author). Language: %s.\n" % (to, who, created_at, b["language"]))
        sys.stdout.write("Identifier: %s\n\n" % event_id)
        sys.stdout.write(b["content"] + "\n")
        if b["context_note"]:
            sys.stdout.write("\n[Context] %s\n" % b["context_note"])
    sys.stdout.write("=" * 72 + "\n%d memories verified and shown; %d files did not verify and were skipped.\n" % (len(memories), skipped))
    return EXIT_OK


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
    p = sub.add_parser("read", help="print the verified memories of an archive as plain text")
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
    except SystemExit as exc:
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
