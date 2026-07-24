import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const ROOT = path.resolve(new URL("..", import.meta.url).pathname, "plugins/codex");
const COMPANION = path.join(ROOT, "scripts", "codex-companion.mjs");
const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

function encodeServerFrame(payload) {
  const data = Buffer.from(payload, "utf8");
  let header;
  if (data.length < 126) {
    header = Buffer.alloc(2);
    header[1] = data.length;
  } else if (data.length < 65536) {
    header = Buffer.alloc(4);
    header[1] = 126;
    header.writeUInt16BE(data.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(data.length), 2);
  }
  header[0] = 0x81;
  return Buffer.concat([header, data]);
}

function decodeClientFrames(buffer, onMessage) {
  let rest = buffer;
  while (rest.length >= 2) {
    const opcode = rest[0] & 0x0f;
    let len = rest[1] & 0x7f;
    const masked = (rest[1] & 0x80) !== 0;
    let offset = 2;
    if (len === 126) {
      if (rest.length < 4) return rest;
      len = rest.readUInt16BE(2);
      offset = 4;
    } else if (len === 127) {
      if (rest.length < 10) return rest;
      len = Number(rest.readBigUInt64BE(2));
      offset = 10;
    }
    const maskLen = masked ? 4 : 0;
    if (rest.length < offset + maskLen + len) return rest;
    const mask = masked ? rest.subarray(offset, offset + 4) : null;
    const payload = Buffer.from(rest.subarray(offset + maskLen, offset + maskLen + len));
    if (mask) {
      for (let i = 0; i < payload.length; i += 1) {
        payload[i] ^= mask[i % 4];
      }
    }
    rest = rest.subarray(offset + maskLen + len);
    if (opcode === 0x1) {
      onMessage(payload.toString("utf8"));
    }
  }
  return rest;
}

function startFakeDaemon(socketPath) {
  const server = net.createServer((socket) => {
    let upgraded = false;
    let buffer = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      if (!upgraded) {
        const text = chunk.toString("latin1");
        const keyMatch = text.match(/Sec-WebSocket-Key: (.+)\r\n/);
        const accept = crypto
          .createHash("sha1")
          .update(`${keyMatch[1].trim()}${WS_GUID}`)
          .digest("base64");
        socket.write(
          "HTTP/1.1 101 Switching Protocols\r\n" +
            "connection: Upgrade\r\n" +
            "upgrade: websocket\r\n" +
            `sec-websocket-accept: ${accept}\r\n\r\n`
        );
        upgraded = true;
        return;
      }
      buffer = Buffer.concat([buffer, chunk]);
      buffer = decodeClientFrames(buffer, (message) => {
        const parsed = JSON.parse(message);
        if (parsed.method === "initialize") {
          socket.write(
            encodeServerFrame(
              JSON.stringify({
                id: parsed.id,
                result: { userAgent: "fake-daemon/1.0", codexHome: path.dirname(socketPath), platformFamily: "unix", platformOs: "macos" }
              })
            )
          );
        } else if (parsed.method === "thread/list") {
          socket.write(
            encodeServerFrame(
              JSON.stringify({
                id: parsed.id,
                result: {
                  data: [
                    {
                      id: "thread-fake-1",
                      name: "Fake daemon thread",
                      status: { type: "idle" },
                      cwd: "/tmp/fake",
                      ephemeral: false,
                      preview: "hello from the fake daemon",
                      updatedAt: 1784900000
                    }
                  ],
                  nextCursor: null
                }
              })
            )
          );
        } else if (parsed.id !== undefined) {
          socket.write(encodeServerFrame(JSON.stringify({ id: parsed.id, result: {} })));
        }
      });
    });
  });
  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(socketPath, () => resolve(server));
  });
}

test("sessions attaches to the daemon control socket over websocket", async () => {
  const home = fs.mkdtempSync("/tmp/cxad-");
  const controlDir = path.join(home, "app-server-control");
  fs.mkdirSync(controlDir, { recursive: true });
  const socketPath = path.join(controlDir, "app-server-control.sock");
  const server = await startFakeDaemon(socketPath);

  try {
    const { stdout } = await execFileAsync(process.execPath, [COMPANION, "sessions", "--json"], {
      encoding: "utf8",
      env: {
        ...process.env,
        CODEX_HOME: home,
        CODEX_APP_ATTACH: "daemon",
        CLAUDE_PLUGIN_DATA: fs.mkdtempSync(path.join(os.tmpdir(), "codex-app-data-"))
      }
    });
    const payload = JSON.parse(stdout);
    assert.equal(payload.count, 1);
    assert.equal(payload.sessions[0].id, "thread-fake-1");
    assert.equal(payload.sessions[0].name, "Fake daemon thread");
    assert.equal(payload.sessions[0].status, "idle");
    assert.equal(payload.sessions[0].updatedAt, new Date(1784900000 * 1000).toISOString());
  } finally {
    server.close();
    fs.rmSync(home, { recursive: true, force: true });
  }
});
