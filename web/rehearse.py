"""Run the Squeeze demo on this computer, with no external server or dependencies."""

import argparse
import mimetypes
import re
import webbrowser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[1]
DOCS = ROOT / "docs"
MEDIA = {
    ".js": "text/javascript",
    ".wasm": "application/wasm",
    ".pack": "application/octet-stream",
    ".mp4": "video/mp4",
    ".woff2": "font/woff2",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
}


def assets():
    """Only serve published files. Do not follow project links or list directories."""
    for file in sorted(DOCS.rglob("*")):
        relative = file.relative_to(DOCS)
        if file.is_symlink() or any(name.startswith(".") for name in relative.parts):
            continue
        if file.is_file() and file.resolve() == file:
            yield relative.as_posix(), file


def byte_range(header, length):
    """Support the single byte ranges browsers request when scrubbing a film."""
    match = re.fullmatch(r"bytes=([0-9]{0,16})-([0-9]{0,16})", header)
    if not match or not any(match.groups()):
        return None
    left, right = match.groups()
    if not left:
        return (max(0, length - int(right)), length) if int(right) else None
    start = int(left)
    end = min(int(right) + 1, length) if right else length
    return (start, end) if start < end else None


class Demo(BaseHTTPRequestHandler):
    def send_asset(self, body):
        path = unquote(urlsplit(self.path).path)
        if path.endswith("/"):
            path += "index.html"
        entry = self.server.pages.get(path)
        if entry is None:
            return self.send_error(404)
        kind, data = entry
        header = self.headers.get("Range")
        part = byte_range(header, len(data)) if header else (0, len(data))
        if part is None:
            self.send_response(416)
            self.send_header("Content-Range", f"bytes */{len(data)}")
            self.end_headers()
            return
        start, end = part
        self.send_response(206 if header else 200)
        if header:
            self.send_header("Content-Range", f"bytes {start}-{end - 1}/{len(data)}")
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(end - start))
        self.end_headers()
        if body:
            try:
                self.wfile.write(memoryview(data)[start:end])
            except (BrokenPipeError, ConnectionResetError):
                pass  # The visitor sought to a new frame or closed a tab.

    def do_GET(self):
        self.send_asset(True)

    def do_HEAD(self):
        self.send_asset(False)

    def log_message(self, fmt, *args):
        pass


def create_server():
    pages = {}
    for key, file in assets():
        kind = MEDIA.get(file.suffix) or mimetypes.guess_type(key)[0] or "application/octet-stream"
        pages["/" + key] = kind, file.read_bytes()
    if (
        not {
            "/index.html", "/adapt/index.html", "/adapt/adapt.js", "/assets/adapt.worker.js",
            "/assets/adapt.pack", "/parcels/index.html", "/lift/index.html", "/twins/index.html",
            "/assets/mujoco.wasm", "/assets/motor.pack", "/assets/motor-scene.pack",
            "/assets/motor-check.worker.js", "/motor-grip.mp4", "/motor-replay.zip", "/signal.html",
        }
        <= pages.keys()
    ):
        raise FileNotFoundError("Extract the entire demo folder before launching.")
    server = ThreadingHTTPServer(("127.0.0.1", 0), Demo)
    server.pages = pages
    return server


def bundle(target):
    """Make an offline rehearsal copy with the scripts, media and licence notices."""
    target.parent.mkdir(parents=True, exist_ok=True)
    with ZipFile(target, "x", compression=ZIP_DEFLATED, compresslevel=6) as z:
        prefix = "Squeeze-live/"
        for key, file in assets():
            z.write(file, prefix + "docs/" + key)
        for key in ["LICENSE", "THIRD_PARTY.md", "web/rehearse.py", "web/rehearsal.txt"]:
            z.write(ROOT / key, prefix + key)
        z.write(ROOT / "web/rehearsal.txt", prefix + "Start here.txt")
        mac = ZipInfo(prefix + "Start Squeeze.command")
        mac.create_system = 3
        mac.external_attr = 0o100755 << 16
        z.writestr(
            mac, '#!/bin/sh\ncd "$(dirname "$0")" || exit 1\nexec python3 -I web/rehearse.py "$@"\n'
        )
    print(target)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, help="Create a new ZIP archive instead of serving")
    parser.add_argument(
        "--no-browser", action="store_true", help="Print links without opening a tab"
    )
    args = parser.parse_args()
    if args.bundle:
        bundle(args.bundle)
    else:
        with create_server() as server:
            url = f"http://127.0.0.1:{server.server_port}/"
            print("Squeeze is running locally. Leave this window open. Press Control-C to stop.")
            print("Home       ", url)
            print("Challenge  ", url + "adapt/")
            print("Motor demo ", url + "adapt/?demo=1")
            print("No response", url + "adapt/?demo=1&response=off")
            print("Swap current", url + "signal.html")
            print("Tracker    ", url + "adapt/?tracker=1")
            print("Weight only", url + "lift/")
            print("Grip swap  ", url + "parcels/")
            print("Friction   ", url + "parcels/?demo=friction")
            print("Fragility  ", url + "parcels/?demo=fragility")
            print("Pairs      ", url + "twins/")
            print("Films      ", url + "film/")
            print("Custom     ", url + "live/")
            print("Force test ", url + "lab/#goals=197", flush=True)
            if not args.no_browser:
                webbrowser.open(url + "adapt/")
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                print("Closed the demo.")
