#!/usr/bin/env python3
"""Local-only static server with byte ranges for reliable MP4 seeking. No dependencies."""
import argparse
import functools
import http.server
import pathlib
import re
import webbrowser

class Handler(http.server.SimpleHTTPRequestHandler):
    def send_head(self):
        self.remaining = None
        path = pathlib.Path(self.translate_path(self.path))
        # Delegate directories, missing files, and normal requests.
        header = self.headers.get('Range')
        if not header or not path.is_file():
            return super().send_head()
        size = path.stat().st_size
        match = re.fullmatch(r'bytes=(\d*)-(\d*)', header.strip())
        if not match or not any(match.groups()):
            self.send_error(400, 'Invalid byte range')
            return None
        first, last = match.groups()
        if first:
            start = int(first)
            end = min(int(last), size - 1) if last else size - 1
        else:
            start = max(0, size - int(last))
            end = size - 1
        if start >= size or end < start:
            self.send_response(416)
            self.send_header('Content-Range', f'bytes */{size}')
            self.send_header('Content-Length', '0')
            self.end_headers()
            return None
        stream = path.open('rb')
        stream.seek(start)
        self.remaining = end - start + 1
        self.send_response(206)
        self.send_header('Content-Type', self.guess_type(str(path)))
        self.send_header('Content-Range', f'bytes {start}-{end}/{size}')
        self.send_header('Content-Length', str(self.remaining))
        self.send_header('Accept-Ranges', 'bytes')
        self.end_headers()
        return stream

    def copyfile(self, source, outputfile):
        try:
            if self.remaining is None:
                return super().copyfile(source, outputfile)
            while self.remaining:
                block = source.read(min(self.remaining, 256 * 1024))
                if not block:
                    break
                outputfile.write(block)
                self.remaining -= len(block)
        except (BrokenPipeError, ConnectionResetError):
            pass  # Browser cancelled a seek or closed the tab.

if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--port', type=int, default=0)
    parser.add_argument('--no-open', action='store_true')
    args = parser.parse_args()
    root = pathlib.Path(__file__).resolve().parent
    url = f'http://127.0.0.1:{args.port}/'
    try:
        server = http.server.ThreadingHTTPServer(
            ('127.0.0.1', args.port),
            functools.partial(Handler, directory=str(root))
        )
    except OSError as error:
        raise SystemExit(f'Unable to start: {error}\nTry: python3 serve.py --port 8001')
    url = f'http://127.0.0.1:{server.server_address[1]}/'
    print(f'Perfect Picture™ Television: {url}\nStop: Control+C', flush=True)
    if not args.no_open:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
