# -*- coding: utf-8 -*-
"""Лёгкий локальный сервер для проверки Пульта проекта с ноутбука и iPhone 12 по Wi-Fi.

Запуск: python 15_пульт_проекта/serve.py
"""
import mimetypes
import socket
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

ROOT = Path(__file__).resolve().parent
HOST = "0.0.0.0"
PORT = 8777

mimetypes.add_type("image/webp", ".webp")
mimetypes.add_type("application/javascript; charset=utf-8", ".js")
mimetypes.add_type("application/manifest+json; charset=utf-8", ".json")


def get_lan_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            return s.getsockname()[0]
    except Exception:
        return "127.0.0.1"


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        if self.path.startswith("/assets/"):
            self.send_header("Cache-Control", "public, max-age=604800")
        else:
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, format, *args):
        pass


def main():
    ip = get_lan_ip()
    srv = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"Пульт проекта FH-177 запущен:")
    print(f"  Ноутбук:  http://127.0.0.1:{PORT}/")
    print(f"  iPhone:   http://{ip}:{PORT}/  (в той же Wi-Fi сети)")
    print("  Остановка: Ctrl+C")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\nОстановлено.")


if __name__ == "__main__":
    main()
