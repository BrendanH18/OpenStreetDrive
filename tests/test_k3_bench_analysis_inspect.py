"""inspect_run.py --output, on committed runs."""

import gzip
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

from helpers import temp_dir
from test_inspect_run import CLI, ROOT

JEV = ROOT / "data/runs/20261203-233248-jev.json"
RULES = ROOT / "data/runs/20261127-090850-rules.json"


class InspectOutputTest(unittest.TestCase):
    def setUp(self):
        self.dir = temp_dir(self)

    def inspect(self, run, *args, code=0):
        command = [sys.executable, CLI, run, "--summary", *args]
        done = subprocess.run(command, cwd=ROOT, capture_output=True, text=True, check=False)
        self.assertEqual(done.returncode, code, done.stderr)
        return done

    def test_writes_what_it_would_print(self):
        printed = {run: self.inspect(run).stdout for run in (JEV, RULES)}
        self.assertNotEqual(printed[JEV], printed[RULES])
        for name, read in (
            ("out.json", Path.read_bytes),
            ("out.json.gz", lambda path: gzip.decompress(path.read_bytes())),
        ):
            target = self.dir / name
            for run, expected in printed.items():
                with self.subTest(target=name, run=run.name):
                    self.assertEqual(self.inspect(run, "--output", target).stdout, "")
                    self.assertEqual(read(target).decode(), expected)

    def test_never_replaces_a_saved_report(self):
        other = self.dir / "other.json"
        shutil.copy(RULES, other)
        packed = self.dir / "packed.json.gz"
        packed.write_bytes(gzip.compress(other.read_bytes()))
        mine = self.dir / "mine.json"
        shutil.copy(JEV, mine)
        for target in (other, packed, mine):
            saved = target.read_bytes()
            done = self.inspect(mine, "--output", target, code=2)
            self.assertIn("would overwrite a saved report", done.stderr)
            self.assertEqual(target.read_bytes(), saved)


if __name__ == "__main__":
    unittest.main()
