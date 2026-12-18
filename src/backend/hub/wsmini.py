"""Minimal RFC 6455 WebSocket (server and client), standard library only.
Copied from the Kitchen Remote repository (protocol/wsmini.py), where it is tested
against real clients; the hub tests here exercise it too."""
import asyncio
import base64
import hashlib
import os
import struct

GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

OP_CONT, OP_TEXT, OP_BIN, OP_CLOSE, OP_PING, OP_PONG = 0x0, 0x1, 0x2, 0x8, 0x9, 0xA
MAX_MESSAGE = 2 * 1024 * 1024   # a cover in base64 is ~240 KB; anything far bigger is refused


def unmask(payload: bytes, key: bytes) -> bytes:
    """XOR with the 4-byte key, as one big integer (a byte loop is too slow on a Pi)."""
    n = len(payload)
    if not n:
        return payload
    mask = (key * (n // 4 + 1))[:n]
    return (int.from_bytes(payload, "big") ^ int.from_bytes(mask, "big")).to_bytes(n, "big")


def accept_key(key: str) -> str:
    return base64.b64encode(hashlib.sha1((key + GUID).encode()).digest()).decode()


async def read_http_head(reader: asyncio.StreamReader):
    """Read an HTTP request or response head. Returns (first line parts, headers dict)."""
    data = await reader.readuntil(b"\r\n\r\n")
    lines = data.decode("latin-1").split("\r\n")
    first = lines[0].split(" ", 2)
    headers = {}
    for line in lines[1:]:
        if ":" in line:
            k, v = line.split(":", 1)
            headers[k.strip().lower()] = v.strip()
    return first, headers


class ConnectionClosed(Exception):
    pass


class WebSocket:
    """One WebSocket connection. `client=True` masks outgoing frames, as the RFC requires."""

    def __init__(self, reader, writer, client=False):
        self.reader, self.writer, self.client = reader, writer, client
        self.closed = False

    def _frame(self, op: int, payload: bytes) -> bytes:
        n = len(payload)
        mask_bit = 0x80 if self.client else 0
        if n < 126:
            head = struct.pack("!BB", 0x80 | op, mask_bit | n)
        elif n < 65536:
            head = struct.pack("!BBH", 0x80 | op, mask_bit | 126, n)
        else:
            head = struct.pack("!BBQ", 0x80 | op, mask_bit | 127, n)
        if self.client:
            key = os.urandom(4)
            payload = unmask(payload, key)
            head += key
        return head + payload

    async def _write(self, op, payload):
        if self.closed:
            raise ConnectionClosed()
        self.writer.write(self._frame(op, payload))
        await self.writer.drain()

    async def send(self, text: str):
        await self._write(OP_TEXT, text.encode())

    async def recv(self):
        """Next text message, or None once the connection is closed."""
        parts = []
        while True:
            try:
                b1, b2 = await self.reader.readexactly(2)
                n = b2 & 0x7F
                if n == 126:
                    (n,) = struct.unpack("!H", await self.reader.readexactly(2))
                elif n == 127:
                    (n,) = struct.unpack("!Q", await self.reader.readexactly(8))
                key = await self.reader.readexactly(4) if b2 & 0x80 else None
                if n + sum(map(len, parts)) > MAX_MESSAGE:
                    self.closed = True
                    self.writer.close()
                    return None
                payload = await self.reader.readexactly(n)
            except (asyncio.IncompleteReadError, ConnectionError):
                self.closed = True
                return None
            if key:
                payload = unmask(payload, key)
            op, fin = b1 & 0x0F, b1 & 0x80
            if op == OP_CLOSE:
                if not self.closed:
                    try:
                        await self._write(OP_CLOSE, payload[:2])
                    except (ConnectionClosed, ConnectionError):
                        pass
                self.closed = True
                self.close_code = struct.unpack("!H", payload[:2])[0] if len(payload) >= 2 else 1005
                self.writer.close()
                return None
            if op == OP_PING:
                await self._write(OP_PONG, payload)
                continue
            if op == OP_PONG:
                continue
            parts.append(payload)
            if fin:
                return b"".join(parts).decode()

    async def close(self, code=1000, reason=""):
        if self.closed:
            return
        try:
            await self._write(OP_CLOSE, struct.pack("!H", code) + reason.encode())
        except (ConnectionClosed, ConnectionError):
            pass
        self.closed = True
        self.writer.close()


async def server_handshake(writer, headers) -> bool:
    key = headers.get("sec-websocket-key")
    if headers.get("upgrade", "").lower() != "websocket" or not key:
        return False
    writer.write(
        (
            "HTTP/1.1 101 Switching Protocols\r\n"
            "Upgrade: websocket\r\nConnection: Upgrade\r\n"
            f"Sec-WebSocket-Accept: {accept_key(key)}\r\n\r\n"
        ).encode()
    )
    await writer.drain()
    return True


async def connect(host: str, port: int, path: str = "/ws") -> WebSocket:
    reader, writer = await asyncio.open_connection(host, port)
    key = base64.b64encode(os.urandom(16)).decode()
    writer.write(
        (
            f"GET {path} HTTP/1.1\r\nHost: {host}:{port}\r\n"
            "Upgrade: websocket\r\nConnection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n"
        ).encode()
    )
    await writer.drain()
    first, headers = await read_http_head(reader)
    if len(first) < 2 or first[1] != "101" or headers.get("sec-websocket-accept") != accept_key(key):
        writer.close()
        raise ConnectionError(f"WebSocket handshake refused: {' '.join(first)}")
    return WebSocket(reader, writer, client=True)
