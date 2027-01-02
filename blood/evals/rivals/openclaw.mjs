// Inside the sandbox: starts OpenClaw's gateway and speaks its WebSocket protocol (docs/gateway/external-apps.md,
// docs/gateway/embedding.md) for the bridge. Every line it reads is a frame for the gateway, every line it writes is one
// of the gateway's. It only does the handshake itself, as a device with a key of its own (docs/gateway/protocol/auth.md):
// signed in with the token that the gateway gives that device, as its own programs are after the first time.
// openclaw.mjs PORT TOKEN KEYFILE PROGRAM...
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const [port, token, keyfile, ...program] = process.argv.slice(2);
const gateway = spawn(process.execPath, program, { stdio: ["ignore", 2, 2] });
gateway.on("exit", (code) => process.exit(code ?? 1));
const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");

if (!existsSync(keyfile)) writeFileSync(keyfile, generateKeyPairSync("ed25519").privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
const key = createPrivateKey(readFileSync(keyfile)), raw = createPublicKey(key).export({ type: "spki", format: "der" }).subarray(-32);
const id = createHash("sha256").update(raw).digest("hex"), scopes = ["operator.read", "operator.write", "operator.admin", "operator.approvals"];
const kept = `${keyfile}.token`, secret = () => (existsSync(kept) ? readFileSync(kept, "utf8") : token);
const client = { id: "cli", version: "2026.12.19", platform: "linux", mode: "cli" };
function device({ nonce, ts }) {
  const said = ["v3", id, client.id, client.mode, "operator", scopes.join(","), String(ts), secret(), nonce, client.platform, ""].join("|");
  return { id, publicKey: raw.toString("base64url"), signature: sign(null, Buffer.from(said), key).toString("base64url"), signedAt: ts, nonce };
}

let ws, open = false; const waiting = [];
function connect() {
  ws = new WebSocket(`ws://127.0.0.1:${port}`);
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.event === "connect.challenge") ws.send(JSON.stringify({ type: "req", id: "hello", method: "connect", params: { minProtocol: 4, maxProtocol: 4,
      client, role: "operator", scopes, caps: ["tool-events", "chat-only-assistant-text"], auth: { token: secret() }, device: device(m.payload) } }));
    else if (m.id === "hello") {
      const given = m.ok && m.payload.auth?.deviceToken;
      if (given && !existsSync(kept)) { writeFileSync(kept, given, { mode: 0o600 }); ws.close(); }
      else if (m.ok) { open = true; out({ hello: true }); for (const l of waiting.splice(0)) ws.send(l); }
      else process.stderr.write(`hello: ${JSON.stringify(m)}\n`);
    }
    else out(m);
  };
  ws.onerror = () => {};
  ws.onclose = (e) => { if (open) { process.stderr.write(`closed: ${e.code} ${e.reason}\n`); open = false; } setTimeout(connect, 150); };
}
connect();
createInterface({ input: process.stdin }).on("line", (l) => (open ? ws.send(l) : waiting.push(l))).on("close", () => gateway.kill());
