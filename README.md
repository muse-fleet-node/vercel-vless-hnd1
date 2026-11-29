# vercel-vless-hnd1
VLESS over WebSocket on Vercel Functions, Tokyo (hnd1). Hand-written, no template.
- api/vless.js — raw Node http server + ws, parses VLESS header, dials TCP target, relays both ways. Only TCP.
- vercel.json — regions: ["hnd1"], maxDuration: 300 (Hobby max, 5 min per WS connection).
- UUID is VLESS_UUID env or the built-in value in api/vless.js.
Path: wss://<domain>/api/vless
