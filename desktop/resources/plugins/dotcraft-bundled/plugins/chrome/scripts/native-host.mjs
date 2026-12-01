import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const PIPE_NAME_PREFIX = 'dotcraft-browser-use-extension-';
const UNIX_PIPE_DIR = 'dotcraft-browser-use';
const MAX_FRAME_BYTES = 16 * 1024 * 1024;
export const MAX_NATIVE_MESSAGE_BYTES = 1024 * 1024;
const DOTCRAFT_CHROME_SETTINGS_URL = 'dotcraft://settings/computer-control/chrome';

export function encodeFrame(message) {
  const body = Buffer.from(typeof message === 'string' ? message : JSON.stringify(message), 'utf8');
  const header = Buffer.alloc(4);
  header.writeUInt32LE(body.length, 0);
  return Buffer.concat([header, body]);
}

export class FrameDecoder {
  constructor() {
    this.buffer = Buffer.alloc(0);
  }

  push(chunk) {
    this.buffer = Buffer.concat([this.buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    const frames = [];
    while (this.buffer.length >= 4) {
      const length = this.buffer.readUInt32LE(0);
      if (length > MAX_FRAME_BYTES) throw new Error('Browser backend frame exceeds the maximum allowed size.');
      if (this.buffer.length < length + 4) break;
      frames.push(this.buffer.subarray(4, 4 + length).toString('utf8'));
      this.buffer = this.buffer.subarray(4 + length);
    }
    return frames;
  }
}

export function bridgePipePath(pid = process.pid, nonce = randomBytes(8).toString('hex')) {
  if (process.platform === 'win32') return `\\\\.\\pipe\\${PIPE_NAME_PREFIX}${pid}-${nonce}`;
  return path.join(os.tmpdir(), UNIX_PIPE_DIR, `extension-${pid}-${nonce}.sock`);
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

function openDotCraftChromeSettings() {
  const [command, args] = process.platform === 'win32'
    ? ['cmd.exe', ['/c', 'start', '', DOTCRAFT_CHROME_SETTINGS_URL]]
    : process.platform === 'darwin'
      ? ['open', [DOTCRAFT_CHROME_SETTINGS_URL]]
      : ['xdg-open', [DOTCRAFT_CHROME_SETTINGS_URL]];
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true });
    child.once('error', reject);
    child.once('spawn', () => {
      child.unref();
      resolve();
    });
  });
}

function rpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

export function createNativeBridge({ sendNative, openSettings = openDotCraftChromeSettings }) {
  const clients = new Map();
  let nextConnection = 1;

  function forward(client, frame) {
    let message;
    try {
      message = JSON.parse(frame);
    } catch {
      client.socket.write(encodeFrame(rpcError(null, -32700, 'Parse error')));
      return;
    }
    const envelope = { connection: client.id, message };
    if (Buffer.byteLength(JSON.stringify(envelope), 'utf8') > MAX_NATIVE_MESSAGE_BYTES) {
      if (message && typeof message === 'object' && Object.prototype.hasOwnProperty.call(message, 'id')) {
        client.socket.write(encodeFrame(rpcError(message.id, -32602,
          `InvalidArgument: browser command exceeds the ${MAX_NATIVE_MESSAGE_BYTES} byte native messaging limit.`)));
      }
      return;
    }
    sendNative(envelope);
  }

  function attachClient(socket) {
    const client = { id: nextConnection++, socket, decoder: new FrameDecoder() };
    clients.set(client.id, client);
    socket.on('data', (chunk) => {
      try {
        for (const frame of client.decoder.push(chunk)) forward(client, frame);
      } catch {
        socket.destroy();
      }
    });
    const detach = () => {
      if (clients.get(client.id) !== client) return;
      clients.delete(client.id);
      sendNative({ connection: client.id, closed: true });
    };
    socket.on('close', detach);
    socket.on('error', detach);
    return client;
  }

  function handleExtensionMessage(message) {
    if (typeof message?.connection === 'number') {
      const client = clients.get(message.connection);
      if (client && !client.socket.destroyed && message.message !== undefined) client.socket.write(encodeFrame(message.message));
      return;
    }
    if (message?.type === 'openSettings') {
      openSettings()
        .then(() => sendNative({ type: 'settingsOpened' }))
        .catch((error) => sendNative({ type: 'hostError', error: errorMessage(error) }));
    }
  }

  function close() {
    for (const client of clients.values()) client.socket.destroy();
    clients.clear();
  }

  return { attachClient, handleExtensionMessage, close };
}

export function createBridgeServer(bridge, pipePath) {
  const removeSocketFile = () => {
    if (process.platform !== 'win32') fs.rmSync(pipePath, { force: true });
  };
  if (process.platform !== 'win32') fs.mkdirSync(path.dirname(pipePath), { recursive: true });
  removeSocketFile();
  const server = net.createServer((socket) => bridge.attachClient(socket));
  server.on('close', removeSocketFile);
  return server;
}

export function startNativeHost({ input = process.stdin, output = process.stdout, exit = (code) => process.exit(code), pipePath = bridgePipePath() } = {}) {
  const sendNative = (message) => output.write(encodeFrame(message));
  const bridge = createNativeBridge({ sendNative });
  const server = createBridgeServer(bridge, pipePath);
  server.on('error', (error) => sendNative({ type: 'hostError', error: errorMessage(error) }));
  server.listen(pipePath);

  const decoder = new FrameDecoder();
  input.on('data', (chunk) => {
    for (const frame of decoder.push(chunk)) bridge.handleExtensionMessage(JSON.parse(frame));
  });
  input.on('end', () => {
    bridge.close();
    server.close(() => exit(0));
  });
  input.resume();
  return server;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  startNativeHost();
}
