"""Shared fakes and fixtures for the offline tests. No API key, no network."""

from __future__ import annotations

import contextlib
import io
import json
import math
import sys
import tempfile
from copy import deepcopy
from functools import lru_cache
from http.client import HTTPConnection
from pathlib import Path
from threading import Thread
from unittest import addModuleCleanup

# The repository root, for tests that run or read its files.
ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from jev.client import JevResult  # noqa: E402
from jev.config import Settings  # noqa: E402
from jev.osm.pack import synthetic_osm as synthetic_osm  # noqa: E402
from jev.osm.pack import synthetic_pack as synthetic_pack  # noqa: E402
from jev.osm.parse import OsmData  # noqa: E402


def temp_dir(test=None) -> Path:
    directory = tempfile.TemporaryDirectory()
    cleanup = test.addCleanup if test is not None else addModuleCleanup
    cleanup(directory.cleanup)
    return Path(directory.name)


def model_settings():
    """Keep offline clients and registry reloads away from the checkout's settings and endpoint files."""
    root = temp_dir()
    return Settings(
        {"JEV_FSD_LLM_ENDPOINTS": str(root / "llm.json"), "JEV_FSD_DECISION_ENDPOINTS": str(root / "decision.json")},
        env_file=root / ".env",
    )


def run(main, *args):
    out, err = io.StringIO(), io.StringIO()
    with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
        try:
            code = main([*args])
        except SystemExit as exit_error:
            code = exit_error.code
    return code, out.getvalue(), err.getvalue()


def run_json(main, *args):
    code, out, err = run(main, *args)
    return code, json.loads(out) if out else None, err


def quiet_handler():
    import server

    class QuietHandler(server.Handler):
        def log_message(self, _fmt, *_args):
            pass

    return QuietHandler


def start_test_server(test):
    import server

    httpd = server.LocalServer(("127.0.0.1", 0), quiet_handler())
    thread = Thread(target=httpd.serve_forever, kwargs={"poll_interval": 0.01})
    thread.start()
    test.addCleanup(thread.join)
    test.addCleanup(httpd.server_close)
    test.addCleanup(httpd.shutdown)
    return httpd


class LoopbackClient:
    request_timeout = 3

    def request(self, method, path, body=None, headers=None):
        conn = HTTPConnection("127.0.0.1", self.httpd.server_port, timeout=self.request_timeout)
        with contextlib.closing(conn):
            conn.request(method, path, body=body, headers=headers or {})
            response = conn.getresponse()
            return response.status, dict(response.getheaders()), response.read()

    def get(self, path):
        return self.request("GET", path)


def fake_answers(questions, picks=None):
    """API-shaped answers. `picks` maps question id -> choice key, noul float, or score float."""
    picks = {} if picks is None else picks
    out = {}
    for qid, q in questions.items():
        pick = picks.get(qid)
        if q["type"] == "choice":
            keys = list(q["criteria"])
            if not keys:
                raise ValueError(f"Fake choice {qid!r} needs criteria")
            chosen = pick if pick is not None else keys[-1]
            if chosen not in keys:
                raise ValueError(f"Fake pick {chosen!r} is not a choice for {qid!r}")
            rest = 0.05 / max(1, len(keys) - 1)
            confidence = 1.0 if len(keys) == 1 else 0.95
            probs = {k: confidence if k == chosen else rest for k in keys}
            out[qid] = {"type": "choice", "choice": chosen, "probabilities": probs, "confidence": 0.9}
        elif q["type"] == "score":
            n = len(q["criteria"])
            if not n:
                raise ValueError(f"Fake score {qid!r} needs criteria")
            out[qid] = {
                "type": "score",
                "score": pick if pick is not None else 0.0,
                "legend": {str(i): c for i, c in enumerate(q["criteria"])},
                "probabilities": {str(i): 1 / n for i in range(n)},
                "confidence": 0.8,
            }
        elif q["type"] == "noul":
            out[qid] = {"type": "noul", "noul": pick if pick is not None else 0.02}
        else:
            raise ValueError(f"Unsupported fake question type {q['type']!r} for {qid!r}")
    return out


class FakeClient:
    """Stands in for JevClient. `picker(state, questions)` returns the picks for that request."""

    def __init__(self, picker=None, input_tokens=800):
        self.picker = (lambda state, questions: {}) if picker is None else picker
        self.input_tokens = input_tokens
        self.calls = []
        self.model = "jev-fake"
        self.configured = True

    def system_one(self, state, questions):
        self.calls.append(deepcopy((state, questions)))
        answers = fake_answers(questions, self.picker(state, questions))
        return JevResult(
            {"state": deepcopy(state), "model": self.model, "questions": deepcopy(questions)},
            {"model": self.model, "answers": answers, "usage": {"input_tokens": self.input_tokens}},
            12.0,
        )


@lru_cache(maxsize=1)
def _grid_pack():
    return synthetic_pack()


def grid_pack():
    """Return a private copy of the synthetic 4x4 grid pack."""
    return deepcopy(_grid_pack())


def street(eid="e0", frm="n1", to="n2", pts=((0, 0), (200, 0)), **extra):
    length = sum(math.dist(a, b) for a, b in zip(pts, pts[1:]))
    return {
        "id": eid,
        "from": frm,
        "to": to,
        "pts": [list(p) for p in pts],
        "length": length,
        "lanes": 1,
        "lane_width": 3.3,
        "oneway": False,
        "name": "Test Street",
        "asphalt": [-5.5, 5.5],
        **extra,
    }


def osm_from_ways(projection, ways, *, share_closing_node=False):
    """Build OSM ways from metre polylines and tags, optionally closing rings by node ID."""
    osm, nid = OsmData(), 100
    for wid, (pts, tags) in enumerate(ways, start=1):
        ids = []
        closed = share_closing_node and pts[0] == pts[-1]
        for x, y in pts[:-1] if closed else pts:
            lat, lon = projection.to_latlon(x, y)
            osm.add_node(nid, lat, lon)
            ids.append(nid)
            nid += 1
        if closed:
            ids.append(ids[0])
        osm.add_way(wid, ids, tags)
    return osm


def write_osm(osm: OsmData, path: Path):
    lines = ['<?xml version="1.0"?><osm>']
    for nid, (lat, lon, tags) in osm.nodes.items():
        lines.append(
            '<node id="%d" lat="%.8f" lon="%.8f">%s</node>'
            % (nid, lat, lon, "".join('<tag k="%s" v="%s"/>' % kv for kv in tags.items()))
        )
    for w in osm.ways:
        lines.append(
            '<way id="%d">%s%s</way>'
            % (
                w["id"],
                "".join('<nd ref="%d"/>' % n for n in w["nodes"]),
                "".join('<tag k="%s" v="%s"/>' % kv for kv in w["tags"].items()),
            )
        )
    for r in osm.relations:
        lines.append(
            '<relation id="%d">%s%s</relation>'
            % (
                r["id"],
                "".join('<member type="%s" ref="%d" role="%s"/>' % m for m in r["members"]),
                "".join('<tag k="%s" v="%s"/>' % kv for kv in r["tags"].items()),
            )
        )
    lines.append("</osm>")
    path.write_text("".join(lines))


@contextlib.contextmanager
def cached_layer(test, osm, bbox, build, load, path, version_key, version):
    """Build only from cached XML, then check the reload and on-disk version after the layer assertions."""
    from jev.osm import fetch
    from jev.osm.pack import pack_from_osm

    pack = pack_from_osm(osm, bbox)
    with tempfile.TemporaryDirectory() as directory:
        maps = Path(directory)
        test.assertIsNone(build(bbox, maps, pack))
        test.assertFalse(path(maps, bbox).exists())
        write_osm(osm, fetch.cache_path(maps, bbox))
        built = build(bbox, maps, pack)
        yield built
        test.assertEqual(load(bbox, maps), built)
        test.assertEqual(json.loads(path(maps, bbox).read_text())[version_key], version)
