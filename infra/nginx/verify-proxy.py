#!/usr/bin/env python3
"""Isolated Nginx vhost rehearsal; no sudo, deployed config, or real database."""
import http.client
import http.server
import json
import os
from pathlib import Path
import shutil
import socket
import ssl
import subprocess
import tempfile
import threading
import time

HOST = "viking-r.pp.ua"
SOURCE = Path(__file__).with_name("pfc-production.conf")


def reserve_port():
  with socket.socket() as sock:
    sock.bind(("127.0.0.1", 0))
    return sock.getsockname()[1]


class Backend(http.server.BaseHTTPRequestHandler):
  def do_GET(self):
    body = json.dumps({"path": self.path, "headers": dict(self.headers)}).encode()
    self.send_response(200)
    self.send_header("Content-Type", "application/json")
    self.send_header("Content-Length", str(len(body)))
    self.end_headers()
    self.wfile.write(body)

  def log_message(self, *_args):
    pass


def check(condition, message):
  if not condition:
    raise AssertionError(message)
  print("PASS:", message)


def main():
  nginx = shutil.which("nginx") or "/usr/sbin/nginx"
  if os.geteuid() == 0:
    raise SystemExit("Run this isolated rehearsal as an unprivileged user")
  with tempfile.TemporaryDirectory(prefix="pfc-nginx-qa-") as directory:
    root = Path(directory)
    key, cert = root / "key.pem", root / "cert.pem"
    subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes",
                    "-keyout", str(key), "-out", str(cert), "-days", "1",
                    "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"],
                   check=True, capture_output=True)
    backend = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Backend)
    worker = threading.Thread(target=backend.serve_forever, daemon=True)
    worker.start()
    stopped = False
    process = None
    try:
      # Bind only to disposable local ports; never open the real 80/443/7100.
      http_port, https_port = reserve_port(), reserve_port()
      while https_port == http_port:
        https_port = reserve_port()
      source = SOURCE.read_text()
      source = source.replace("listen 80;", f"listen 127.0.0.1:{http_port};")
      source = source.replace("listen [::]:80;", "")
      source = source.replace("listen 443 ssl;", f"listen 127.0.0.1:{https_port} ssl;")
      source = source.replace("listen [::]:443 ssl;", "")
      source = source.replace("127.0.0.1:7100", f"127.0.0.1:{backend.server_port}")
      source = source.replace("/etc/ssl/cloudflare/viking-r-pp-ua/origin.pem", str(cert))
      source = source.replace("/etc/ssl/cloudflare/viking-r-pp-ua/origin.key", str(key))
      for suffix in ("access", "error"):
        source = source.replace(f"/var/log/nginx/pfc-production.{suffix}.log",
                                str(root / f"{suffix}.log"))
      site = root / "site.conf"
      site.write_text(source)
      config = root / "nginx.conf"
      config.write_text(f"pid {root}/nginx.pid;\nerror_log stderr;\ndaemon off;\n"
                        f"events {{}}\nhttp {{ access_log off; client_body_temp_path {root}/body; "
                        f"proxy_temp_path {root}/proxy; fastcgi_temp_path {root}/fastcgi; "
                        f"uwsgi_temp_path {root}/uwsgi; scgi_temp_path {root}/scgi; include {site}; }}\n")
      command = [nginx, "-e", "stderr", "-p", str(root), "-c", str(config)]
      subprocess.run(command + ["-t"], check=True)
      process = subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
      tls = ssl.create_default_context(cafile=str(cert))

      def request(path, secure=True, **headers):
        conn = (http.client.HTTPSConnection("localhost", https_port, timeout=5, context=tls)
                if secure else http.client.HTTPConnection("127.0.0.1", http_port, timeout=5))
        try:
          conn.request("GET", path, headers={"Host": HOST, **headers})
          response = conn.getresponse()
          return response.status, dict(response.getheaders()), response.read()
        finally:
          conn.close()

      for _ in range(50):
        if process.poll() is not None:
          raise RuntimeError("Isolated nginx stopped")
        try:
          response = request("/?test=1", secure=False)
          break
        except OSError:
          time.sleep(0.1)
      else:
        raise RuntimeError("Isolated nginx did not start")
      check(response[0] == 301 and response[1]["Location"] == "https://viking-r.pp.ua/?test=1",
            "HTTP redirect uses canonical hostname")
      status, _, body = request("/demo?test=1", **{"X-Forwarded-For": "203.0.113.99",
                                                  "X-Forwarded-Proto": "http",
                                                  "X-Forwarded-Host": "bad.invalid",
                                                  "Forwarded": "for=203.0.113.99"})
      data = json.loads(body)
      headers = {key.lower(): value for key, value in data["headers"].items()}
      check(status == 200 and data["path"] == "/demo?test=1", "HTTPS proxies public route")
      check(headers["host"] == HOST and headers["x-forwarded-host"] == HOST
            and headers["x-forwarded-proto"] == "https"
            and headers["x-forwarded-for"] == "127.0.0.1"
            and headers["x-real-ip"] == "127.0.0.1"
            and headers["x-forwarded-port"] == str(https_port)
            and "forwarded" not in headers, "Proxy replaces client-supplied forwarded headers")
      for path in ("/api/health", "/api/health/live", "/api/health/ready", "/api/version",
                   "/api/metrics", "/metrics", "/metrics/", "/api/internal/example",
                   "/API/Health/live", "/api/health%2Flive", "/%61pi/version",
                   "/api//health/live", "//api/version", "/.env", "/.git/config",
                   "/package.json", "/pnpm-lock.yaml"):
        check(request(path)[0] == 404, f"Private route blocked: {path}")
      check(request("/_next/static/example.js")[0] == 200, "Next.js assets pass through")
      backend.shutdown()
      backend.server_close()
      stopped = True
      status, headers, _ = request("/")
      check(status == 503 and headers.get("Cache-Control") == "no-store",
            "Unavailable upstream returns non-cacheable 503")
    finally:
      if process and process.poll() is None:
        process.terminate()
        process.wait(timeout=10)
      if not stopped:
        backend.shutdown()
        backend.server_close()
      worker.join(timeout=5)


if __name__ == "__main__":
  main()
