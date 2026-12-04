/**
 * A software WebAuthn authenticator for tests (P-256, "none" attestation): registration and assertion responses as a
 * browser would send them. Test-only; the same construction as tests/control/login-security.test.ts.
 */
import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";

function cbor(v: unknown): Buffer {
  const head = (major: number, n: number) => n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : n < 65536 ? Buffer.from([(major << 5) | 25, n >> 8, n & 255]) : (() => { const b = Buffer.alloc(5); b[0] = (major << 5) | 26; b.writeUInt32BE(n, 1); return b; })();
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (typeof v === "string") { const b = Buffer.from(v, "utf8"); return Buffer.concat([head(3, b.length), b]); }
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v.entries()].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  if (v && typeof v === "object") return cbor(new Map(Object.entries(v)));
  throw new Error("cbor: unsupported");
}
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest();
const clientData = (type: string, challenge: string, origin: string) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));

export class SoftAuthenticator {
  readonly credId = randomBytes(32);
  private readonly keys = generateKeyPairSync("ec", { namedCurve: "P-256" });
  private counter = 0;
  constructor(private readonly origin: string) {}
  private get rpId() { return new URL(this.origin).hostname; }

  /** navigator.credentials.create() for this challenge (user present + verified, attested credential data). */
  register(challenge: string) {
    const jwk = (this.keys.publicKey as KeyObject).export({ format: "jwk" }) as { x: string; y: string };
    const cose = new Map<number, number | Buffer>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, "base64url")], [-3, Buffer.from(jwk.y, "base64url")]]);
    const len = Buffer.alloc(2); len.writeUInt16BE(this.credId.length);
    const authData = Buffer.concat([sha(this.rpId), Buffer.from([0x45]), Buffer.from([0, 0, 0, 0]), Buffer.alloc(16), len, this.credId, cbor(cose)]);
    const att = cbor(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
    const id = this.credId.toString("base64url");
    return { id, rawId: id, type: "public-key", response: { clientDataJSON: clientData("webauthn.create", challenge, this.origin).toString("base64url"), attestationObject: att.toString("base64url"), transports: ["internal"] } };
  }

  /** navigator.credentials.get() for this challenge (user present + verified, counter increased). */
  assert(challenge: string, userId: string) {
    const c = Buffer.alloc(4); c.writeUInt32BE(++this.counter);
    const authData = Buffer.concat([sha(this.rpId), Buffer.from([0x05]), c]);
    const cdj = clientData("webauthn.get", challenge, this.origin);
    const sig = createSign("sha256").update(Buffer.concat([authData, sha(cdj)])).sign(this.keys.privateKey);
    const id = this.credId.toString("base64url");
    return { id, rawId: id, type: "public-key", response: { clientDataJSON: cdj.toString("base64url"), authenticatorData: authData.toString("base64url"), signature: sig.toString("base64url"), userHandle: Buffer.from(userId).toString("base64url") } };
  }
}
