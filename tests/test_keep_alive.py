"""HTTP/1.1 keep-alive on the local server: which replies keep the connection, and how an idle one ends."""

from __future__ import annotations

import gzip
import http.client
import json
import socket
import threading
import time
import unittest
from contextlib import closing
from unittest.mock import patch

import helpers  # noqa: F401

import server
from test_backend_hardening import _QuietHandler, _start_test_server


def read_reply(stream, *, head=False):
    """One reply from a buffered socket file: (status, headers, body), framed by its Content-Length."""
    status = stream.readline()
    if not status:
        return None
    headers = {}
    while (line := stream.readline()) not in (b"\r\n", b""):
        name, _, value = line.decode("latin-1").partition(":")
        headers[name.strip().lower()] = value.strip()
    code = int(status.split()[1])
    length = 0 if head or code in (204, 304) else int(headers.get("content-length", 0))
    return code, headers, stream.read(length)


class KeepAliveTests(unittest.TestCase):
    def setUp(self):
        self.httpd = _start_test_server(self)
        self.port = self.httpd.server_port
        self.host = f"127.0.0.1:{self.port}"
        self.connections = self.enterContext(
            patch.object(self.httpd, "process_request", wraps=self.httpd.process_request)
        )

    def connection(self):
        return closing(http.client.HTTPConnection("127.0.0.1", self.port, timeout=3))

    def exchange(self, conn, method, path, headers=None, body=None):
        conn.request(method, path, body=body, headers=headers or {})
        response = conn.getresponse()
        return response, response.read()

    def raw(self, request):
        """Send raw bytes and read until the server closes the connection or 3 s pass."""
        with socket.create_connection(("127.0.0.1", self.port), timeout=3) as sock:
            sock.sendall(request)
            with sock.makefile("rb") as stream:
                return stream.read()

    def test_requests_share_one_connection(self):
        with self.connection() as conn:
            sockets = []
            for path in ("/api/health", "/js/common.js", "/", "/css/app.css", "/favicon.svg"):
                with self.subTest(path=path):
                    response, body = self.exchange(conn, "GET", path)
                    self.assertEqual(response.status, 200)
                    self.assertEqual(int(response.getheader("Content-Length")), len(body))
                    self.assertIsNone(response.getheader("Connection"))
                    self.assertEqual(response.getheader("Keep-Alive"), "timeout=%d" % server.KEEP_ALIVE_SECONDS)
                    sockets.append(conn.sock)
        self.assertIsNotNone(sockets[0])
        self.assertTrue(all(sock is sockets[0] for sock in sockets))
        self.assertEqual(self.connections.call_count, 1)

    def test_pipelined_requests_are_answered_in_order(self):
        request = f"GET /api/health HTTP/1.1\r\nHost: {self.host}\r\n\r\n"
        last = f"GET /js/common.js HTTP/1.1\r\nHost: {self.host}\r\nConnection: close\r\n\r\n"
        with socket.create_connection(("127.0.0.1", self.port), timeout=3) as sock:
            sock.sendall((request * 2 + last).encode())
            with sock.makefile("rb") as stream:
                replies = [read_reply(stream) for _ in range(3)]
                self.assertEqual(stream.read(), b"")
        self.assertEqual([code for code, _, _ in replies], [200, 200, 200])
        self.assertEqual(json.loads(replies[0][2])["ok"], True)
        self.assertEqual(replies[0][2], replies[1][2])
        self.assertEqual(replies[2][1]["connection"], "close")
        self.assertIn("javascript", replies[2][1]["content-type"])

    def test_head_reply_has_no_body_and_keeps_the_stream_in_step(self):
        request = (
            f"HEAD /js/common.js HTTP/1.1\r\nHost: {self.host}\r\n\r\n"
            f"HEAD / HTTP/1.1\r\nHost: {self.host}\r\n\r\n"
            f"GET /api/health HTTP/1.1\r\nHost: {self.host}\r\nConnection: close\r\n\r\n"
        ).encode()
        with socket.create_connection(("127.0.0.1", self.port), timeout=3) as sock:
            sock.sendall(request)
            with sock.makefile("rb") as stream:
                asset = read_reply(stream, head=True)
                page = read_reply(stream, head=True)
                health = read_reply(stream)
                self.assertEqual(stream.read(), b"")
        size = (server.STATIC / "js" / "common.js").stat().st_size
        self.assertEqual((asset[0], int(asset[1]["content-length"]), asset[2]), (200, size, b""))
        self.assertEqual(page[0], 200)
        self.assertGreater(int(page[1]["content-length"]), 0)
        self.assertEqual(health[0], 200)
        self.assertEqual(json.loads(health[2])["ok"], True)

    def test_not_modified_reply_reuses_the_connection(self):
        with self.connection() as conn:
            first, body = self.exchange(conn, "GET", "/js/common.js")
            sock = conn.sock
            etag = first.getheader("ETag")
            again, empty = self.exchange(conn, "GET", "/js/common.js", {"If-None-Match": etag})
            self.assertEqual((again.status, empty), (304, b""))
            self.assertIsNone(again.getheader("Content-Length"))
            dated, empty = self.exchange(
                conn, "GET", "/js/common.js", {"If-Modified-Since": first.getheader("Last-Modified")}
            )
            self.assertEqual((dated.status, empty), (304, b""))
            after, same = self.exchange(conn, "GET", "/js/common.js")
            self.assertEqual((after.status, same), (200, body))
            self.assertIs(conn.sock, sock)
        self.assertEqual(self.connections.call_count, 1)

    def test_revalidated_api_reply_reuses_the_connection(self):
        with self.connection() as conn:
            first, _ = self.exchange(conn, "GET", "/api/maps")
            sock = conn.sock
            again, empty = self.exchange(conn, "GET", "/api/maps", {"If-None-Match": first.getheader("ETag")})
            self.assertEqual((again.status, empty), (304, b""))
            self.assertEqual(self.exchange(conn, "GET", "/api/health")[0].status, 200)
            self.assertIs(conn.sock, sock)

    def test_error_reply_is_framed_and_keeps_the_connection(self):
        with self.connection() as conn:
            for path in ("/api/unknown", "/missing.js"):
                with self.subTest(path=path):
                    response, body = self.exchange(conn, "GET", path)
                    self.assertEqual(response.status, 404)
                    self.assertEqual(int(response.getheader("Content-Length")), len(body))
                    self.assertIn("error", json.loads(body))
                    self.assertIsNone(response.getheader("Connection"))
            options, empty = self.exchange(conn, "OPTIONS", "/api/health")
            self.assertEqual((options.status, empty), (204, b""))
            self.assertEqual(self.exchange(conn, "GET", "/api/health")[0].status, 200)
        self.assertEqual(self.connections.call_count, 1)

    def test_replies_that_leave_the_stream_unknown_close_it(self):
        token = server.SESSION_TOKEN
        cases = {
            "unread body": f"POST /unknown HTTP/1.1\r\nHost: {self.host}\r\nX-Jev-Token: {token}\r\n"
            "Content-Type: application/json\r\nContent-Length: 2\r\n\r\n{}",
            "body on a GET": f"GET /api/health HTTP/1.1\r\nHost: {self.host}\r\nContent-Length: 2\r\n\r\n{{}}",
            "refused before the body": f"POST /api/example HTTP/1.1\r\nHost: {self.host}\r\n"
            "Content-Type: application/json\r\nContent-Length: 2\r\n\r\n{}",
            "invalid target": f"GET //api/health HTTP/1.1\r\nHost: {self.host}\r\n\r\n",
            "chunked body": f"POST /api/example HTTP/1.1\r\nHost: {self.host}\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n",
            "unparsable request": "GET / HTTP/9.9\r\n\r\n",
        }
        follow = f"GET /api/health HTTP/1.1\r\nHost: {self.host}\r\n\r\n"
        with patch.dict(server.ROUTES, {("POST", "/api/example"): lambda body, query: {"ok": True}}):
            for name, request in cases.items():
                with self.subTest(name):
                    response = self.raw((request + follow).encode())
                    self.assertEqual(response.count(b"HTTP/1."), 1)
                    self.assertGreaterEqual(int(response.split(b" ", 2)[1]), 400)
                    self.assertIn(b"\r\nConnection: close\r\n", response)

    def test_server_error_closes_the_connection(self):
        def broken(_body, _query):
            raise RuntimeError("fixture")

        with patch.dict(server.ROUTES, {("GET", "/api/broken"): broken}), patch.object(server, "log"):
            with patch.object(server.traceback, "print_tb"), self.connection() as conn:
                response, body = self.exchange(conn, "GET", "/api/broken")
                self.assertEqual(response.status, 500)
                self.assertEqual(int(response.getheader("Content-Length")), len(body))
                self.assertEqual(response.getheader("Connection"), "close")
                self.assertIsNone(conn.sock)

    def test_body_read_to_its_end_keeps_the_connection(self):
        headers = {"X-Jev-Token": server.SESSION_TOKEN, "Content-Type": "application/json"}
        with patch.dict(server.ROUTES, {("POST", "/api/example"): lambda body, query: {"echo": body}}):
            with self.connection() as conn:
                response, body = self.exchange(conn, "POST", "/api/example", headers, b'{"a": 1}')
                self.assertEqual(json.loads(body), {"echo": {"a": 1}})
                sock = conn.sock
                bad, _ = self.exchange(conn, "POST", "/api/example", headers, b"{")
                self.assertEqual(bad.status, 400)
                self.assertEqual(self.exchange(conn, "GET", "/api/health")[0].status, 200)
                self.assertIs(conn.sock, sock)

    def test_gzip_reply_is_framed_by_its_compressed_length(self):
        payload = {"items": ["street %d" % n for n in range(2000)]}
        headers = {"Accept-Encoding": "gzip", "Sec-Fetch-Dest": "empty"}
        with patch.dict(server.ROUTES, {("GET", "/api/large"): lambda body, query: payload}):
            with self.connection() as conn:
                response, body = self.exchange(conn, "GET", "/api/large", headers)
                self.assertEqual(response.getheader("Content-Encoding"), "gzip")
                self.assertEqual(int(response.getheader("Content-Length")), len(body))
                self.assertEqual(json.loads(gzip.decompress(body)), payload)
                sock = conn.sock
                head, empty = self.exchange(conn, "HEAD", "/api/large", headers)
                self.assertEqual(head.getheader("Content-Length"), response.getheader("Content-Length"))
                self.assertEqual(empty, b"")
                self.assertEqual(self.exchange(conn, "GET", "/api/health")[0].status, 200)
                self.assertIs(conn.sock, sock)

    def test_idle_connection_closes_after_the_keep_alive_limit(self):
        request = f"GET /api/health HTTP/1.1\r\nHost: {self.host}\r\n\r\n".encode()
        with patch.object(server, "KEEP_ALIVE_SECONDS", 0.3), patch.object(server.Handler, "log_error") as logged:
            with socket.create_connection(("127.0.0.1", self.port), timeout=3) as sock:
                sock.sendall(request)
                with sock.makefile("rb") as stream:
                    self.assertEqual(read_reply(stream)[0], 200)
                    sock.sendall(request)  # (a second request inside the limit is still served)
                    self.assertEqual(read_reply(stream)[0], 200)
                    idle = time.monotonic()
                    self.assertEqual(stream.read(), b"")
                    waited = time.monotonic() - idle
        self.assertGreater(waited, 0.2)
        self.assertLess(waited, 2.5)
        logged.assert_not_called()

    def test_clients_that_ask_to_close_get_a_closed_connection(self):
        for request in (
            f"GET /api/health HTTP/1.0\r\nHost: {self.host}\r\n\r\n",
            f"GET /api/health HTTP/1.0\r\nHost: {self.host}\r\nConnection: keep-alive\r\n\r\n",
            f"GET /api/health HTTP/1.1\r\nHost: {self.host}\r\nConnection: close\r\n\r\n",
        ):
            with self.subTest(request=request.split("\r\n")[0]):
                response = self.raw((request + request).encode())
                self.assertEqual(response.count(b"HTTP/1."), 1)
                self.assertIn(b"\r\nConnection: close\r\n", response)

    def test_each_request_on_a_connection_starts_clean(self):
        # A rejected target after an API request must not reuse that request's path (Server-Timing
        # is sent only for /api replies) or count against it.
        request = (
            f"GET /api/health HTTP/1.1\r\nHost: {self.host}\r\n\r\n"
            f"GET //api/health HTTP/1.1\r\nHost: {self.host}\r\n\r\n"
        ).encode()
        with socket.create_connection(("127.0.0.1", self.port), timeout=3) as sock:
            sock.sendall(request)
            with sock.makefile("rb") as stream:
                first, second = read_reply(stream), read_reply(stream)
        self.assertIn("server-timing", first[1])
        self.assertEqual(second[0], 400)
        self.assertNotIn("server-timing", second[1])
        self.assertEqual(second[1]["connection"], "close")


class ShutdownTests(unittest.TestCase):
    def test_closing_the_server_does_not_wait_for_idle_connections(self):
        httpd = server.LocalServer(("127.0.0.1", 0), _QuietHandler)
        thread = threading.Thread(target=httpd.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
        thread.start()
        with closing(http.client.HTTPConnection("127.0.0.1", httpd.server_port, timeout=3)) as conn:
            conn.request("GET", "/api/health")
            response = conn.getresponse()
            response.read()
            self.assertIsNotNone(conn.sock)  # (kept alive, its handler thread waiting for a request)
            started = time.monotonic()
            httpd.shutdown()
            httpd.server_close()
            thread.join()
            self.assertLess(time.monotonic() - started, 2)


if __name__ == "__main__":
    unittest.main()
