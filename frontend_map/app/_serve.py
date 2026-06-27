#!/usr/bin/env python3
"""No-cache static server for the Atmos prototype (so edits show on every reload)."""
import http.server, socketserver, os

os.chdir('/Users/jaypatil/Downloads')
PORT = 8799


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0')
        self.send_header('Pragma', 'no-cache')
        self.send_header('Expires', '0')
        super().end_headers()

    def log_message(self, *args):
        pass


socketserver.TCPServer.allow_reuse_address = True
with socketserver.TCPServer(('', PORT), Handler) as httpd:
    httpd.serve_forever()
