# SPDX-License-Identifier: Apache-2.0
"""
Tests for hmp2_verify.py (standard library unittest only).

Run from the repository root:
    python3 -I -m unittest discover -s verifiers/python
"""

import copy
import io
import json
import os
import sys
import tempfile
import unittest
from contextlib import redirect_stdout

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)

import hmp2_verify as h2  # noqa: E402
import humanity_verify as hv  # noqa: E402

VECTORS = os.path.normpath(os.path.join(HERE, "..", "..", "tests", "protocol-vectors", "v2"))


def load(name):
    return hv.load_json_file(os.path.join(VECTORS, name))


class VectorTests(unittest.TestCase):
    def test_all_vectors_pass(self):
        passed, failed = h2.VectorRunner(VECTORS).run_all()
        self.assertEqual(failed, 0)
        self.assertGreater(passed, 200)


class EventTests(unittest.TestCase):
    def setUp(self):
        self.valid = load("events.json")["valid"]

    def test_hostile_input_never_raises(self):
        for value in (None, 1, "x", [], {}, {"event": {}, "sig": ""}, {"event": {"body": []}, "sig": 1},
                      {"event": {"kind": {}, "body": {}}, "sig": "A" * 86}):
            event_id, issues = h2.verify_signed_event(value)
            self.assertIsNone(event_id)
            self.assertTrue(issues)

    def test_every_leaf_mutation_is_handled(self):
        """Replacing any single field with a value of another type must be rejected without an exception."""
        for case in self.valid:
            def walk(node, path):
                if isinstance(node, dict):
                    items = list(node.items())
                elif isinstance(node, list):
                    items = list(enumerate(node))
                else:
                    return
                for k, v in items:
                    yield path + [k]
                    yield from walk(v, path + [k])
            for path in walk(case["signed"]["event"], []):
                for replacement in (None, {}, [], -1, "\u0000"):
                    signed = copy.deepcopy(case["signed"])
                    target = signed["event"]
                    for k in path[:-1]:
                        target = target[k]
                    if target[path[-1]] == replacement:
                        continue
                    target[path[-1]] = replacement
                    _id, issues = h2.verify_signed_event(signed)
                    self.assertTrue(issues, "%s %s=%r accepted" % (case["name"], path, replacement))

    def test_network_binding(self):
        _id, issues = h2.verify_signed_event(self.valid[0]["signed"], "humanity-test")
        self.assertEqual(issues, [])
        _id, issues = h2.verify_signed_event(self.valid[0]["signed"], "humanity")
        self.assertEqual([i["code"] for i in issues], ["network_mismatch"])

    def test_leading_zero_bits_and_segments(self):
        self.assertEqual(h2.leading_zero_bits("00" * 32), 256)
        self.assertEqual(h2.leading_zero_bits("01" + "ff" * 31), 7)
        self.assertEqual(h2.segment_of("ab" * 32, 0), 0)
        with self.assertRaises(ValueError):
            h2.segment_of("ab" * 32, 17)


class CommandLineTests(unittest.TestCase):
    def run_cli(self, *argv):
        out = io.StringIO()
        with redirect_stdout(out):
            code = h2.main(list(argv))
        return code, out.getvalue()

    def test_event_command(self):
        with tempfile.TemporaryDirectory() as d:
            path = os.path.join(d, "event.json")
            with open(path, "w", encoding="utf-8") as f:
                json.dump(load("events.json")["valid"][0]["signed"], f)
            code, out = self.run_cli("event", path)
            self.assertEqual(code, 0)
            self.assertTrue(json.loads(out)["valid"])
            code, _ = self.run_cli("event", path, "--network", "humanity")
            self.assertEqual(code, 1)

    def test_archive_command(self):
        code, out = self.run_cli("archive", os.path.join(VECTORS, "archive"))
        self.assertEqual(code, 0)
        self.assertTrue(json.loads(out)["ok"])

    def test_usage_errors(self):
        code, _ = self.run_cli("archive", os.path.join(VECTORS, "does-not-exist"))
        self.assertEqual(code, 2)


if __name__ == "__main__":
    unittest.main()
