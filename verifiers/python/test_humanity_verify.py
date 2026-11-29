# SPDX-License-Identifier: Apache-2.0
"""
Tests for humanity_verify.py (standard library unittest only).

Run from the repository root:
    python3 -I -m unittest discover -s verifiers/python
"""

import copy
import io
import json
import os
import shutil
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import humanity_verify as hv  # noqa: E402

VECTORS = os.path.normpath(os.path.join(HERE, "..", "..", "tests", "protocol-vectors"))
ARCHIVE = os.path.join(VECTORS, "archive")


def load(relative):
    return hv.load_json_file(os.path.join(VECTORS, relative))


def archive_blocks():
    d = os.path.join(ARCHIVE, "blocks")
    return [hv.load_json_file(os.path.join(d, f)) for f in sorted(os.listdir(d))]


def run_chain(blocks):
    v = hv.ChainVerifier(load("archive/genesis.json"), load("archive/governance.json"))
    for b in blocks:
        v.verify_next(b)
    return v.finish()


def issue_codes(report):
    return {(i["height"], i["code"]) for i in report["issues"]}


class TestPublishedVectors(unittest.TestCase):
    def test_all_vectors_pass(self):
        runner = hv.VectorRunner(VECTORS)
        passed, failed = runner.run_all()
        failures = [(n, d) for n, ok, d in runner.results if not ok]
        self.assertEqual(failures, [])
        self.assertEqual(failed, 0)
        self.assertGreater(passed, 200)


class TestStrictJson(unittest.TestCase):
    def assertRejected(self, text):
        with self.assertRaises(hv.HmpError):
            hv.parse_strict_json(text)

    def test_rejections(self):
        for text in [
            '{"a":1,"a":2}',            # duplicate key
            '{"a":1.0}',                # fraction
            '{"a":1E2}',                # exponent
            '{"a":-0}',                 # negative zero
            '{"a":9007199254740992}',   # 2^53
            '{"a":-9007199254740992}',
            '{"a":NaN}',
            '{"a":Infinity}',
            '"\\udc00"',                # lone low surrogate
            '"\\ud800x"',               # high surrogate followed by a non-surrogate
            '{"\\ud800":1}',            # surrogate in a key
            '{"a":1}{}',                # trailing data
            '"tab\there"',              # unescaped control character
            '[' * 70 + ']' * 70,        # excessive depth
        ]:
            with self.subTest(text=text):
                self.assertRejected(text)

    def test_paired_surrogate_escape_is_accepted(self):
        self.assertEqual(hv.parse_strict_json('"\\ud83d\\ude00"'), "\U0001F600")

    def test_bom_and_invalid_utf8_rejected(self):
        with self.assertRaises(hv.HmpError):
            hv.parse_strict_json_bytes(b'\xef\xbb\xbf{"a":1}')
        with self.assertRaises(hv.HmpError):
            hv.parse_strict_json_bytes(b'"\xff"')
        with self.assertRaises(hv.HmpError):
            hv.parse_strict_json_bytes(b'"\xed\xa0\x80"')  # UTF-8 encoded surrogate


class TestCanonicalJson(unittest.TestCase):
    def test_utf16_key_order(self):
        # U+FFFF sorts AFTER U+1F600 in UTF-16 (0xD83D < 0xFFFF), unlike code point order.
        self.assertEqual(hv.canonicalize({"￿": 1, "\U0001F600": 2}), '{"\U0001F600":2,"￿":1}')

    def test_escaping(self):
        self.assertEqual(hv.canonicalize("\u007f /\u001f\u000b"), '"\u007f /\\u001f\\u000b"')

    def test_booleans_are_not_numbers(self):
        self.assertEqual(hv.canonicalize([True, 1, False, 0]), "[true,1,false,0]")


class TestEncodings(unittest.TestCase):
    def test_base64url_strict(self):
        self.assertEqual(hv.from_base64url("AA"), b"\x00")
        for bad in ["AB", "AA==", "A", "AA+/", "AA A"]:  # "AB" has non-zero trailing bits
            with self.subTest(bad=bad), self.assertRaises(hv.HmpError):
                hv.from_base64url(bad)
        self.assertEqual(hv.to_base64url(b"\xfb\xff"), "-_8")

    def test_hex_strict(self):
        with self.assertRaises(hv.HmpError):
            hv.from_hex("AB")
        with self.assertRaises(hv.HmpError):
            hv.from_hex("abc")


class TestEd25519(unittest.TestCase):
    def setUp(self):
        case = load("signatures.json")["cases"][0]
        self.pub = hv.from_base64url(case["public_key"], 32)
        self.sig = hv.from_base64url(case["signature"], 64)
        self.msg = hv.domain_input(case["separator"], hv.from_hex(case["data_hex"]))

    def test_valid(self):
        self.assertTrue(hv.ed25519_verify(self.pub, self.msg, self.sig))

    def test_rfc8032_test_vector_1(self):
        # RFC 8032 Section 7.1, TEST 1 (empty message).
        pub = bytes.fromhex("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a")
        sig = bytes.fromhex("e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e06522490155"
                            "5fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b")
        self.assertTrue(hv.ed25519_verify(pub, b"", sig))
        seed = bytes.fromhex("9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60")
        self.assertEqual(hv.ed25519_public_key_from_seed(seed), pub)

    def test_non_canonical_s_rejected(self):
        s = int.from_bytes(self.sig[32:], "little") + hv.ED_L
        self.assertLess(s, 2 ** 256)
        malleated = self.sig[:32] + s.to_bytes(32, "little")
        self.assertFalse(hv.ed25519_verify(self.pub, self.msg, malleated))

    def test_flipped_bit_rejected(self):
        bad = bytearray(self.sig)
        bad[5] ^= 1
        self.assertFalse(hv.ed25519_verify(self.pub, self.msg, bytes(bad)))
        self.assertFalse(hv.ed25519_verify(self.pub, self.msg + b"x", self.sig))

    def test_non_canonical_and_small_order_keys(self):
        identity = (1).to_bytes(32, "little")
        self.assertFalse(hv.ed25519_is_valid_public_key(identity))          # small order
        non_canonical = (hv.ED_P + 1).to_bytes(32, "little")                 # y >= p
        self.assertIsNone(hv._point_decompress(non_canonical))
        negative_zero = (1 | (1 << 255)).to_bytes(32, "little")             # x = 0 with sign bit
        self.assertIsNone(hv._point_decompress(negative_zero))
        self.assertFalse(hv.is_public_key(hv.to_base64url(identity)))
        self.assertTrue(hv.ed25519_is_valid_public_key(self.pub))


class TestPayload(unittest.TestCase):
    def setUp(self):
        self.payload = load("messages.json")["cases"][0]["payload"]

    def codes(self, mutate):
        p = copy.deepcopy(self.payload)
        mutate(p)
        return {(i["path"], i["code"]) for i in hv.validate_message_payload(p)}

    def test_valid(self):
        self.assertEqual(hv.validate_message_payload(self.payload), [])

    def test_rules(self):
        cases = [
            (lambda p: p.update(version=True), ("$.version", "value")),
            (lambda p: p.update(network_id="humanity-test\n"), ("$.network_id", "format")),
            (lambda p: p.update(created_at="2026-02-30T00:00:00Z"), ("$.created_at", "format")),
            (lambda p: p.update(created_at="2026-11-29T24:00:00Z"), ("$.created_at", "format")),
            (lambda p: p.update(content=p["content"] + "﻿"), ("$.content", "untrimmed")),
            (lambda p: p.update(content=p["content"] + "\u0007 ok"), ("$.content", "forbidden_character")),
            (lambda p: p.update(content="x" * 2001), ("$.content", "too_long")),
            (lambda p: p.update(content="é" * 1999 + "\U0001F600" * 1), ()),
            (lambda p: p["origin"].update(country="ru"), ("$.origin.country", "format")),
            (lambda p: p["origin"].update(region="a b"), ("$.origin.region", "forbidden_character")),
            (lambda p: p["author"].update(display_name="Name"), ("$.author.display_name", "value")),
            (lambda p: p["recipient"].update(year=2026), ("$.recipient.year", "value")),
            (lambda p: p["recipient"].update(type="next_generation"), ("$.recipient.year", "value")),
            (lambda p: p.update(language="e1"), ("$.language", "format")),
            (lambda p: p.update(nonce=p["nonce"].upper()), ("$.nonce", "format")),
            (lambda p: p.pop("context_note"), ("$.context_note", "missing_field")),
            (lambda p: p.update(author_key={"algorithm": "ed25519", "public_key": hv.to_base64url((1).to_bytes(32, "little"))}),
             ("$.author_key.public_key", "format")),
        ]
        for mutate, expected in cases:
            with self.subTest(expected=expected):
                got = self.codes(mutate)
                if expected:
                    self.assertIn(expected, got)
                else:
                    self.assertEqual(got, set())

    def test_content_byte_limit(self):
        # 2000 four-byte characters are 8000 bytes, so the 8192-byte rule can never be reached by a
        # payload that obeys the 2000 code point rule. Check the byte rule itself directly.
        self.assertEqual(self.codes(lambda p: p.update(content="\U0001F600" * 2000)), set())
        issues = hv._Issues()
        hv._check_text(issues, "$.x", "\U0001F600" * 30, 1, 1000, multiline=True, max_bytes=100)
        self.assertEqual([i["code"] for i in issues.items], ["too_large"])


class TestArchive(unittest.TestCase):
    def test_missing_block_is_height_gap(self):
        blocks = archive_blocks()
        report = run_chain([blocks[0], blocks[2]])
        self.assertFalse(report["ok"])
        self.assertIn((3, "height_gap"), issue_codes(report))
        self.assertIn((3, "chain_break"), issue_codes(report))
        self.assertIn((3, "sequence_gap"), issue_codes(report))

    def test_block_in_wrong_epoch(self):
        blocks = archive_blocks()
        b = copy.deepcopy(blocks[2])
        b["header"]["epoch"] = 1
        report = run_chain([blocks[0], blocks[1], b])
        self.assertIn((3, "epoch_mismatch"), issue_codes(report))

    def test_malformed_tombstone(self):
        blocks = archive_blocks()
        redacted = load("archive/redacted-block-000000000002.json")
        for e in redacted["body"]["entries"]:
            if hv.is_tombstone(e):
                e["entry_digest"] = "zz"
        report = run_chain([blocks[0], redacted, blocks[2]])
        self.assertIn((2, "tombstone_shape"), issue_codes(report))

    def test_tombstone_with_wrong_digest_breaks_body_hash(self):
        blocks = archive_blocks()
        redacted = load("archive/redacted-block-000000000002.json")
        for e in redacted["body"]["entries"]:
            if hv.is_tombstone(e):
                e["entry_digest"] = "0" * 64
        report = run_chain([blocks[0], redacted, blocks[2]])
        self.assertIn((2, "body_hash_mismatch"), issue_codes(report))

    def test_governance_tampering_detected(self):
        governance = load("archive/governance.json")
        governance[0]["transition"]["reason"] = "Something else"
        with self.assertRaises(hv.GovernanceError):
            hv.replay_governance(load("archive/genesis.json"), governance)

    def test_governance_without_acceptance(self):
        governance = load("archive/governance.json")
        governance[0]["acceptance_signatures"] = []
        with self.assertRaises(hv.GovernanceError):
            hv.replay_governance(load("archive/genesis.json"), governance)

    def test_unreadable_block_file_reported(self):
        tmp = tempfile.mkdtemp()
        try:
            dest = os.path.join(tmp, "archive")
            shutil.copytree(ARCHIVE, dest)
            with open(os.path.join(dest, "blocks", "000000000002.json"), "w", encoding="utf-8") as f:
                f.write('{"header": 1.5}')
            report = hv.verify_archive_directory(dest)
            self.assertFalse(report["ok"])
            self.assertIn((2, "block_unreadable"), issue_codes(report))
        finally:
            shutil.rmtree(tmp)

    def test_nested_layout(self):
        # The PROTOCOL.md Section 12 layout gives the same result as the flat vector layout.
        tmp = tempfile.mkdtemp()
        try:
            os.makedirs(os.path.join(tmp, "genesis"))
            os.makedirs(os.path.join(tmp, "governance"))
            shutil.copy(os.path.join(ARCHIVE, "genesis.json"), os.path.join(tmp, "genesis", "genesis.json"))
            for cert in load("archive/governance.json"):
                d = os.path.join(tmp, "governance", str(cert["transition"]["to_epoch"]))
                os.makedirs(d)
                with open(os.path.join(d, "transition.json"), "w", encoding="utf-8") as f:
                    json.dump(cert, f, ensure_ascii=False)
            for b in archive_blocks():
                d = os.path.join(tmp, "blocks", "%012d" % b["header"]["height"], hv.compute_block_hash(b["header"]))
                os.makedirs(d)
                for part in ("header", "body", "certificate"):
                    with open(os.path.join(d, part + ".json"), "w", encoding="utf-8") as f:
                        json.dump(b[part], f, ensure_ascii=False)
            report = hv.verify_archive_directory(tmp, load("archive/expected.json")["genesis_hash"])
            self.assertTrue(report["ok"], report["issues"])
            self.assertEqual(report["messages"], 11)
        finally:
            shutil.rmtree(tmp)


class TestMerkle(unittest.TestCase):
    def test_overlong_path_rejected(self):
        case = load("merkle.json")["cases"][4]
        proof = dict(case["proofs"][0])
        proof["path"] = proof["path"] + ["0" * 64] * 65
        self.assertFalse(hv.verify_inclusion(case["ids"][0], proof, case["root"]))

    def test_wrong_tree_size_rejected(self):
        # Note: for some leaves (for example the first) RFC 9162 proofs stay valid under a
        # different tree_size, which is why PROTOCOL.md requires tree_size == message_count.
        case = load("merkle.json")["cases"][5]
        proof = dict(case["proofs"][4])
        proof["tree_size"] += 1
        self.assertFalse(hv.verify_inclusion(case["ids"][4], proof, case["root"]))


class TestLineage(unittest.TestCase):
    def test_bad_checksum(self):
        words = "abandon math mimic master filter design carbon crystal rookie group knife zoo"
        with self.assertRaises(hv.HmpError):
            hv.mnemonic_to_entropy(words)

    def test_case_and_spacing_insensitive(self):
        words = "  Abandon MATH mimic master filter design carbon crystal rookie group knife   young "
        self.assertEqual(hv.mnemonic_to_entropy(words).hex(), "00112233445566778899aabbccddeeff")


class TestCli(unittest.TestCase):
    def run_cli(self, argv):
        out, err = io.StringIO(), io.StringIO()
        old_out, old_err = sys.stdout, sys.stderr
        sys.stdout, sys.stderr = out, err
        try:
            code = hv.main(argv)
        finally:
            sys.stdout, sys.stderr = old_out, old_err
        return code, out.getvalue(), err.getvalue()

    def test_exit_codes(self):
        genesis_hash = load("archive/expected.json")["genesis_hash"]
        self.assertEqual(self.run_cli(["archive", ARCHIVE, "--genesis-hash", genesis_hash])[0], 0)
        self.assertEqual(self.run_cli(["archive", ARCHIVE, "--genesis-hash", "ab" * 32])[0], 1)
        self.assertEqual(self.run_cli(["archive", os.path.join(VECTORS, "missing")])[0], 2)
        self.assertEqual(self.run_cli(["certificate", os.path.join(VECTORS, "certificate.json"),
                                       "--genesis-hash", genesis_hash])[0], 0)
        self.assertEqual(self.run_cli(["certificate", os.path.join(VECTORS, "certificate.json"),
                                       "--genesis-hash", "ab" * 32])[0], 1)
        self.assertEqual(self.run_cli(["no-such-command"])[0], 2)
        code, out, _ = self.run_cli(["lineage-tag", "--network", "humanity-test",
                                     "--hex", "00112233445566778899aabbccddeeff", "--iterations", "1000"])
        self.assertEqual((code, out.strip()), (0, "ca46e1d357398f2aa94d8ba16e6114b509fcac430a6038fbe6813f7a29460770"))

    def test_read(self):
        code, out, _ = self.run_cli(["read", ARCHIVE])
        self.assertEqual(code, 0)
        self.assertIn("Хранитель", out)
        self.assertEqual(out.count("Message #"), 11)


if __name__ == "__main__":
    unittest.main()
