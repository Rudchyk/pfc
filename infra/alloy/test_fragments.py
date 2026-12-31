#!/usr/bin/env python3
"""Isolated validation and privacy regression for PFC Alloy reference fragments.

Use a reviewed Alloy v1.23.0 binary via ALLOY_BIN. This test validates the
actual fragments, then replaces only file targets, initial tail mode and
the final writer with local synthetic fixtures and an echo sink. It does
not contact Loki, Nginx, a database or any deployed service.
"""
import collections
import datetime as dt
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[2]
ENVS = ("production", "staging")
ACCESS_JOB = "pfc-web-nginx-access"
ERROR_JOB = "pfc-web-nginx-error"
ACCESS_TIME = "23/Dec/2026:14:30:42 +0200"
ERROR_TIME = "2026/12/23 14:30:42"
ACCESS_CONTEXT = '192.0.2.1 - PRIVATE_USER'
ERROR_CONTEXT = ', client: 192.0.2.1, server: PRIVATE_HOST, request: "GET /PRIVATE_PATH?token=PRIVATE_TOKEN HTTP/1.1", host: "PRIVATE_HOST"'


def access_line(method, target, status, stamp=ACCESS_TIME):
    return (f'{ACCESS_CONTEXT} [{stamp}] "{method} {target} HTTP/1.1" '
            f'{status} 12 "https://PRIVATE_REFERER/" "PRIVATE_AGENT"')


def access_payload(method, category, status):
    return {"schema_version": 1, "route_category": category,
            "method": method, "status": status}


def error_payload(severity, category):
    return {"schema_version": 1, "severity": severity, "category": category}


def available_port():
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        return listener.getsockname()[1]


class AlloyReferenceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.binary = str(Path(os.environ["ALLOY_BIN"]).resolve(strict=True))
        version = subprocess.check_output([cls.binary, "--version"], text=True)
        if "version v1.23.0 " not in version:
            raise RuntimeError("Expected approved Alloy v1.23.0")
        cls.sources = {
            env: (ROOT / f"infra/alloy/pfc-web-{env}.alloy").read_text()
            for env in ENVS
        }

    def validate(self, directory):
        subprocess.run([self.binary, "validate", str(directory)],
                       check=True, capture_output=True, text=True, timeout=20)

    def test_independent_and_combined_fragments(self):
        for selected in (("production",), ("staging",), ENVS):
            with self.subTest(selected=selected), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                (root / "00-base.alloy").write_text('logging {\n  level = "info"\n  format = "logfmt"\n}\n')
                for env in selected:
                    source = self.sources[env]
                    self.assertNotIn("logging {", source)
                    self.assertEqual(source.count("tail_from_end = true"), 2)
                    for suffix in ("access", "error"):
                        self.assertEqual(source.count(f'"/var/log/nginx/pfc-{env}.{suffix}.log"'), 1)
                    other = "staging" if env == "production" else "production"
                    self.assertNotIn(f"/var/log/nginx/pfc-{other}.", source)
                    (root / f"pfc-web-{env}.alloy").write_text(source)
                self.validate(root)
                shared = os.environ.get("SHARED_ALLOY_FRAGMENT")
                if shared:
                    (root / "toyswap-staging.alloy").write_bytes(Path(shared).read_bytes())
                    self.validate(root)

    def test_privacy_and_environment_isolation(self):
        accepted_access = [
            (access_line("GET", "/?secret=PRIVATE_TOKEN", 200), access_payload("GET", "home", 200)),
            (access_line("GET", "/api/health/live", 404), access_payload("GET", "technical", 404)),
            (access_line("POST", "/api/PRIVATE_PATH", 201), access_payload("POST", "api", 201)),
            (access_line("GET", "/_next/static/PRIVATE_FILE", 304), access_payload("GET", "static", 304)),
            (access_line("HEAD", "/PRIVATE_PATH", 503), access_payload("HEAD", "other", 503)),
        ]
        rejected_access = [
            access_line("GET", "/PRIVATE_PATH", 200, "31/Feb/2026:14:30:42 +0200"),
            access_line("GET", "/PRIVATE_PATH", 200, "23/Dec/2026:25:30:42 +0200"),
            access_line("GET", "/PRIVATE_PATH", 200, "23/Dec/2026:14:30:42 +2499"),
            access_line("PRIVATE_METHOD", "/", 200),
            access_line("GET", "https://PRIVATE_HOST/", 200),
            access_line("GET", "/", 600),
            access_line("GET", "/", 200) + " PRIVATE_EXTRA",
            access_line("GET", "/", 200).replace("PRIVATE_AGENT", 'PRIVATE_AGENT"'),
            "PRIVATE_MALFORMED",
            '{"schema_version":1,"route_category":"home","method":"GET","status":200}',
        ]
        accepted_error = [
            (f"{ERROR_TIME} [error] 123#456: access forbidden by rule" + ERROR_CONTEXT,
             error_payload("error", "access_denied")),
            (f"{ERROR_TIME} [crit] 123#456: upstream timed out (110: Connection timed out) while reading response header from upstream" + ERROR_CONTEXT,
             error_payload("crit", "upstream_timeout")),
        ]
        rejected_error = [
            f"{ERROR_TIME} [error] 123#456: PRIVATE_UNKNOWN" + ERROR_CONTEXT,
            f"{ERROR_TIME} [warn] 123#456: access forbidden by rule" + ERROR_CONTEXT,
            "2026/02/31 14:30:42 [error] 123#456: access forbidden by rule" + ERROR_CONTEXT,
            "PRIVATE_MALFORMED",
            '{"schema_version":1,"severity":"error","category":"access_denied"}',
        ]
        expected = collections.Counter()
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            config = root / "config"
            config.mkdir()
            (config / "base.alloy").write_text('logging {\n  level = "info"\n  format = "logfmt"\n}\n')
            for env in ENVS:
                source = self.sources[env]
                for suffix, accepted, rejected, job, stamp in (
                    ("access", accepted_access, rejected_access, ACCESS_JOB, "2026-12-23T12:30:42+00:00"),
                    ("error", accepted_error, rejected_error, ERROR_JOB, "2026-12-23T14:30:42+00:00"),
                ):
                    fixture = root / f"{env}-{suffix}.log"
                    fixture.write_text("\n".join([row for row, _ in accepted] + rejected) + "\n")
                    path = f'"/var/log/nginx/pfc-{env}.{suffix}.log"'
                    self.assertEqual(source.count(path), 1)
                    source = source.replace(path, json.dumps(str(fixture)))
                    for _, payload in accepted:
                        expected[(env, job, stamp, json.dumps(payload, sort_keys=True))] += 1
                name = f"pfc_web_{env}"
                source = source.replace("tail_from_end = true", "tail_from_end = false")
                source = source.replace(f"loki.write.{name}.receiver", f"loki.echo.{name}.receiver")
                writer = f'\nloki.write "{name}" {{\n  endpoint {{\n    url = "http://127.0.0.1:3100/loki/api/v1/push"\n  }}\n}}\n'
                self.assertEqual(source.count(writer), 1)
                source = source.replace(writer, f'\nloki.echo "{name}" {{}}\n')
                self.assertNotIn("loki.write", source)
                (config / f"{env}.alloy").write_text(source)
                # A deliberately wrong environment, with unique component names
                # and separate state, must produce zero echoed records.
                denied = source.replace(name, name + "_denied")
                denied = denied.replace(f'"environment" = "{env}"', '"environment" = "unapproved"')
                (config / f"{env}-denied.alloy").write_text(denied)
            self.validate(config)
            process = subprocess.run(
                ["timeout", "--signal=TERM", "--kill-after=5s", "12s",
                 self.binary, "run", "--disable-reporting",
                 f"--server.http.listen-addr=127.0.0.1:{available_port()}",
                 "--server.http.disable-support-bundle", "--server.http.enable-pprof=false",
                 "--storage.path=" + str(root / "storage"), str(config)],
                env=dict(os.environ, TZ="UTC"), capture_output=True, text=True, timeout=20,
            )
            self.assertEqual(process.returncode, 124)
            output = process.stdout + process.stderr
            self.assertNotIn("PRIVATE_", output)
            self.assertNotIn("192.0.2.", output)
            actual = collections.Counter()
            for line in output.splitlines():
                if 'msg="received log entry"' not in line:
                    continue
                match = re.search(r' labels=(".*?") entry=("(?:\\.|[^"\\])*") entry_timestamp=(\S+) structured_metadata=(.*)$', line)
                self.assertIsNotNone(match)
                labels, entry, timestamp, metadata = match.groups()
                self.assertEqual(metadata, "{}")
                stream = re.fullmatch(r'\{environment="(production|staging)", job="(pfc-web-nginx-access|pfc-web-nginx-error)"\}', json.loads(labels))
                self.assertIsNotNone(stream)
                stamp = dt.datetime.fromisoformat(timestamp).astimezone(dt.timezone.utc).isoformat()
                actual[(*stream.groups(), stamp, json.dumps(json.loads(json.loads(entry)), sort_keys=True))] += 1
            self.assertEqual(actual, expected)


if __name__ == "__main__":
    unittest.main(verbosity=2)
