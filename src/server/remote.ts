import type { IncomingMessage, ServerResponse } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";

const sessions = new Map<string, number>(); // key = sha256(token) hex, value = expiry ms
const REMEMBER_LIFETIME = 30 * 86400; // 30 days
const SESSION_LIFETIME = 86400; // 24 hours (browser session cookie)
const hash = (value: string) => createHash("sha256").update(value).digest();
const hashHex = (value: string) => createHash("sha256").update(value).digest("hex");

const sessionsFile = join(process.env.LOCALAPPDATA || ".", "ProjectF", "remote-sessions.json");
let sessionsLoaded = false;
let encrypted = "";
let expected: Buffer | undefined;
let attempts = 0;
let retryAt = 0;

function loadPersistedSessions(): void {
  if (sessionsLoaded) return;
  sessionsLoaded = true;
  try {
    if (!existsSync(sessionsFile)) return;
    const raw = JSON.parse(readFileSync(sessionsFile, "utf8")) as Record<string, number>;
    const now = Date.now();
    for (const [k, exp] of Object.entries(raw)) {
      if (typeof exp === "number" && exp > now) sessions.set(k, exp);
    }
  } catch {
    // ignore corrupt session store
  }
}

function savePersistedSessions(): void {
  try {
    mkdirSync(dirname(sessionsFile), { recursive: true });
    const now = Date.now();
    const out: Record<string, number> = {};
    for (const [k, exp] of sessions) {
      if (exp > now) out[k] = exp;
    }
    writeFileSync(sessionsFile, JSON.stringify(out), "utf8");
  } catch {
    // ignore write failures
  }
}

function syncAccount() {
  loadPersistedSessions();
  try {
    const blob = readFileSync(join(process.env.LOCALAPPDATA!, "ProjectF", "remote-account.dpapi"), "utf8");
    if (blob === encrypted && expected) return true;
    const accountChanged = Boolean(encrypted && blob !== encrypted);
    if (accountChanged) {
      sessions.clear();
      savePersistedSessions();
    }
    expected = undefined;
    const script = "$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); Add-Type -AssemblyName System.Security; $b=[Convert]::FromBase64String([Console]::In.ReadToEnd()); [Console]::Write([Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($b,$null,'CurrentUser')))";
    const account = JSON.parse(execFileSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      input: blob, encoding: "utf8", windowsHide: true, timeout: 5000, stdio: ["pipe","pipe","ignore"],
    }));
    if (typeof account.id !== "string" || !account.id || typeof account.password !== "string" || !account.password) return false;
    expected = hash(JSON.stringify([account.id, account.password]));
    encrypted = blob;
    attempts = 0;
    return true;
  } catch {
    expected = undefined;
    sessions.clear();
    return false;
  }
}

const cookie = "__Host-projectf";
export async function authorizeRemote(req: IncomingMessage, res: ServerResponse, root: string) {
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("X-Content-Type-Options", "nosniff");
  const deny = (status: number, message: string) => {
    res.writeHead(status, {"Content-Type":"text/plain; charset=utf-8"}).end(message);
    return false;
  };
  if (!syncAccount()) return deny(503, "이 PC에서 외부 접속 계정을 설정해 주세요.");
  const now = Date.now();
  let pruned = false;
  for (const [tokenHash, expiry] of sessions) {
    if (expiry <= now) {
      sessions.delete(tokenHash);
      pruned = true;
    }
  }
  if (pruned) savePersistedSessions();

  const token = req.headers.cookie?.split(/;\s*/).find(v => v.startsWith(cookie + "="))?.slice(cookie.length + 1);
  const tokenHash = token ? hashHex(token) : "";
  const valid = Boolean(tokenHash && sessions.has(tokenHash));
  if (req.method === "POST" && req.headers.origin !== "https://" + req.headers.host)
    return deny(403, "요청 출처 확인 실패");
  if (req.url === "/logout" && req.method === "POST") {
    if (tokenHash) {
      sessions.delete(tokenHash);
      savePersistedSessions();
    }
    res.writeHead(303, {Location:"/", "Set-Cookie":cookie+"=; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT"}).end();
    return false;
  }
  if (req.url === "/login" && req.method === "POST") {
    if (now >= retryAt) { attempts = 0; retryAt = now + 60000; }
    if (attempts >= 15) return deny(429, "잠시 후 다시 로그인해 주세요.");
    if (req.headers["content-type"] !== "application/x-www-form-urlencoded") return deny(415, "지원하지 않는 입력 형식");
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 8192) return deny(413, "입력이 너무 깁니다.");
    }
    const form = new URLSearchParams(body);
    if (!timingSafeEqual(expected!, hash(JSON.stringify([form.get("id"), form.get("password")])))) {
      attempts++;
      res.writeHead(303, {Location:"/login?failed"}).end();
      return false;
    }
    const remember = form.get("remember") === "1";
    const key = randomBytes(32).toString("hex");
    const ttl = remember ? REMEMBER_LIFETIME : SESSION_LIFETIME;
    const expiresAt = now + ttl * 1000;
    sessions.set(hashHex(key), expiresAt);
    if (remember) savePersistedSessions();
    const expiresUtc = new Date(expiresAt).toUTCString();
    const cookieHeader = remember
      ? `${cookie}=${key}; Secure; HttpOnly; SameSite=Lax; Path=/; Max-Age=${ttl}; Expires=${expiresUtc}`
      : `${cookie}=${key}; Secure; HttpOnly; SameSite=Lax; Path=/`;
    res.writeHead(303, {Location:"/", "Set-Cookie": cookieHeader}).end();
    return false;
  }
  if (valid) return true;
  if (req.method === "GET" && ["/", "/login", "/login?failed"].includes(req.url ?? "")) {
    const html = readFileSync(join(root, "public/login.html"), "utf8");
    res.writeHead(200, {"Content-Type":"text/html; charset=utf-8"}).end(html.replace("<!--error-->", req.url?.endsWith("?failed") ? "아이디 또는 비밀번호를 확인하세요." : ""));
    return false;
  }
  return deny(401, "외부 접속에는 로그인이 필요합니다.");
}
