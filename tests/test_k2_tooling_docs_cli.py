"""Every Python command-line tool in scripts/ answers --help with its usage and exit 0, without
Playwright installed and without a server, a network or an API key."""

import subprocess
import sys
import unittest
from unittest.mock import patch

from helpers import ROOT, temp_dir
from test_k3_render_tools import run_main

SCRIPTS = ROOT / "scripts"

with patch.object(sys, "path", [str(SCRIPTS), *sys.path]):
    import camera_film
    import hud_shots
    import page_memory
    import screen_shots
    import startup_times


def run_cli(path, option):
    # Keep Playwright out of both render tools' help and error paths even if installed here.
    flags = ("-E", "-S") if path.name in ("render_looks.py", "render_profile.py") else ()
    return subprocess.run([sys.executable, *flags, path, option], cwd=ROOT, capture_output=True, text=True, timeout=60)


def python_clis():
    """The scripts/*.py files that run as commands (the browser checks need Playwright and a server)."""
    return sorted(
        path
        for path in SCRIPTS.glob("*.py")
        if not path.name.startswith("test_") and "__main__" in path.read_text(encoding="utf-8")
    )


class HelpTests(unittest.TestCase):
    def test_every_python_cli_prints_usage(self):
        clis = python_clis()
        names = [path.name for path in clis]
        for expected in ("build_demo.py", "build_results.py", "render_looks.py", "render_profile.py", "verify_jev.py"):
            self.assertIn(expected, names)
        for path in clis:
            with self.subTest(script=path.name):
                proc = run_cli(path, "--help")
                self.assertEqual(proc.returncode, 0, proc.stderr[-500:])
                self.assertIn("usage:", proc.stdout.lower())

    def test_every_python_cli_refuses_an_unknown_option(self):
        for path in python_clis():
            with self.subTest(script=path.name):
                proc = run_cli(path, "--no-such-option-k2")
                self.assertEqual(proc.returncode, 2, (proc.stdout + proc.stderr)[-500:])
                self.assertIn("usage:", proc.stderr.lower())


class CaptureOptionsTests(unittest.TestCase):
    def setUp(self):
        self.out = temp_dir(self)
        self.enterContext(patch.dict(sys.modules, {"playwright.sync_api": None}))

    def assert_rejected(self, tool, reason, *args):
        with self.subTest(tool=tool.__name__, args=args):
            code, output = run_main(tool, "--out", self.out, *args)
            self.assertEqual(code, 2, output)
            self.assertIn(reason, output)

    def test_film_checks_every_scene_and_step_before_starting_a_server(self):
        with patch.object(camera_film, "comparison_servers") as servers:
            for window in ("--from=20", "--from=-1", "--from=nan", "--to=inf"):
                self.assert_rejected(camera_film, "turn: --from", "--scene=turn", window)
            self.assert_rejected(camera_film, "turn: --from", "--scene=swerve,turn", "--from=20", "--trace")
            for step in ("0", "-1", "nan", "inf"):
                for trace in ((), ("--trace",)):
                    self.assert_rejected(camera_film, "--every must be", "--scene=turn", f"--every={step}", *trace)
            servers.assert_not_called()

    def test_every_requested_hud_state_must_exist(self):
        for before in ((), ("--only", "phone")):
            self.assert_rejected(hud_shots, "phnoe", *before, "--only", "phnoe")

    def test_a_duplicate_label_cannot_replace_the_first_measurement(self):
        for tool, case in ((page_memory, "calgary:high"), (startup_times, "calgary:high:drive:cold")):
            with patch.object(tool, "version_servers") as servers:
                self.assert_rejected(tool, "distinct", "--case", case, "--version=base=.", "--version=base=main")
                self.assert_rejected(tool, "distinct", "--case", case, "--case", case)
                servers.assert_not_called()
        self.assert_rejected(screen_shots, "NAME=PATH", "--page=demo")
        self.assert_rejected(screen_shots, "duplicate screen", "--page=demo=/tests", "--page=demo=/bench")


if __name__ == "__main__":
    unittest.main()
