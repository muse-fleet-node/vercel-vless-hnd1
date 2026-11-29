// VLESS over WebSocket on Vercel Functions (Node.js, hnd1)
// Hand-written from the VLESS spec, no template copied.
// Protocol: [ver:1][uuid:16][addonLen:1][addon][cmd:1][port:2][atype:1][addr][payload...]
// Response: [ver:1][addonLen:1=0] then raw bytes from the target.
// Only TCP (cmd=1) is supported. UDP / MUX are refused.
// One WebSocket = one TCP connection. Hobby maxDuration is 300s,
// so a long-lived connection is cut at 5 minutes and the client must reconnect.
import http from 'node:http';
import net from 'node:net';
import { WebSocketServer } from 'ws';
const UUID_STRING = process.env.VLESS_UUID || '6a35c015-d0be-4bb6-a797-774f73b1b972';
const PATH = '/api/vless';
function parseUuid(s) {
  const hex = s.replace(/-/g, '');
  if (!/^[0-9a-fA-F]{32}$/.test(hex)) throw new Error('bad UUID');
  return Buffer.from(hex, 'hex');
}
const UUID_BYTES = parseUuid(UUID_STRING);
function parseHeader(buf) {
  if (buf.length < 22) return null;
  if (buf[0] !== 0) throw new Error('unsupported VLESS version');
  if (!buf.subarray(1, 17).equals(UUID_BYTES)) throw new Error('bad UUID');
  let off = 17;
  const addonLen = buf[off]; off += 1;
  if (buf.length < off + addonLen + 1 + 2 + 1) return null;
  off += addonLen;
  const command = buf[off]; off += 1;
  const port = buf.readUInt16BE(off); off += 2;
  const atype = buf[off]; off += 1;
  let address;
  if (atype === 1) {
    if (buf.length < off + 4) return null;
    address = Array.from(buf.subarray(off, off + 4)).join('.');
    off += 4;
  } else if (atype === 2) {
    const len = buf[off]; off += 1;
    if (buf.length < off + len) return null;
    address = buf.subarray(off, off + len).toString('utf8');
    off += len;
  } else if (atype === 3) {
    if (buf.length < off + 16) return null;
    const parts = [];
    for (let i = 0; i < 16; i += 2) parts.push(buf.readUInt16BE(off + i).toString(16));
    address = parts.join(':');
    off += 16;
  } else {
    throw new Error('bad address type');
  }
  return { headerLen: off, command, port, address, payload: buf.subarray(off) };
}
const server = http.createServer((req, res) => {
  if (req.url === '/' || req.url === '/api/vless') {
    res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('ok\n');
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found\n');
});
const wss = new WebSocketServer({ server, path: PATH });
wss.on('connection', (ws) => {
  let target = null;
  let headerDone = false;
  let buffered = Buffer.alloc(0);
  let responseSent = false;
  let closed = false;
  const closeBoth = () => {
    if (closed) return;
    closed = true;
    try { ws.close(); } catch {}
    try { target?.destroy(); } catch {}
  };
  const sendResponseHeaderOnce = () => {
    if (responseSent) return;
    responseSent = true;
    ws.send(Buffer.from([0, 0]));
  };
  ws.on('message', (data) => {
    if (closed) return;
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
    if (headerDone) {
      if (target && !target.destroyed) target.write(chunk);
      return;
    }
    buffered = Buffer.concat([buffered, chunk]);
    let parsed;
    try {
      parsed = parseHeader(buffered);
    } catch (e) {
      ws.close(1008, String(e.message || e));
      return;
    }
    if (!parsed) return;
    headerDone = true;
    if (parsed.command !== 1) {
      ws.close(1008, 'only TCP is supported');
      return;
    }
    if (!parsed.port || parsed.port > 65535 || !parsed.address) {
      ws.close(1008, 'bad target');
      return;
    }
    target = net.connect({ host: parsed.address, port: parsed.port });
    target.setTimeout(10000);
    target.once('timeout', () => { target.destroy(new Error('connect timeout')); });
    target.once('connect', () => {
      target.setTimeout(0);
      if (parsed.payload.length) target.write(parsed.payload);
    });
    target.on('data', (d) => {
      if (ws.readyState !== ws.OPEN) return;
      sendResponseHeaderOnce();
      ws.send(d);
    });
    target.on('error', () => closeBoth());
    target.on('close', () => closeBoth());
    buffered = Buffer.alloc(0);
  });
  ws.on('error', () => closeBoth());
  ws.on('close', () => closeBoth());
});
export default server;
