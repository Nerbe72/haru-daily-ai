import {
  createCipheriv,
  createECDH,
  createPrivateKey,
  generateKeyPairSync,
  hkdfSync,
  randomBytes,
  sign,
} from "node:crypto";
import type { DatabaseSync } from "node:sqlite";

export type PushSubscriptionInput = {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
};

export type PushPayload = {
  title: string;
  body: string;
  tag?: string;
};

type VapidKeys = {
  publicKey: string; // base64url 65-byte uncompressed P-256 public key
  privateKeyPem: string; // PKCS8 PEM
};

function toBase64Url(buf: Buffer | Uint8Array): string {
  return Buffer.from(buf)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function fromBase64Url(str: string): Buffer {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "==".slice((str.length + 3) % 4);
  return Buffer.from(padded, "base64");
}

export function initPushTables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
}

export function ensureVapidKeys(db: DatabaseSync): VapidKeys {
  initPushTables(db);
  const pub = String(
    db.prepare("SELECT value FROM settings WHERE name='vapid_public_key'").get()?.value ?? "",
  ).trim();
  const priv = String(
    db.prepare("SELECT value FROM settings WHERE name='vapid_private_key'").get()?.value ?? "",
  ).trim();
  if (pub && priv) {
    return { publicKey: pub, privateKeyPem: priv };
  }

  const { publicKey, privateKey } = generateKeyPairSync("ec", {
    namedCurve: "prime256v1",
  });
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const rawPub = Buffer.concat([
    Buffer.from([0x04]),
    fromBase64Url(jwk.x),
    fromBase64Url(jwk.y),
  ]);
  const publicKeyB64 = toBase64Url(rawPub);
  const privateKeyPem = String(
    privateKey.export({ type: "pkcs8", format: "pem" }),
  );

  db.prepare("INSERT OR REPLACE INTO settings(name, value) VALUES('vapid_public_key', ?)").run(
    publicKeyB64,
  );
  db.prepare("INSERT OR REPLACE INTO settings(name, value) VALUES('vapid_private_key', ?)").run(
    privateKeyPem,
  );
  return { publicKey: publicKeyB64, privateKeyPem };
}

export function savePushSubscription(
  db: DatabaseSync,
  sub: PushSubscriptionInput,
): void {
  initPushTables(db);
  const endpoint = String(sub.endpoint ?? "").trim();
  const p256dh = String(sub.keys?.p256dh ?? "").trim();
  const auth = String(sub.keys?.auth ?? "").trim();
  if (!endpoint || !p256dh || !auth) {
    throw new Error("유효하지 않은 푸시 구독 정보입니다.");
  }
  db.prepare(
    `INSERT OR REPLACE INTO push_subscriptions(endpoint, p256dh, auth, created_at)
     VALUES(?, ?, ?, ?)`,
  ).run(endpoint, p256dh, auth, new Date().toISOString());
}

export function removePushSubscription(
  db: DatabaseSync,
  endpoint: string,
): void {
  initPushTables(db);
  if (!endpoint) return;
  db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").run(endpoint);
}

function buildVapidAuthHeader(endpoint: string, keys: VapidKeys): string {
  const origin = new URL(endpoint).origin;
  const header = toBase64Url(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const claims = toBase64Url(
    Buffer.from(
      JSON.stringify({
        aud: origin,
        exp,
        sub: "mailto:haru@projectf.local",
      }),
    ),
  );
  const signingInput = `${header}.${claims}`;
  const privKeyObj = createPrivateKey(keys.privateKeyPem);
  const sig = sign("sha256", Buffer.from(signingInput), {
    key: privKeyObj,
    dsaEncoding: "ieee-p1363",
  });
  const jwt = `${signingInput}.${toBase64Url(sig)}`;
  return `vapid t=${jwt}, k=${keys.publicKey}`;
}

function encryptAes128Gcm(
  payloadUtf8: string,
  p256dhB64Url: string,
  authB64Url: string,
): Buffer {
  const uaPublic = fromBase64Url(p256dhB64Url);
  const authSecret = fromBase64Url(authB64Url);
  const ecdh = createECDH("prime256v1");
  ecdh.generateKeys();
  const asPublic = ecdh.getPublicKey();
  const ecdhSecret = ecdh.computeSecret(uaPublic);

  const salt = randomBytes(16);
  const keyInfo = Buffer.concat([
    Buffer.from("WebPush: info\0", "utf8"),
    uaPublic,
    asPublic,
  ]);
  const ikm = Buffer.from(hkdfSync("sha256", ecdhSecret, authSecret, keyInfo, 32));
  const cek = Buffer.from(
    hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0", "utf8"), 16),
  );
  const nonce = Buffer.from(
    hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0", "utf8"), 12),
  );

  const plaintext = Buffer.concat([Buffer.from(payloadUtf8, "utf8"), Buffer.from([0x02])]);
  const cipher = createCipheriv("aes-128-gcm", cek, nonce);
  const ciphertext = Buffer.concat([
    cipher.update(plaintext),
    cipher.final(),
    cipher.getAuthTag(),
  ]);

  const rs = Buffer.alloc(4);
  rs.writeUInt32BE(4096, 0);
  const header = Buffer.concat([
    salt,
    rs,
    Buffer.from([asPublic.length]),
    asPublic,
  ]);
  return Buffer.concat([header, ciphertext]);
}

async function sendSinglePush(
  sub: { endpoint: string; p256dh: string; auth: string },
  payload: PushPayload,
  keys: VapidKeys,
): Promise<"ok" | "gone" | "error"> {
  try {
    const body = encryptAes128Gcm(JSON.stringify(payload), sub.p256dh, sub.auth);
    const authHeader = buildVapidAuthHeader(sub.endpoint, keys);
    const res = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Encoding": "aes128gcm",
        "Content-Length": String(body.length),
        TTL: "86400",
        Urgency: "high",
        Authorization: authHeader,
      },
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 404 || res.status === 410) return "gone";
    return res.ok ? "ok" : "error";
  } catch {
    return "error";
  }
}

export async function broadcastWebPush(
  db: DatabaseSync,
  payload: PushPayload,
): Promise<void> {
  initPushTables(db);
  const subs = db
    .prepare("SELECT endpoint, p256dh, auth FROM push_subscriptions")
    .all() as Array<{ endpoint: string; p256dh: string; auth: string }>;
  if (subs.length === 0) return;

  const keys = ensureVapidKeys(db);
  await Promise.all(
    subs.map(async (sub) => {
      const outcome = await sendSinglePush(sub, payload, keys);
      if (outcome === "gone") {
        removePushSubscription(db, sub.endpoint);
      }
    }),
  );
}
