import { runTalkQuery, talkTools } from "../core/talk-queries.js";
import { DailyPlanGenerationError, extractJsonObject, type GenerateOptions } from "../core/life.js";
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import { request as httpsRequest } from "node:https";
import { appendFileSync, mkdirSync, readFileSync, existsSync, statSync, writeFileSync, renameSync, mkdtempSync, rmSync, rmdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { promisify } from "node:util";
import { basename, dirname, resolve, join } from "node:path";
import { execFile, execFileSync, spawn } from "node:child_process";
import { authorizeRemote } from "./remote.js";
import { Friend } from "../core/friend.js";
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { exportPersona, decodePersona, template, replacePersona, recoverDocuments } from "../core/persona-save.js";
import { reloadMarkdownCache } from "../core/persona.js";
import {
  ensureVapidKeys,
  removePushSubscription,
  savePushSubscription,
} from "./push.js";

const root = resolve(import.meta.dirname, "../..");
const configDir = join(root, "config");
const promptsDir = join(root, "prompts");
const scriptsDir = join(root, "scripts");
const dataDir = join(root, "data");
const defaultModelDirectory = join(homedir(), ".cache", "huggingface", "hub");
const directoryFile = join(dataDir, "model-directory.json");
const llmConfigFile = join(configDir, "llm-config.json");
type ComputeDevice = "gpu" | "cpu";
type LlmSlotConfig = {
  device: ComputeDevice;
  kvOnCpu: boolean;
  ctxSize: number;
  modelPath: string;
};
type LlmConfigFile = {
  modelDirectory: string;
  daily: LlmSlotConfig;
  talk: LlmSlotConfig;
};
function parseSlot(raw: unknown, fallbackDevice: ComputeDevice): LlmSlotConfig {
  if (raw === "gpu" || raw === "cpu") {
    return { device: raw, kvOnCpu: false, ctxSize: 32768, modelPath: "" };
  }
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    const dev: ComputeDevice =
      obj.device === "gpu" || obj.device === "cpu" ? obj.device : fallbackDevice;
    const kvOnCpu = obj.kvOnCpu === true;
    const ctx = Math.round(Number(obj.ctxSize));
    const ctxSize = Number.isFinite(ctx) && ctx >= 2048 ? ctx : 32768;
    const modelPath = typeof obj.modelPath === "string" ? obj.modelPath.trim() : "";
    return { device: dev, kvOnCpu, ctxSize, modelPath };
  }
  return { device: fallbackDevice, kvOnCpu: false, ctxSize: 32768, modelPath: "" };
}
function readLlmConfig(): LlmConfigFile {
  try {
    if (existsSync(llmConfigFile)) {
      const raw = readFileSync(llmConfigFile, "utf8").replace(
        /("(?:modelPath|modelDirectory)"\s*:\s*)"+([^"\r\n]*)"+/gi,
        (_m, prefix: string, val: string) => `${prefix}"${val.trim().replace(/\\/g, "/")}"`,
      );
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      return {
        modelDirectory: typeof parsed?.modelDirectory === "string" ? parsed.modelDirectory.trim() : "",
        daily: parseSlot(parsed?.daily ?? parsed?.dailyDevice, "gpu"),
        talk: parseSlot(parsed?.talk ?? parsed?.talkDevice, "gpu"),
      };
    }
  } catch {
    // ignore malformed config
  }
  return {
    modelDirectory: "",
    daily: { device: "gpu", kvOnCpu: false, ctxSize: 32768, modelPath: "" },
    talk: { device: "gpu", kvOnCpu: false, ctxSize: 32768, modelPath: "" },
  };
}
function saveLlmConfig(patch: { dailyDevice?: ComputeDevice; talkDevice?: ComputeDevice; modelDirectory?: string }): void {
  const cur = readLlmConfig();
  const next: LlmConfigFile = {
    modelDirectory: patch.modelDirectory !== undefined ? patch.modelDirectory : cur.modelDirectory,
    daily: { ...cur.daily, device: patch.dailyDevice ?? cur.daily.device },
    talk: { ...cur.talk, device: patch.talkDevice ?? cur.talk.device },
  };
  mkdirSync(dirname(llmConfigFile), { recursive: true });
  writeFileSync(
    llmConfigFile + ".tmp",
    JSON.stringify(next, null, 2) + "\n",
    "utf8",
  );
  renameSync(llmConfigFile + ".tmp", llmConfigFile);
}
const initialLlmConfig = readLlmConfig();
let modelDirectory: string =
  initialLlmConfig.modelDirectory ||
  (existsSync(directoryFile)
    ? JSON.parse(readFileSync(directoryFile, "utf8")).directory
    : defaultModelDirectory);
let dailyDevice: ComputeDevice = initialLlmConfig.daily.device;
let talkDevice: ComputeDevice = initialLlmConfig.talk.device;
let directoryChanging = false;
let choosingFolder = false;
let choosingPersonaFile = false;

async function choosePersonaExportPath(): Promise<string> {
  const name = friend.getCharacterName().replace(/[<>:"/\\|?*\x00-\x1f]/g, "_").trim() || "ProjectF";
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const { stdout } = await promisify(execFile)("powershell.exe", [
    "-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", join(scriptsDir, "select-persona-save.ps1"),
  ], { windowsHide: true, env: { ...process.env, PROJECTF_EXPORT_FILENAME: `${name}-${timestamp}.projectf.json` } });
  return stdout.trim();
}

async function applyModelDirectory(input: string): Promise<void> {
  const folder = input.trim() || defaultModelDirectory;
  if (!/^[a-z]:[\\/]/i.test(folder) || !statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error("이 PC에 있는 모델 폴더의 전체 경로를 입력하세요.");
  }
  const directory = resolve(folder);
  if (directoryChanging) throw new Error("모델 경로를 적용 중입니다.");
  if (directory.toLowerCase() === modelDirectory.toLowerCase()) return;
  directoryChanging = true;
  try {
    await promisify(execFile)("powershell.exe", ["-NoProfile", "-NonInteractive",
      "-ExecutionPolicy", "Bypass", "-File", join(scriptsDir, "start-haru.ps1"), "-ModelsOnly", "-ReloadModels"],
      { windowsHide: true, env: { ...process.env, PROJECTF_MODEL_DIRECTORY: directory } });
    mkdirSync(dirname(directoryFile), { recursive: true });
    writeFileSync(directoryFile + ".tmp", JSON.stringify({ directory }), "utf8");
    renameSync(directoryFile + ".tmp", directoryFile);
    saveLlmConfig({ modelDirectory: directory });
    modelDirectory = directory;
    broadcastState();
  } catch {
    throw new Error("모델 폴더를 적용하지 못했어요. 생성 상태와 48701/48702 서버를 확인하세요.");
  } finally {
    directoryChanging = false;
  }
}
const port = Number(process.env.PORT || 4173);
const defaultBaseUrl = (
  process.env.LLM_BASE_URL || "http://127.0.0.1:48702/v1"
).replace(/\/+$/, "");
const defaultDailyBaseUrl = (
  process.env.DAILY_LLM_BASE_URL || "http://127.0.0.1:48701/v1"
).replace(/\/+$/, "");

function savedKey(): string {
  if (process.env.LLM_API_KEY) return process.env.LLM_API_KEY;
  if (process.env.UNSLOTH_API_KEY) return process.env.UNSLOTH_API_KEY;
  if (
    !process.env.LOCALAPPDATA ||
    !existsSync(join(process.env.LOCALAPPDATA, "ProjectF", "unsloth-key.dpapi"))
  )
    return "";
  const script =
    "Add-Type -AssemblyName System.Security; $blob=[IO.File]::ReadAllBytes((Join-Path $env:LOCALAPPDATA 'ProjectF/unsloth-key.dpapi')); [Text.Encoding]::UTF8.GetString([Security.Cryptography.ProtectedData]::Unprotect($blob,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser))";
  try {
    return execFileSync(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", script],
      {
        encoding: "utf8",
        windowsHide: true,
        stdio: ["ignore", "pipe", "ignore"],
      },
    ).trim();
  } catch {
    return "";
  }
}

let key = savedKey();
let baseUrl = defaultBaseUrl;
let talkModel = process.env.LLM_MODEL || "";

let connected = false;

let dailyKey = process.env.DAILY_LLM_API_KEY || "";
let dailyBaseUrl = defaultDailyBaseUrl;
let dailyModel = process.env.DAILY_LLM_MODEL || "";
let dailyConnected = false;



function normalizeBaseUrl(raw: string, fallback = defaultBaseUrl): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) return fallback;
  return trimmed.endsWith("/v1") ? trimmed : trimmed + "/v1";
}

async function llmRequestFor(
  targetBase: string,
  targetKey: string,
  path: string,
  body?: unknown,
  timeoutMs = 600000,
  externalSignal?: AbortSignal,
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (targetKey) headers.Authorization = "Bearer " + targetKey;

  const url = new URL(targetBase + path);
  const payload = body ? JSON.stringify(body) : undefined;
  if (payload) headers["Content-Length"] = String(Buffer.byteLength(payload));

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = externalSignal
    ? AbortSignal.any([timeoutSignal, externalSignal])
    : timeoutSignal;

  const { status, text } = await new Promise<{ status: number; text: string }>(
    (resolveReq, rejectReq) => {
      const reqFn = url.protocol === "https:" ? httpsRequest : httpRequest;
      const req = reqFn(
        url,
        {
          method: payload ? "POST" : "GET",
          headers,
          signal,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () =>
            resolveReq({
              status: res.statusCode ?? 0,
              text: Buffer.concat(chunks).toString("utf8"),
            }),
          );
          res.on("error", rejectReq);
        },
      );
      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error("The operation was aborted due to timeout"));
      });
      req.on("error", err => rejectReq(timeoutSignal.aborted && !externalSignal?.aborted
        ? new Error(`모델 응답 대기 시간 ${timeoutMs / 1000}초를 초과했습니다.`, { cause: err })
        : err));
      if (payload) req.write(payload);
      req.end();
    },
  );

  if (status < 200 || status >= 300) {
    throw new Error(
      `LLM 서버 HTTP ${status} (${targetBase}) · 연결 설정을 확인해 주세요.`,
    );
  }
  return JSON.parse(text);
}

function llmRequest(
  path: string,
  body?: unknown,
  timeoutMs = 600000,
  externalSignal?: AbortSignal,
) {
  return llmRequestFor(baseUrl, key, path, body, timeoutMs, externalSignal);
}

const sseClients = new Set<ServerResponse>();

function buildState() {
  return {
    sessionId, personaEditId: editor?.id ?? "", preparing: !!editor || !!operation || !ready, prepareStage, prepareError,
    chat: friend.db
      .prepare("SELECT rowid AS id, * FROM chat WHERE rowid > ? ORDER BY rowid")
      .all(friend.getChatBoundary()),
    life: friend.getLifeState(),
    identity: friend.identity,
    personality: friend.personality,
    attitude: friend.attitude,
    education: friend.life.academicSummary(),
    characterName: friend.getCharacterName(),
    personaHash: friend.getPersonaHash().slice(0, 12),
    baseUrl,
    talkModel,
    talkDevice,
    dailyModel,
    dailyDevice,
    dailyBaseUrl,
    modelDirectory,
    defaultModelDirectory,
    connected,
    dailyConnected,
    allowPersonalHobbies: friend.getAllowPersonalHobbies(),
    busy: friend.chatBusy,
    chatBusy: friend.chatBusy,
    chatTyping: friend.chatTyping,
    lifeBusy: friend.lifeBusy,
    busyReason: friend.busyReason,
    error: friend.error,
  };
}

function broadcastState(): void {
  if (sseClients.size === 0) return;
  const payload = `event: state\ndata: ${JSON.stringify(buildState())}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

async function checkConnection(): Promise<boolean> {
  const prev = connected;
  const prevDaily = dailyConnected;
  try {
    const res = await llmRequest("/models", undefined, 4000);
    connected = Array.isArray(res?.data);
  } catch {
    connected = false;
  }
  const dBase = dailyBaseUrl || baseUrl;
  const dKey = dailyBaseUrl ? dailyKey : key;
  if (dBase === baseUrl) {
    dailyConnected = connected;
  } else {
    try {
      const res = await llmRequestFor(dBase, dKey, "/models", undefined, 4000);
      dailyConnected = Array.isArray(res?.data);
    } catch {
      dailyConnected = false;
    }
  }
  if (connected !== prev || dailyConnected !== prevDaily) broadcastState();
  return connected;
}

function createGenerator(getTarget: () => {
  base: string;
  apiKey: string;
  modelId: string;
  talk?: boolean;
  markConnected: () => void;
}) {
  return async (
    messages: Array<{ role: string; content: string }>,
    options?: GenerateOptions,
  ) => {
    const t = getTarget();
    let id = t.modelId;
    if (!id) {
      const { data } = await llmRequestFor(
        t.base,
        t.apiKey,
        "/models",
        undefined,
        8000,
      );
      if (!Array.isArray(data) || data.length === 0)
        throw new Error(`사용 가능한 모델이 없어요. (${t.base})`);
      if (data.length > 1)
        throw new Error(`설정에서 사용할 모델을 선택해 주세요. (${t.base})`);
      id = data[0].id;
    }
    const queries = t.talk ? options?.queries : undefined;
    const conversation: Array<Record<string, unknown>> = [...messages];
    const maxAttempts = 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const started = Date.now();
      const thinking = options?.thinking === true;
      const payload: Record<string, unknown> = {
        model: id,
        messages: conversation,
        ...(t.talk && { enable_tools: false, enabled_tools: [], mcp_enabled: false }),
        ...(queries && { tools: talkTools }),
        stream: false,
        max_tokens: options?.maxTokens ?? 4096,
        enable_thinking: thinking,
        chat_template_kwargs: { enable_thinking: thinking },
        ...(options?.json
          ? {
              temperature: attempt === 1 ? 0.65 : 0.45,
              presence_penalty: attempt === 1 ? 0.2 : 0.05,
            }
          : {
              temperature: attempt === 1 ? 0.88 : 0.78,
              top_p: 0.92,
              presence_penalty: attempt === 1 ? 0.2 : 0.1,
              frequency_penalty: attempt === 1 ? 0.15 : 0.1,
            }),
      };
      if (options?.json) {
        payload.response_format = options.jsonSchema ? {
          type: "json_schema",
          json_schema: { name: options.dailyPlanDay ? "daily_plan" : "structured_response", strict: true, schema: options.jsonSchema },
        } : { type: "json_object" };
      }
      let choice;
      let usage;
      for (let round = 0; round < 16; round++) {
        const result = await llmRequestFor(t.base, t.apiKey, "/chat/completions", payload, options?.timeoutMs ?? 300000, options?.signal);
        usage = result.usage;
        choice = result.choices?.[0];
        const calls = choice?.message?.tool_calls;
        if (!queries || !Array.isArray(calls) || !calls.length) break;
        conversation.push({ role: "assistant", content: choice.message.content || "", tool_calls: calls });
        for (const call of calls) {
          let content: string;
          try {
            const args = JSON.parse(call.function.arguments || "{}");
            content = runTalkQuery(queries, call.function.name, args ?? {});
          } catch {
            content = "자료 조회에 실패했습니다. 조회 항목과 인자를 확인하세요.";
          }
          conversation.push({ role: "tool", tool_call_id: call.id, name: call.function.name, content });
        }
        if (round === 15) throw new Error("대화 자료 조회를 완료하지 못했습니다.");
      }
      const content = choice?.message?.content;
      const reply = thinking && typeof content === "string"
        ? content.replace(/<think>[\s\S]*?(?:<\/think>|$)/gi, "")
        : content;
      if (options?.dailyPlanDay) {
        const json = extractJsonObject(typeof reply === "string" ? reply : "");
        const blocks = Array.isArray(json?.blocks) ? json.blocks : null;
        const first = blocks?.[0];
        const diagnostic = {
          timestamp: new Date().toISOString(), day: options.dailyPlanDay, model: id, attempt,
          elapsed_ms: Date.now() - started, max_tokens: payload.max_tokens,
          finish_reason: choice?.finish_reason ?? null, usage: usage ?? null,
          reasoning_chars: choice?.message?.reasoning_content?.length ?? null,
          content_chars: typeof reply === "string" ? reply.trim().length : 0,
          json_parsed: json !== null, block_count: blocks?.length ?? null,
          first_block_type: first == null ? null : Array.isArray(first) ? "array" : typeof first,
          first_block_keys: first && typeof first === "object" && !Array.isArray(first) ? Object.keys(first) : null,
        };
        try {
          mkdirSync(join(dataDir, "diagnostics"), { recursive: true });
          appendFileSync(join(dataDir, "diagnostics", "daily-plan-diagnostics.jsonl"), JSON.stringify(diagnostic) + "\n", "utf8");
        } catch (error) {
          console.warn("[Daily plan diagnostics]", error);
        }
      }
      if (typeof reply === "string" && reply.trim()) {
        t.markConnected();
        return reply.trim();
      }
      const reasonLen =
        typeof choice?.message?.reasoning_content === "string"
          ? choice.message.reasoning_content.length
          : 0;
      console.warn(
        `[LLM empty content] attempt=${attempt}/${maxAttempts} model=${id} finish_reason=${choice?.finish_reason ?? "?"} reasoning_len=${reasonLen} usage=${JSON.stringify(usage ?? {})}`,
      );
      if (attempt < maxAttempts) continue;
    }
    throw new Error("응답을 생성하지 못했어요. 잠시 후 다시 보내 주세요.");
  };
}

const agentDailyMdPath = join(promptsDir, "agent_daily.md");
const agentTalkMdPath = join(promptsDir, "agent_talk.md");
const personaMdPath = join(configDir, "persona.md");
const userMdPath = join(configDir, "user.md");

const talkGenerate = createGenerator(() => ({
  base: baseUrl,
  apiKey: key,
  modelId: initialLlmConfig.talk.modelPath ? "" : talkModel,
  talk: true,
  markConnected: () => {
    connected = true;
  },
}));

const dailyGenerate = createGenerator(() => ({
  base: dailyBaseUrl || baseUrl,
  apiKey: dailyBaseUrl ? dailyKey : key,
  modelId: dailyBaseUrl
    ? (initialLlmConfig.daily.modelPath ? "" : dailyModel)
    : (initialLlmConfig.talk.modelPath ? "" : talkModel),
  markConnected: () => {
    dailyConnected = true;
  },
}));

const dbPath = process.env.PROJECTF_DB || join(dataDir, "friend.sqlite3");
const files = { persona: personaMdPath, user: userMdPath };
let ready = false, operation = "", prepareStage = "시작 준비 중", prepareError = "";
let sessionId = randomUUID();
let preparing: Promise<void> | undefined;
let otherRequests = 0;
let reopenAfterRestore = false;

function ensureInitialConfigFiles(): void {
  mkdirSync(configDir, { recursive: true });
  if (!existsSync(llmConfigFile)) {
    writeFileSync(
      llmConfigFile,
      JSON.stringify(
        {
          daily: { device: "gpu", kvOnCpu: false, ctxSize: 32768, modelPath: "" },
          talk: { device: "gpu", kvOnCpu: false, ctxSize: 32768, modelPath: "" },
        },
        null,
        2,
      ) + "\n",
      "utf8",
    );
  }
  if (!existsSync(personaMdPath)) {
    writeFileSync(personaMdPath, template.replace("- 이름: {유하루}", "- 이름: {}"), "utf8");
  }
  if (!existsSync(userMdPath)) {
    writeFileSync(userMdPath, "# User Profile (사용자 정보)\n", "utf8");
  }
}

function openFriend() {
  ensureInitialConfigFiles();
  if (dbPath !== ":memory:") mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  try { recoverDocuments(db, files); } finally { db.close(); }
  reloadMarkdownCache([files.persona, files.user]);
  const instance = new Friend(
  dbPath,
  talkGenerate,
  agentDailyMdPath,
  agentTalkMdPath,
  personaMdPath,
  userMdPath,
  dailyGenerate,
  );
  instance.onChange = broadcastState;
  return instance;
}
let friend = openFriend();
friend.db.exec("CREATE TABLE IF NOT EXISTS persona_editor (id TEXT PRIMARY KEY, directory TEXT NOT NULL)");
let editor = friend.db.prepare("SELECT id, directory FROM persona_editor LIMIT 1").get() as {id:string; directory:string} | undefined;
if (editor) prepareStage = "페르소나 편집 중";
async function openDraft(path: string) {
  const child = spawn("notepad.exe", [path], {detached:true, stdio:"ignore"});
  await new Promise<void>((ok, fail) => { child.once("error", fail); child.once("spawn", ok); });
  child.unref();
}
function discardEditorFiles(directory: string) {
  try {
    for (const name of ["persona.md","backup.json"]) rmSync(join(directory,name),{force:true});
    rmdirSync(directory);
  } catch { /* An editor may still hold the draft. */ }
}

function prepareDay() {
  if (editor || operation || preparing) return preparing;
  ready = false;
  prepareError = "";
  preparing = Promise.resolve().then(async () => {
    try {
      if (reopenAfterRestore) {
        const replacement = openFriend();
        friend.db.close();
        friend = replacement;
        sessionId = randomUUID();
        reopenAfterRestore = false;
      }
      await friend.initializeDay(stage => { prepareStage = stage; broadcastState(); });
      ready = true;
    } catch (err) {
      if (err instanceof DailyPlanGenerationError) {
        console.error("[Daily plan]", err);
        prepareError = "오늘의 일정 계획을 준비하지 못했어요. 다시 시도해 주세요.";
      } else {
        prepareError = err instanceof Error ? err.message : "초기 준비 실패";
      }
    } finally { preparing = undefined; broadcastState(); }
  });
  return preparing;
}

function tickReady() {
  if (editor || !ready || operation) return;
  if (!friend.isDailyReady()) { void prepareDay(); return; }
  friend.tick(connected);
}


talkModel ||= String(
  friend.db.prepare("SELECT value FROM settings WHERE name='talkModel'").get()
    ?.value ?? "",
);
const savedBase = String(
  friend.db.prepare("SELECT value FROM settings WHERE name='baseUrl'").get()
    ?.value ?? "",
);
if (savedBase) {
  const normalizedSaved = normalizeBaseUrl(savedBase, defaultBaseUrl);
  if (normalizedSaved === "http://127.0.0.1:8888/v1") {
    baseUrl = defaultBaseUrl;
    friend.db
      .prepare("INSERT OR REPLACE INTO settings VALUES('baseUrl',?)")
      .run(defaultBaseUrl);
  } else {
    baseUrl = normalizedSaved;
  }
  if (baseUrl !== normalizeBaseUrl(defaultBaseUrl)) key = "";
}

dailyModel ||= String(
  friend.db.prepare("SELECT value FROM settings WHERE name='dailyModel'").get()
    ?.value ?? "",
);
const savedDailyBase = String(
  friend.db
    .prepare("SELECT value FROM settings WHERE name='dailyBaseUrl'")
    .get()?.value ?? "",
);
if (savedDailyBase) {
  const normalizedSavedDaily = normalizeBaseUrl(savedDailyBase, defaultDailyBaseUrl);
  if (normalizedSavedDaily === "http://127.0.0.1:8081/v1") {
    dailyBaseUrl = defaultDailyBaseUrl;
    friend.db
      .prepare("INSERT OR REPLACE INTO settings VALUES('dailyBaseUrl',?)")
      .run(defaultDailyBaseUrl);
  } else {
    dailyBaseUrl = normalizedSavedDaily;
  }
  if (dailyBaseUrl !== normalizeBaseUrl(defaultDailyBaseUrl)) dailyKey = "";
}


const assets: Record<string, [string, string]> = {
  "/": ["public/index.html", "text/html"],
  "/app.webmanifest": ["public/app.webmanifest", "application/manifest+json"],
  "/sw.js": ["public/sw.js", "text/javascript"],
  "/icon-192.png": ["public/icon-192.png", "image/png"],
  "/icon-512.png": ["public/icon-512.png", "image/png"],
  "/style.css": ["public/style.css", "text/css"],
  "/client.js": ["dist/client/client.js", "text/javascript"],
};

async function handle(req: IncomingMessage, res: ServerResponse, remote: boolean) {
  let counted = false;
  const requestSession = sessionId;
  function json(status: number, data: unknown) {
    res
      .writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      })
      .end(JSON.stringify(data));
  }

  const host = req.headers.host;
  if (!remote && host !== "127.0.0.1:" + port && host !== "localhost:" + port)
    return json(403, { error: "로컬 접속 전용" });

  const path = req.url || "/";
  try {
    if (remote && req.headers["x-forwarded-proto"] === "http")
      return json(403, {error: "HTTPS로 접속해 주세요."});
    if (remote && path === "/remote-health" && req.method === "GET")
      return json(200, {service: "projectf-auth-gateway"});
    const installAsset = ["/app.webmanifest", "/icon-192.png", "/icon-512.png"].includes(path) && req.method === "GET";
    if (remote && !installAsset && !(await authorizeRemote(req, res, root))) return;
    if (remote && path === "/api/events") return json(404, {error: "외부 연결은 상태 조회를 사용합니다."});
    if (req.method === "GET" && Object.hasOwn(assets, path)) {
      const [file, type] = assets[path];
      const bytes = readFileSync(join(root, file));
      res.setHeader("Cache-Control", "no-store");
      return res.writeHead(200, { "Content-Type": type }).end(
        remote && path === "/" ? bytes.toString("utf8").replace("<html lang=", '<html data-remote="true" lang=') : bytes
      );
    }
    if (req.method === "GET" && path.startsWith("/api/models")) {
      const u = new URL(path, "http://127.0.0.1");
      const isDaily = u.searchParams.get("target") === "daily";
      const customBase = u.searchParams.get("baseUrl")?.trim() ?? "";
      const tBase = customBase
        ? normalizeBaseUrl(customBase, isDaily ? defaultDailyBaseUrl : defaultBaseUrl)
        : isDaily
          ? dailyBaseUrl || baseUrl
          : baseUrl;
      const tKey =
        tBase === baseUrl ? key : tBase === dailyBaseUrl ? dailyKey : "";
      const { data } = await llmRequestFor(tBase, tKey, "/models", undefined, 5000);
      if (!customBase) {
        if (isDaily) dailyConnected = Array.isArray(data);
        else connected = Array.isArray(data);
      }
      return json(
        200,
        (Array.isArray(data) ? data : []).map((item: { id: string }) => item.id),
      );
    }
    if (req.method === "GET" && path === "/api/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });
      res.write(`event: state\ndata: ${JSON.stringify(buildState())}\n\n`);
      sseClients.add(res);
      req.on("close", () => {
        sseClients.delete(res);
      });
      return;
    }
    if (req.method === "GET" && path === "/api/state") {
      return json(200, buildState());
    }
    if (req.method === "GET" && path === "/api/push/vapid-public-key") {
      const keys = ensureVapidKeys(friend.db);
      return json(200, { publicKey: keys.publicKey });
    }
    if (req.method !== "POST") return json(404, { error: "경로 없음" });
    if (
      req.headers.origin !== (remote ? "https://" : "http://") + host ||
      req.headers["content-type"] !== "application/json"
    )
      return json(403, { error: "요청 출처 확인 실패" });

    let raw = "";
    req.setEncoding("utf8");
    for await (const chunk of req) {
      raw += chunk;
      if (raw.length > (path === "/api/persona/import" ? 256 * 1024 * 1024 : 65536))
        return json(413, { error: "입력이 너무 깁니다." });
    }
    const data = JSON.parse(raw);

    if (requestSession !== sessionId || (req.headers["x-persona-session"] && req.headers["x-persona-session"] !== sessionId))
      return json(409,{ error:"페르소나가 변경되었어요. 화면을 새로고침해 주세요." });
    if (operation) return json(409, { error: "다른 작업을 처리 중이에요. 잠시 후 다시 시도해 주세요." });
    if (editor) {
      if (path === "/api/persona/reopen" && data.editId === editor.id) { await openDraft(join(editor.directory,"persona.md")); return json(200,{ok:true}); }
      if (path !== "/api/persona/finish" && path !== "/api/persona/rollback") return json(409,{error:"페르소나 편집을 먼저 완료하거나 취소해 주세요."});
      if (data.editId !== editor.id) return json(409,{error:"편집 세션이 변경되었어요."});
      const {directory} = editor;
      operation = path;
      try {
        if (path.endsWith("/rollback")) {
          const saved = decodePersona(JSON.parse(readFileSync(join(directory,"backup.json"),"utf8")));
          replacePersona(friend.db,files,saved,undefined,true);
        } else {
          const draft = readFileSync(join(directory,"persona.md"),"utf8").replace(/^\uFEFF/,"").trim();
          if (!draft.replace(/<!--[\s\S]*?-->/g,"").trim()) throw Error("수정된 페르소나 파일이 비어 있어요.");
          replacePersona(friend.db,files,undefined,draft,true);
        }
        editor = undefined;
        ready = false;
        reopenAfterRestore = true;
        discardEditorFiles(directory);
      } catch (error) { return json(400,{error:error instanceof Error ? error.message : "페르소나 편집 처리 실패"});
      } finally { operation = ""; if (!editor) { friend.resumeAfterSave(); void prepareDay(); } broadcastState(); }
      return json(200,{ok:true});
    }
    if (["/api/persona/export","/api/persona/import","/api/persona/reset"].includes(path)) {
      const importing = path.endsWith("/import");
      const exporting = path.endsWith("/export");
      let savePath = "";
      if (exporting && data.chooseLocation === true) {
        if (remote) return json(403, { error: "Windows 저장 창은 서버 PC에서 열 수 있어요." });
        if (choosingFolder || choosingPersonaFile) return json(409, { error: "파일 탐색기 창이 이미 열려 있어요." });
        choosingPersonaFile = true;
        try { savePath = await choosePersonaExportPath(); }
        catch { return json(500, { error: "Windows 저장 창을 열지 못했어요." }); }
        finally { choosingPersonaFile = false; }
        if (!savePath) return json(200, { cancelled: true });
        if (requestSession !== sessionId || editor || operation) {
          return json(409, { error: "페르소나 전환이 끝나면 다시 내보내 주세요." });
        }
      }
      if (otherRequests) return json(409,{error:"진행 중인 요청이 끝나면 다시 시도해 주세요."});
      let restored;
      try { restored = importing ? decodePersona(data) : undefined; }
      catch (err) { return json(400,{error:String(err)}); }
      if (!exporting && !importing && data.confirm !== true) return json(400,{error:"초기화 확인이 필요해요."});
      operation = path;
      prepareStage = exporting ? "페르소나를 내보내고 있어요." : "페르소나 전환을 준비하고 있어요.";
      broadcastState();
      let committed = false;
      try {
        await preparing;
        await friend.pauseForSave();
        if (exporting) {
          const save = exportPersona(friend.db,files);
          const serialized = JSON.stringify(save);
          if (serialized.length > 256 * 1024 * 1024)
            return json(413,{error:"저장 파일이 현재 지원하는 크기(256 MiB)를 초과했어요."});
          if (savePath) {
            const scratch = mkdtempSync(join(dirname(savePath), ".projectf-export-"));
            const pending = join(scratch, "persona.json");
            try {
              writeFileSync(pending, serialized, { encoding: "utf8", flush: true });
              renameSync(pending, savePath);
            } catch {
              return json(400, { error: "선택한 위치에 저장하지 못했어요. 다른 위치를 선택해 주세요." });
            } finally {
              rmSync(pending, { force: true });
              rmdirSync(scratch);
            }
            return json(200, { saved: true, fileName: basename(savePath) });
          }
          return json(200, save);
        }
        if (!importing) {
          const directory = mkdtempSync(join(tmpdir(),"ProjectF-persona-"));
          const id = randomUUID();
          try {
            writeFileSync(join(directory,"backup.json"), JSON.stringify(exportPersona(friend.db,files)), {flush:true});
            const draft = join(directory,"persona.md");
            writeFileSync(draft,template,{flush:true});
            await openDraft(draft);
            friend.db.prepare("INSERT INTO persona_editor VALUES(?,?)").run(id,directory);
            editor = {id,directory};
            prepareStage = "페르소나 편집 중";
            return json(200,{ok:true});
          } catch (error) { discardEditorFiles(directory); throw error; }
        }
        replacePersona(friend.db,files,restored);
        committed = true;
        ready = false;
        reopenAfterRestore = true;
        json(200,{ok:true});
      } catch (err) {
        return json(400,{error:err instanceof Error ? err.message : "파일 작업 실패"});
      } finally {
        operation = "";
        if (!editor) friend.resumeAfterSave();
        if (committed) void prepareDay();
        broadcastState();
      }
      return;
    }
    if (path === "/api/prepare/retry") {
      if (!ready) void prepareDay();
      return json(200,{ok:true});
    }
    if ((!ready || preparing) && (path.startsWith("/api/chat") || path === "/api/reload-docs"))
      return json(409,{error:"오늘의 일정과 페르소나를 준비 중이에요."});
    counted = true;
    otherRequests++;

    if (path === "/api/push/subscribe") {
      try {
        savePushSubscription(friend.db, data);
        return json(200, { ok: true });
      } catch (err) {
        return json(400, { error: err instanceof Error ? err.message : "푸시 구독 실패" });
      }
    }
    if (path === "/api/push/unsubscribe") {
      removePushSubscription(friend.db, typeof data.endpoint === "string" ? data.endpoint : "");
      return json(200, { ok: true });
    }
    if (path === "/api/choose-model-directory") {
      if (remote) return json(403, { error: "모델 폴더는 서버 PC에서 선택해 주세요." });
      if (choosingFolder || choosingPersonaFile) return json(409, { error: "파일 탐색기 창이 이미 열려 있어요." });
      choosingFolder = true;
      try {
        const { stdout } = await promisify(execFile)("powershell.exe", [
          "-NoProfile", "-STA", "-ExecutionPolicy", "Bypass", "-File", join(scriptsDir, "select-model-folder.ps1"),
        ], { windowsHide: true, env: { ...process.env, PROJECTF_MODEL_DIRECTORY: modelDirectory } });
        if (stdout.trim()) await applyModelDirectory(stdout.trim());
        return json(200, { directory: modelDirectory, cancelled: !stdout.trim() });
      } catch (err) {
        return json(400, { error: err instanceof Error ? err.message : "폴더 선택 실패" });
      } finally { choosingFolder = false; }
    }
    if (path === "/api/model-directory" && typeof data.directory === "string") {
      try {
        await applyModelDirectory(data.directory);
        return json(200, { directory: modelDirectory });
      } catch (err) {
        return json(400, { error: err instanceof Error ? err.message : "모델 경로 적용 실패" });
      }
    }
    if (path === "/api/models" && typeof data.baseUrl === "string") {
      const isDaily = data.target === "daily";
      const tBase = normalizeBaseUrl(
        data.baseUrl,
        isDaily ? defaultDailyBaseUrl : defaultBaseUrl,
      );
      const customKey = typeof data.key === "string" ? data.key.trim() : "";
      const tKey =
        customKey ||
        (tBase === baseUrl ? key : tBase === dailyBaseUrl ? dailyKey : "");
      const { data: list } = await llmRequestFor(
        tBase,
        tKey,
        "/models",
        undefined,
        6000,
      );
      return json(
        200,
        (Array.isArray(list) ? list : []).map((item: { id: string }) => item.id),
      );
    } else if (path === "/api/settings" && typeof data.key === "string") {
      const nextBase =
        typeof data.baseUrl === "string"
          ? normalizeBaseUrl(data.baseUrl, defaultBaseUrl)
          : baseUrl;
      const nextDailyBase =
        typeof data.dailyBaseUrl === "string"
          ? data.dailyBaseUrl.trim()
            ? normalizeBaseUrl(data.dailyBaseUrl, defaultDailyBaseUrl)
            : ""
          : dailyBaseUrl;
      const nextTalkModel =
        typeof data.talkModel === "string"
          ? data.talkModel.trim()
          : talkModel;
      const nextDailyModel =
        typeof data.dailyModel === "string"
          ? data.dailyModel.trim()
          : dailyModel;
      const nextTalkDevice: ComputeDevice =
        data.talkDevice === "cpu" || data.talkDevice === "gpu"
          ? data.talkDevice
          : talkDevice;
      const nextDailyDevice: ComputeDevice =
        data.dailyDevice === "cpu" || data.dailyDevice === "gpu"
          ? data.dailyDevice
          : dailyDevice;
      friend.db.exec("BEGIN");
      try {
        if (typeof data.identity === "string") friend.identity = data.identity;
        if (typeof data.value === "string") friend.personality = data.value;
        if (typeof data.attitude === "string") friend.attitude = data.attitude;
        friend.db
          .prepare("INSERT OR REPLACE INTO settings VALUES('baseUrl',?)")
          .run(nextBase);
        friend.db
          .prepare("INSERT OR REPLACE INTO settings VALUES('talkModel',?)")
          .run(nextTalkModel);
        friend.db
          .prepare("INSERT OR REPLACE INTO settings VALUES('dailyBaseUrl',?)")
          .run(nextDailyBase);
        friend.db
          .prepare("INSERT OR REPLACE INTO settings VALUES('dailyModel',?)")
          .run(nextDailyModel);
        friend.db.exec("COMMIT");
      } catch (err) {
        friend.db.exec("ROLLBACK");
        throw err;
      }
      if (nextDailyDevice !== dailyDevice || nextTalkDevice !== talkDevice) {
        saveLlmConfig({ dailyDevice: nextDailyDevice, talkDevice: nextTalkDevice });
      }
      const runtimeChanged =
        nextTalkModel !== talkModel ||
        nextDailyModel !== dailyModel ||
        nextTalkDevice !== talkDevice ||
        nextDailyDevice !== dailyDevice;
      const shouldRestart = data.restart === true && runtimeChanged;
      if (data.key.trim() || nextBase !== baseUrl) key = data.key.trim();
      if (nextDailyBase !== dailyBaseUrl) dailyKey = "";
      baseUrl = nextBase;
      talkModel = nextTalkModel;
      talkDevice = nextTalkDevice;
      dailyBaseUrl = nextDailyBase;
      dailyModel = nextDailyModel;
      dailyDevice = nextDailyDevice;
      friend.retryAfter = 0;
      friend.error = "";
      if (shouldRestart) {
        json(200, { ok: true, restarting: true });
        setTimeout(() => {
          const stopScript = join(scriptsDir, "stop-haru.ps1");
          const startScript = join(scriptsDir, "start-haru.ps1");
          const cmd = `Start-Sleep -Milliseconds 400; & '${stopScript.replace(/'/g, "''")}'; Start-Sleep -Seconds 1; & '${startScript.replace(/'/g, "''")}'`;
          const child = spawn(
            "powershell.exe",
            ["-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", cmd],
            {
              cwd: root,
              detached: true,
              stdio: "ignore",
              windowsHide: false,
            },
          );
          child.unref();
        }, 250);
        return;
      }
      await checkConnection();
      if (!ready && !preparing) void prepareDay(); else tickReady();
      broadcastState();
    } else if (path === "/api/settings/personal-hobbies" && typeof data.enabled === "boolean") {
      const enabled = friend.setAllowPersonalHobbies(data.enabled);
      broadcastState();
      return json(200, { ok: true, enabled });
    } else if (path === "/api/reload-docs") {
      reloadMarkdownCache([
        agentDailyMdPath,
        agentTalkMdPath,
        personaMdPath,
        userMdPath,
      ]);
      try {
        await friend.life.syncPersonaMeta();
        await friend.life.initializeFamilyMembers(new Date());
        await friend.life.syncPersonaBody(new Date());
        await friend.life.initializePersonaDislikes(new Date());
      } catch {
        // Fallback to background tick if daily LLM is temporarily unavailable
      }
      friend.syncUserProfile();
      tickReady();
      broadcastState();
      return json(200, {
        ok: true,
        characterName: friend.getCharacterName(),
        personaHash: friend.getPersonaHash().slice(0, 12),
      });
    } else if (path === "/api/chat/cancel") {
      return json(200, { ok: true, cancelled: friend.cancelChat() });
    } else if (path === "/api/chat/rollback") {
      const fromId =
        typeof data.fromId === "number" ? data.fromId : undefined;
      operation = path;
      try {
        friend.cancelChat();
        await friend.pauseForSave();
        const result = friend.rollbackChat(fromId);
        return json(200, { ok: true, ...result });
      } finally {
        friend.resumeAfterSave();
        operation = "";
        tickReady();
        broadcastState();
      }
    } else if (
      path === "/api/chat/encounter" &&
      typeof data.fromId === "number" &&
      typeof data.inEncounter === "boolean"
    ) {
      const result = friend.setEncounterFrom(data.fromId, data.inEncounter);
      broadcastState();
      return json(200, { ok: true, ...result });
    } else if (
      path === "/api/chat" &&
      typeof data.body === "string" &&
      data.body.trim()
    ) {
      if (!friend.isDailyReady()) {
        return json(409, {
          error:
            "오늘의 계획과 첫 일상 기록이 생성된 뒤에 대화를 시작할 수 있어요.",
        });
      }
      if (!connected) await checkConnection();
      if (operation || editor || preparing || requestSession !== sessionId) {
        return json(409, { error: "다른 작업을 처리 중이에요. 잠시 후 다시 시도해 주세요." });
      }
      if (!connected) {
        return json(409, {
          error: "LLM 서버에 연결되지 않았어요. 설정을 확인해 주세요.",
        });
      }
      friend.handleUserMessage(data.body.trim());
    } else {
      return json(400, { error: "입력을 확인하세요." });
    }
    json(200, { ok: true });
  } catch {
    json(400, { error: "요청을 처리하지 못했어요." });
  } finally { if (counted) otherRequests--; }
}
const server = createServer((req, res) => void handle(req, res, false));
const remotePort = Number(process.env.PROJECTF_REMOTE_PORT || 4174);
createServer((req, res) => void handle(req, res, true))
  .on("error", err => console.error("External listener:", err.message))
  .listen(remotePort, "127.0.0.1");

server.listen(port, "127.0.0.1", async () => {
  console.log(
    `ProjectF · http://127.0.0.1:${port} (Talk: ${baseUrl} | Daily: ${dailyBaseUrl || baseUrl})`,
  );
  void checkConnection();
  void prepareDay();
  setInterval(async () => {
    if (!connected) await checkConnection();
    tickReady();
  }, 15000);
  setInterval(() => {
    for (const client of sseClients) {
      try {
        client.write(": ping\n\n");
      } catch {
        sseClients.delete(client);
      }
    }
  }, 25000);
});
