import type { DatabaseSync } from "node:sqlite";
import { formatMinute, type GenerateFn } from "./life.js";
import { readUserProfile } from "./persona.js";

type MemoryUser = { address: string; participant: string; name: string };

function memoryUser(db: DatabaseSync, profilePath?: string): MemoryUser {
  const profile = readUserProfile(profilePath);
  const field = (pattern: RegExp) => profile.match(pattern)?.[1]?.trim().replace(/^\{(.*)\}$/, "$1").trim() || "";
  const person = db.prepare("SELECT name,call_name FROM people WHERE is_user=1 LIMIT 1").get();
  const clean = (value: string) => /^(나|사용자|user)$/i.test(value) ? "" : value;
  const name = clean(field(/^[-*]\s*이름\s*:[ \t]*([^\r\n]*)/m)) || clean(String(person?.name || ""));
  const address = clean(field(/^[-*]\s*(?:캐릭터가 부르는 )?(?:호칭|애칭|별명)(?:\s*\([^)]*\))?\s*:[ \t]*([^\r\n]*)/m))
    || clean(String(person?.call_name || "")) || name;
  return {name, address, participant: name && name !== address ? `${name} (${address})` : address};
}

function nameInMemory(text: string, address: string): string {
  if (!address) return text;
  const code = address.charCodeAt(address.length-1);
  const jong = code >= 0xac00 && code <= 0xd7a3 ? (code - 0xac00) % 28 : 0;
  const particles: Record<string,string> = {
    가: jong ? "이" : "가", 는: jong ? "은" : "는", 를: jong ? "을" : "를",
    와: jong ? "과" : "와", 로: jong && jong !== 8 ? "으로" : "로",
    라고: jong ? "이라고" : "라고", 라는: jong ? "이라는" : "라는", 였다: jong ? "이었다" : "였다",
  };
  // Match quoted spans first so that words in direct speech remain verbatim.
  return text.replace(/“[^”]*”|‘[^’]*’|"[^"\n]*"|'[^'\n]*'|(?<![\p{L}\p{N}_])사용자(에게|한테|께|에서|보다|처럼|까지|부터|조차|마저|라고|라는|였다|이다|의|가|는|를|와|로|도|만|랑|님)?/gu,
    (match, suffix: string | undefined, offset: number) => {
      if (!match.startsWith("사용자") || (!suffix && /^[\p{L}\p{N}_]/u.test(text.slice(offset+match.length)))) return match;
      return address + (particles[suffix || ""] ?? suffix ?? "");
    });
}

export function migrateMemoryUser(db: DatabaseSync, profilePath?: string): number {
  const user = memoryUser(db,profilePath);
  if (!user.address) return 0;
  db.exec("SAVEPOINT memory_user");
  try {
    let updated = 0;
    const write = db.prepare("UPDATE memories SET summary=?,keywords=?,people=? WHERE id=?");
    for (const row of db.prepare("SELECT id,summary,keywords,people FROM memories WHERE summary LIKE '%사용자%' OR keywords LIKE '%사용자%' OR people LIKE '%사용자%'").all()) {
      const summary = nameInMemory(String(row.summary),user.address);
      const mapList = (raw: string, people: boolean) => {
        let values: unknown;
        try { values = JSON.parse(raw); } catch { return raw; }
        if (!Array.isArray(values) || !values.every(value=>typeof value==="string")) return raw;
        const mapped = values.map(value => people && value === "사용자" ? user.participant : nameInMemory(value,user.address));
        return mapped.some((value,i)=>value!==values[i]) ? JSON.stringify([...new Set(mapped)]) : raw;
      };
      const keywords = mapList(String(row.keywords),false), people = mapList(String(row.people),true);
      if (summary !== row.summary || keywords !== row.keywords || people !== row.people) {
        write.run(summary,keywords,people,row.id);
        updated++;
      }
    }
    db.exec("RELEASE memory_user");
    return updated;
  } catch (error) {
    db.exec("ROLLBACK TO memory_user; RELEASE memory_user");
    throw error;
  }
}

export type DecayStage = 0 | 1 | 2 | 3 | 4;

export type MemoryRecord = {
  id: number;
  source: "chat" | "life" | "mixed";
  occurred_at: string; // Minute precision YYYY-MM-DD HH:MM (internal reference)
  time_display: string; // Decays: 분 -> 시간 -> 날짜/대략 시기 -> 기억 안 남
  summary: string; // Decays: 상세 -> 요약 -> 특정 단어/단편만 잔존
  keywords: string[];
  people: string[];
  mood: string;
  intensity: number; // 1..10 (9..10 = core memory, never decays)
  is_core: boolean;
  decay_stage: DecayStage;
  last_decayed_at: string;
  created_at: string;
};

const KEEP_LIVE_CHAT = 12;
const KEEP_LIVE_LIFE = 2;
const CONSOLIDATE_CHAT_THRESHOLD = 28;
const CONSOLIDATE_CHAR_THRESHOLD = 6000;
const CORE_INTENSITY_THRESHOLD = 9;

export const DECAY_LABELS: Record<DecayStage, string> = {
  0: "선명",
  1: "분 소멸 (시간대)",
  2: "시간 소멸 (날짜)",
  3: "디테일 소멸",
  4: "단어·단편만 잔존",
};

function parseMinuteMs(stamp: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(stamp);
  if (!m) return 0;
  return new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    Number(m[4]),
    Number(m[5]),
  ).getTime();
}

function clampIntensity(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 3;
  return Math.max(1, Math.min(10, Math.round(n)));
}

function normalizeStringList(value: unknown, max = 5): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => String(v ?? "").trim())
    .filter((v) => v.length > 0)
    .slice(0, max);
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const cleaned = raw
    .replace(/```json\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    const parsed = JSON.parse(cleaned.slice(start, end + 1));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function scrubExactTimeAndNumbers(text: string): string {
  return text
    .replace(/(?<!\d)\d{4}[-./]\d{1,2}[-./]\d{1,2}(?!\d)/g, "예전 어느 날")
    .replace(/(?<!\d)\d{4}년\s*\d{1,2}월\s*\d{1,2}일/g, "예전 어느 날")
    .replace(/(?<!\d)\d{1,2}월\s*\d{1,2}일/g, "어느 날")
    .replace(/(?<!\d)\d{1,2}:\d{2}(?!\d)/g, "어느 시각")
    .replace(/\d{1,2}시\s*\d{1,2}분/g, "몇 시쯤");
}

function firstSentenceOrClause(text: string, maxChars: number): string {
  const cleaned = scrubExactTimeAndNumbers(text).trim();
  const sentences = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const first = sentences[0] ?? cleaned;
  if (first.length <= maxChars) return first;
  const clause = first.split(/[,，·—-]/)[0]?.trim() ?? first;
  if (clause.length >= 12 && clause.length <= maxChars) return clause + "…";
  return first.slice(0, maxChars).trim() + "…";
}

function sourceLabel(source: MemoryRecord["source"]): string {
  if (source === "life") return "혼자 겪은 일상";
  if (source === "chat") return "대화로 나눈 이야기";
  return "일상·대화 복합";
}

export function maskMemorySummaryByStage(mem: MemoryRecord): {
  summaryText: string;
  keywordsToShow: string[];
  showPeople: boolean;
} {
  if (mem.is_core || mem.decay_stage === 0) {
    return {
      summaryText: mem.summary,
      keywordsToShow: mem.keywords,
      showPeople: true,
    };
  }
  if (mem.decay_stage === 1) {
    // Stage 1: 분 단위 시각·세부 숫자 흐릿해짐, 전체 맥락은 유지
    return {
      summaryText: scrubExactTimeAndNumbers(mem.summary),
      keywordsToShow: mem.keywords.slice(0, 4),
      showPeople: true,
    };
  }
  if (mem.decay_stage === 2) {
    // Stage 2: 시간 소멸 · 큰 줄기(첫 문장) 위주로만 남고 부수적 세부는 소멸
    return {
      summaryText: firstSentenceOrClause(mem.summary, 95),
      keywordsToShow: mem.keywords.slice(0, 3),
      showPeople: true,
    };
  }
  if (mem.decay_stage === 3) {
    // Stage 3: 구체적 상황 디테일 소멸 · 짧은 핵심 인상 한 구절만 잔존
    return {
      summaryText: firstSentenceOrClause(mem.summary, 48),
      keywordsToShow: mem.keywords.slice(0, 2),
      showPeople: false,
    };
  }
  // Stage 4: 문장 서사 소멸 · 단편 키워드만 잔존
  const frags = mem.keywords.slice(0, 2);
  return {
    summaryText:
      frags.length > 0
        ? `구체적인 전후 맥락은 잊혔고 단편만 어렴풋이 남음 (${frags.join(" · ")})`
        : `구체적인 내용은 잊혔고 아주 희미한 인상만 남음`,
    keywordsToShow: [],
    showPeople: false,
  };
}

function formatHourDisplay(occurredAt: string): string {
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}):\d{2}$/.exec(occurredAt);
  if (!m) return occurredAt;
  const h = Number(m[2]);
  const ampm = h < 12 ? "오전" : "오후";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${m[1]} ${ampm} ${h12}시쯤`;
}

function formatDayDisplay(occurredAt: string, now: Date): string {
  const ms = parseMinuteMs(occurredAt);
  if (ms <= 0) return "예전 어느 날";
  const diffDays = Math.floor((now.getTime() - ms) / (24 * 60 * 60 * 1000));
  if (diffDays <= 0) return `${occurredAt.slice(0, 10)} (오늘)`;
  if (diffDays === 1) return "어제쯤";
  if (diffDays <= 6) return `${diffDays}일 전쯤`;
  if (diffDays <= 28) return `${Math.max(1, Math.round(diffDays / 7))}주 전쯤`;
  if (diffDays <= 365) return `${Math.max(1, Math.round(diffDays / 30))}달 전쯤`;
  return `${Math.max(1, Math.round(diffDays / 365))}년 전쯤`;
}

/**
 * Computes the target decay stage (0..4) independently for a single memory
 * based on its elapsed hours and emotional intensity.
 * Core memories (intensity >= 9) NEVER decay (always stage 0).
 */
export function computeTargetDecayStage(
  intensity: number,
  isCore: boolean,
  elapsedHours: number,
): DecayStage {
  if (isCore || intensity >= CORE_INTENSITY_THRESHOLD) return 0;
  if (elapsedHours <= 0) return 0;

  // Approximate real-world retention horizon before reaching stage 4 (fragments only):
  // 1~4: hours to ~2 weeks (fades quickly)
  // 5: several months (~4 months)
  // 6: 5+ years
  // 7~8: 10+ years
  const stage4HoursByIntensity: Record<number, number> = {
    1: 24, // 1 day
    2: 72, // 3 days
    3: 168, // 1 week
    4: 336, // 2 weeks
    5: 24 * 120, // ~4 months
    6: 24 * 365 * 5, // ~5 years
    7: 24 * 365 * 10, // ~10 years
    8: 24 * 365 * 15, // ~15 years
  };
  const fullSpan = stage4HoursByIntensity[Math.max(1, Math.min(8, Math.round(intensity)))] ?? 168;
  const ratio = elapsedHours / fullSpan;

  if (ratio >= 1.0) return 4; // 최종: 특정 단어/단편만 잔존
  if (ratio >= 0.5) return 3; // 상황 디테일 소멸
  if (ratio >= 0.18) return 2; // 시간 소멸 (날짜/대략적 시기)
  if (ratio >= 0.05) return 1; // 분 소멸 (시간 단위)
  return 0; // 선명 (분 단위)
}

export function initMemoryTables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      time_display TEXT NOT NULL,
      summary TEXT NOT NULL,
      keywords TEXT NOT NULL DEFAULT '[]',
      people TEXT NOT NULL DEFAULT '[]',
      mood TEXT NOT NULL DEFAULT '',
      intensity INTEGER NOT NULL,
      is_core INTEGER NOT NULL DEFAULT 0,
      decay_stage INTEGER NOT NULL DEFAULT 0,
      last_decayed_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);

  // Safely add `archived` column to `chat` table if missing
  const chatCols = db
    .prepare("PRAGMA table_info(chat)")
    .all() as Array<{ name: string }>;
  if (!chatCols.some((c) => c.name === "archived")) {
    db.exec("ALTER TABLE chat ADD COLUMN archived INTEGER NOT NULL DEFAULT 0");
  }
}

function rowToMemory(r: Record<string, unknown>): MemoryRecord {
  let keywords: string[] = [];
  let people: string[] = [];
  try {
    keywords = normalizeStringList(JSON.parse(String(r.keywords || "[]")), 5);
  } catch {
    keywords = [];
  }
  try {
    people = normalizeStringList(JSON.parse(String(r.people || "[]")), 5);
  } catch {
    people = [];
  }
  const stageNum = Math.max(0, Math.min(4, Number(r.decay_stage ?? 0)));
  return {
    id: Number(r.id),
    source:
      r.source === "chat" || r.source === "life" || r.source === "mixed"
        ? r.source
        : "mixed",
    occurred_at: String(r.occurred_at),
    time_display: String(r.time_display),
    summary: String(r.summary),
    keywords,
    people,
    mood: String(r.mood ?? ""),
    intensity: clampIntensity(r.intensity),
    is_core: Number(r.is_core) === 1,
    decay_stage: stageNum as DecayStage,
    last_decayed_at: String(r.last_decayed_at ?? ""),
    created_at: String(r.created_at ?? ""),
  };
}

export function getMemories(db: DatabaseSync, limit = 30): MemoryRecord[] {
  const rows = db
    .prepare(
      `SELECT id, source, occurred_at, time_display, summary, keywords, people, mood, intensity, is_core, decay_stage, last_decayed_at, created_at
       FROM memories
       ORDER BY is_core DESC, id DESC
       LIMIT ?`,
    )
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map(rowToMemory);
}

export function getMemoryCount(db: DatabaseSync): number {
  const row = db.prepare("SELECT COUNT(*) AS c FROM memories").get() as {
    c: number;
  };
  return Number(row?.c ?? 0);
}

function extractSearchTerms(text: string): string[] {
  const cleaned = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 2);
  return [...new Set(cleaned)].slice(0, 14);
}

export class MemoryStore {
  constructor(
    private readonly db: DatabaseSync,
    private readonly generate: GenerateFn,
    private readonly userProfilePath?: string,
  ) {
    initMemoryTables(db);
  }

  /**
   * Returns true when unarchived chat + life context has grown large enough
   * to be compressed and consolidated into long-term memory during idle time.
   */
  shouldConsolidate(): boolean {
    const chatStats = this.db
      .prepare(
        "SELECT COUNT(*) AS cnt, COALESCE(SUM(LENGTH(body)), 0) AS chars FROM chat WHERE archived = 0",
      )
      .get() as { cnt: number; chars: number };
    const lifeStats = this.db
      .prepare(
        "SELECT COUNT(*) AS cnt, COALESCE(SUM(LENGTH(detail) + LENGTH(scene)), 0) AS chars FROM life_log WHERE archived = 0",
      )
      .get() as { cnt: number; chars: number };

    const archivableChat = Math.max(0, Number(chatStats.cnt) - KEEP_LIVE_CHAT);
    const archivableLife = Math.max(0, Number(lifeStats.cnt) - KEEP_LIVE_LIFE);
    if (archivableChat + archivableLife < 6) return false;

    const totalChars = Number(chatStats.chars) + Number(lifeStats.chars);
    return (
      Number(chatStats.cnt) >= CONSOLIDATE_CHAT_THRESHOLD ||
      totalChars >= CONSOLIDATE_CHAR_THRESHOLD
    );
  }

  /**
   * Returns true when there are unarchived chats or life logs from before `today` (YYYY-MM-DD).
   */
  hasUnarchivedBeforeDay(today: string): boolean {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today);
    if (!m) return false;
    const todayStartSec =
      new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0).getTime() / 1000;
    const chatCnt = Number(
      (
        this.db
          .prepare("SELECT COUNT(*) AS cnt FROM chat WHERE archived = 0 AND t < ?")
          .get(todayStartSec) as { cnt: number } | undefined
      )?.cnt ?? 0,
    );
    const lifeCnt = Number(
      (
        this.db
          .prepare(
            "SELECT COUNT(*) AS cnt FROM life_log WHERE archived = 0 AND occurred_at < ?",
          )
          .get(today) as { cnt: number } | undefined
      )?.cnt ?? 0,
    );
    return chatCnt > 0 || lifeCnt > 0;
  }

  /**
   * Consolidates older unarchived chat + life logs into long-term `memories`,
   * marks source rows archived, and runs an independent decay pass across existing memories.
   * When `options.beforeDay` (YYYY-MM-DD) is provided (day rollover), consolidates items strictly
   * before that day regardless of idle size thresholds.
   */
  async consolidate(
    personaContent: string,
    characterName: string,
    now = new Date(),
    options?: { beforeDay?: string; keepLiveChat?: number; keepLiveLife?: number },
  ): Promise<{ created: number; decayed: number }> {
    const beforeDay = options?.beforeDay;
    let chatToArchive: Array<{ id: number; t: number; role: string; body: string }> = [];
    let lifeToArchive: Array<{
      id: number;
      occurred_at: string;
      activity: string;
      detail: string;
      mood: string;
      intensity: number;
      keywords: string;
      people_json: string;
    }> = [];

    if (beforeDay && /^(\d{4})-(\d{2})-(\d{2})$/.test(beforeDay)) {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(beforeDay)!;
      const beforeDayStartSec =
        new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 0, 0, 0).getTime() / 1000;
      const keepChat = Math.max(0, options?.keepLiveChat ?? 0);
      const keepLife = Math.max(0, options?.keepLiveLife ?? 0);

      const allUnarchivedChats = this.db
        .prepare(
          "SELECT rowid AS id, t, role, body FROM chat WHERE archived = 0 ORDER BY rowid ASC",
        )
        .all() as Array<{ id: number; t: number; role: string; body: string }>;
      const protectedChatIds = new Set(
        keepChat > 0 ? allUnarchivedChats.slice(-keepChat).map((c) => c.id) : [],
      );
      chatToArchive = allUnarchivedChats.filter(
        (c) => Number(c.t) < beforeDayStartSec && !protectedChatIds.has(c.id),
      );

      const prevUnarchivedLife = this.db
        .prepare(
          "SELECT id, occurred_at, activity, detail, mood, intensity, keywords, people_json FROM life_log WHERE archived = 0 AND occurred_at < ? ORDER BY id ASC",
        )
        .all(beforeDay) as typeof lifeToArchive;
      lifeToArchive =
        keepLife > 0 && prevUnarchivedLife.length > keepLife
          ? prevUnarchivedLife.slice(0, prevUnarchivedLife.length - keepLife)
          : keepLife > 0
            ? []
            : prevUnarchivedLife;
    } else {
      const unarchivedChats = this.db
        .prepare(
          "SELECT rowid AS id, t, role, body FROM chat WHERE archived = 0 ORDER BY rowid ASC",
        )
        .all() as Array<{ id: number; t: number; role: string; body: string }>;

      const unarchivedLife = this.db
        .prepare(
          "SELECT id, occurred_at, activity, detail, mood, intensity, keywords, people_json FROM life_log WHERE archived = 0 ORDER BY id ASC",
        )
        .all() as typeof lifeToArchive;

      const keepChat = Math.max(0, options?.keepLiveChat ?? KEEP_LIVE_CHAT);
      const keepLife = Math.max(0, options?.keepLiveLife ?? KEEP_LIVE_LIFE);

      chatToArchive =
        unarchivedChats.length > keepChat
          ? unarchivedChats.slice(0, unarchivedChats.length - keepChat)
          : [];
      lifeToArchive =
        unarchivedLife.length > keepLife
          ? unarchivedLife.slice(0, unarchivedLife.length - keepLife)
          : [];
    }

    if (chatToArchive.length === 0 && lifeToArchive.length === 0) {
      const decayed = await this.decayPass(personaContent, characterName, now);
      return { created: 0, decayed };
    }

    const user = memoryUser(this.db,this.userProfilePath);
    const chatLines = chatToArchive.map((c) => {
      const who = c.role === "user" ? user.participant || "대화 상대" : characterName;
      return `- [${formatMinute(new Date(Number(c.t) * 1000))}] ${who}: ${c.body}`;
    });
    const lifeLines = lifeToArchive.map(
      (l) =>
        `- [${l.occurred_at}] ${l.activity}: ${l.detail} (기분: ${l.mood}, 강렬함: ${l.intensity}/10)`,
    );

    const personaHint = personaContent
      ? personaContent.split(/^#\s*Example Dialogues/im)[0].trim().slice(0, 700)
      : "";

    const prompt = [
      `너는 '${characterName}'의 장기 기억 정리기다.`,
      user.address ? `상대방을 지칭하는 요약과 핵심어에는 평소 호칭 ${JSON.stringify(user.address)}을 쓰고 인물 목록에는 ${JSON.stringify(user.participant)}을 쓴다. 상대가 등장한 기억에만 적용하고 인용한 말과 다른 사람의 호칭을 보존한다.`
        : "대화 상대의 이름이 미등록이면 대화에서 실제로 부른 것으로 확인되는 호칭을 사용한다. 근거가 없는 이름이나 애칭을 만들지 않는다.",
      personaHint ? `캐릭터 성격 참고:\n${personaHint}` : "",
      chatLines.length ? `정리할 사용자 대화 기록:\n${chatLines.join("\n")}` : "",
      lifeLines.length ? `정리할 일상 기록:\n${lifeLines.join("\n")}` : "",
      ``,
      `규칙:`,
      `- 사용자에 대한 개인 정보는 사용자 본인이 직접 밝힌 내용만 남긴다. 캐릭터의 추측·질문·일기는 사용자의 진술로 바꾸지 않는다. 부정, 제삼자 이야기, 과거와 현재의 구분, 사용자의 정정을 보존한다.`,
      `- 사소한 반복(단순 인사, 별일 없는 일상)은 과감히 합치거나 낮은 강렬함(1~3)으로 요약하고, 의미 있는 대화·감정·사건·약속 위주로 2~6개의 기억 조각(memories)으로 정리하라.`,
      `- occurred_at은 반드시 분 단위 "YYYY-MM-DD HH:MM" 형식(초 단위 이하 제외)으로 기록한다.`,
      `- intensity는 1~10 정수이며 매우 보수적으로 판정한다. 대다수의 일상·잡담·꿈은 1~3, 다소 인상적인 일은 4, 꽤 특별한 일은 5이며, 6 이상은 정말 이례적이고 강렬한 사건이 아니면 주지 마라(9~10은 평생 남는 영구 핵심 기억으로 극히 드묾).`,
      `- keywords는 나중에 이 기억이 흐릿해졌을 때 캐릭터의 성격상 끝까지 남을 특정 단어·짧은 문장·단편 2~4개다.`,
      `- 반드시 아래 JSON 객체 하나만 출력하라:`,
      `memories 배열의 각 객체에 source(chat/life/mixed), occurred_at, summary(1~2문장), keywords, people(실제 관련자), mood, intensity를 기록한다.`,
    ]
      .filter(Boolean)
      .join("\n");

    const raw = await this.generate(
      [
        {
          role: "system",
          content:
            "JSON만 정확하게 출력하는 인간형 장기 기억 정리기다. 모든 값은 한국어로 작성한다.",
        },
        { role: "user", content: prompt },
      ],
      { json: true, maxTokens: 1500 },
    );

    const parsed = extractJsonObject(raw);
    const items = Array.isArray(parsed?.memories) ? parsed.memories : [];
    const nowMin = formatMinute(now);
    const fallbackTime =
      chatToArchive[0]
        ? formatMinute(new Date(Number(chatToArchive[0].t) * 1000))
        : lifeToArchive[0]?.occurred_at || nowMin;

    let created = 0;
    const insertStmt = this.db.prepare(
      `INSERT INTO memories(source, occurred_at, time_display, summary, keywords, people, mood, intensity, is_core, decay_stage, last_decayed_at, created_at)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    );

    this.db.exec("BEGIN");
    try {
      for (const item of items) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        const summary = nameInMemory(String(rec.summary ?? "").trim(),user.address);
        if (!summary) continue;
        const source =
          rec.source === "chat" || rec.source === "life" || rec.source === "mixed"
            ? rec.source
            : "mixed";
        const occurredRaw = String(rec.occurred_at ?? "").trim();
        const occurredAt = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(occurredRaw)
          ? occurredRaw
          : fallbackTime;
        const intensity = clampIntensity(rec.intensity);
        const isCore = intensity >= CORE_INTENSITY_THRESHOLD ? 1 : 0;
        const keywords = normalizeStringList(rec.keywords, 4).map(value=>nameInMemory(value,user.address));
        const people = [...new Set(normalizeStringList(rec.people, 4).map(value =>
          user.address && ["사용자",user.address,user.name].includes(value) ? user.participant : value))];
        const mood = String(rec.mood ?? "").trim();

        insertStmt.run(
          source,
          occurredAt,
          occurredAt, // Stage 0: exact minute precision
          summary,
          JSON.stringify(keywords),
          JSON.stringify(people),
          mood,
          intensity,
          isCore,
          nowMin,
          nowMin,
        );
        created++;
      }

      if (chatToArchive.length > 0) {
        const markChat = this.db.prepare("UPDATE chat SET archived = 1 WHERE rowid = ?");
        for (const c of chatToArchive) markChat.run(c.id);
      }
      if (lifeToArchive.length > 0) {
        const markLife = this.db.prepare("UPDATE life_log SET archived = 1 WHERE id = ?");
        for (const l of lifeToArchive) markLife.run(l.id);
      }
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }

    const decayed = await this.decayPass(personaContent, characterName, now);
    return { created, decayed };
  }

  /**
   * Independently evaluates each non-core memory and advances its decay stage
   * only when its own (elapsedTime, intensity) threshold has been crossed.
   */
  async decayPass(
    personaContent: string,
    characterName: string,
    now = new Date(),
  ): Promise<number> {
    const user = memoryUser(this.db,this.userProfilePath);
    const rows = this.db
      .prepare(
        "SELECT * FROM memories WHERE is_core = 0 AND decay_stage < 4 ORDER BY id ASC",
      )
      .all() as Array<Record<string, unknown>>;

    let updated = 0;
    let llmDecays = 0;
    const nowMin = formatMinute(now);
    const updStmt = this.db.prepare(
      "UPDATE memories SET time_display = ?, summary = ?, decay_stage = ?, last_decayed_at = ? WHERE id = ?",
    );

    for (const rawRow of rows) {
      const mem = rowToMemory(rawRow);
      const occurredMs = parseMinuteMs(mem.occurred_at);
      if (occurredMs <= 0) continue;
      const elapsedHours = (now.getTime() - occurredMs) / (60 * 60 * 1000);
      const targetStage = computeTargetDecayStage(
        mem.intensity,
        mem.is_core,
        elapsedHours,
      );
      if (targetStage <= mem.decay_stage) continue;

      let nextTime = mem.time_display;
      let nextSummary = mem.summary;
      let appliedStage: DecayStage = targetStage;

      if (targetStage === 1) {
        // Stage 1: 분 소멸 -> 시간 단위 + 본문 내 분 단위 시각 마스킹
        nextTime = formatHourDisplay(mem.occurred_at);
        nextSummary = scrubExactTimeAndNumbers(mem.summary);
      } else if (targetStage === 2) {
        // Stage 2: 시간 소멸 -> 날짜/대략적 시기 + 첫 핵심 줄기 위주 축약
        nextTime = formatDayDisplay(mem.occurred_at, now);
        nextSummary = firstSentenceOrClause(mem.summary, 110);
      } else if (targetStage === 3) {
        // Stage 3: 상황 디테일 소멸 (LLM으로 흐릿하게 요약, 회당 최대 5건, 초과 시에도 물리적 축약 적용)
        nextTime = formatDayDisplay(mem.occurred_at, now);
        if (llmDecays < 5) {
          llmDecays++;
          try {
            const compressed = await this.generate(
              [
                {
                  role: "system",
                  content:
                    "오래된 기억에서 구체적 디테일을 지우고 모호한 핵심 인상 한 문장만 남기는 기억 풍화기다. 한 문장 한국어만 출력하라.",
                },
                {
                  role: "user",
                  content: [
                    `캐릭터: ${characterName}`,
                    user.address ? `대화 상대의 기존 호칭 ${JSON.stringify(user.address)}을 보존한다.` : "",
                    personaContent
                      ? `성격 참고: ${personaContent.slice(0, 260)}`
                      : "",
                    `원래 기억: ${mem.summary}`,
                    `핵심 단어: ${mem.keywords.join(", ")}`,
                    `세부 상황과 정확한 시기는 흐릿하게 지우고, "${characterName}"의 성격상 남을 법한 어렴풋한 인상 1문장으로 줄여라.`,
                  ]
                    .filter(Boolean)
                    .join("\n"),
                },
              ],
              { maxTokens: 120 },
            );
            nextSummary = compressed.trim()
              ? scrubExactTimeAndNumbers(compressed.trim())
              : firstSentenceOrClause(mem.summary, 48);
          } catch {
            nextSummary = firstSentenceOrClause(mem.summary, 48);
          }
        } else {
          nextSummary = firstSentenceOrClause(mem.summary, 48);
        }
      } else if (targetStage === 4) {
        // Stage 4: 최종 - 특정 단어/문장/단편만 잔존
        nextTime = "언제였는지 잘 기억 안 남";
        nextSummary =
          mem.keywords.length > 0
            ? `희미하게 남은 기억 조각: ${mem.keywords.slice(0, 2).join(" · ")}`
            : firstSentenceOrClause(mem.summary, 22);
      }

      updStmt.run(nextTime, nameInMemory(nextSummary,user.address), appliedStage, nowMin, mem.id);
      updated++;
    }

    return updated;
  }

  /**
   * Searches long-term memories relevant to the current conversation query.
   */
  recall(queryText: string, limit = 5): MemoryRecord[] {
    const terms = extractSearchTerms(queryText);
    const all = getMemories(this.db, 200);
    if (all.length === 0) return [];

    if (terms.length === 0) {
      // Return top core memories only when no search terms
      return all.filter((m) => m.is_core).slice(0, 2);
    }

    const scored = all
      .map((mem) => {
        const haystack = [
          mem.summary,
          mem.keywords.join(" "),
          mem.people.join(" "),
          mem.mood,
          mem.time_display,
        ]
          .join(" ")
          .toLowerCase();
        let score = 0;
        for (const term of terms) {
          if (mem.keywords.some((k) => k.toLowerCase().includes(term))) {
            score += 4;
          } else if (mem.people.some((p) => p.toLowerCase().includes(term))) {
            score += 3;
          } else if (haystack.includes(term)) {
            score += 2;
          }
        }
        if (score > 0 && mem.is_core) score += 2;
        return { mem, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || b.mem.intensity - a.mem.intensity);

    return scored.slice(0, limit).map((x) => x.mem);
  }

  archivedUserQuotes(recalled: MemoryRecord[]): string {
    const quotes = new Set<string>();
    const lookup = this.db.prepare(
      "SELECT t, body FROM chat WHERE role='user' AND archived=1 AND t>=? AND t<? ORDER BY rowid DESC LIMIT 3",
    );
    for (const memory of recalled) {
      // Only vivid Stage 0 (or permanent core) memories retain verbatim word-for-word user quotes
      if (memory.source === "life" || (!memory.is_core && memory.decay_stage > 0)) continue;
      const start = Date.parse(memory.occurred_at.replace(" ", "T")) / 1000;
      if (!Number.isFinite(start)) continue;
      for (const row of lookup.all(start, start + 60)) {
        const body = String(row.body);
        if (body.length <= 1000) quotes.add(`[${formatMinute(new Date(Number(row.t) * 1000))}] ${JSON.stringify(body)}`);
        if (quotes.size >= 4) break;
      }
      if (quotes.size >= 4) break;
    }
    return quotes.size ? ["사용자 직접 발화 원문 (선명한 기억에 한해 확인된 실제 발언):", ...quotes].join("\n") : "";
  }

  formatRecallBlock(recalled: MemoryRecord[]): string {
    if (recalled.length === 0) return "";
    const lines = recalled.map((m) => {
      const clarity = m.is_core
        ? "핵심 기억·아주 선명"
        : DECAY_LABELS[m.decay_stage];
      const src = sourceLabel(m.source);
      const masked = maskMemorySummaryByStage(m);
      const moodStr = m.mood ? ` / 감정: ${m.mood}` : "";
      const peopleStr =
        masked.showPeople && m.people.length > 0
          ? ` / 관련자: ${m.people.join(", ")}`
          : "";
      const kw =
        masked.keywordsToShow.length > 0
          ? ` [단서: ${masked.keywordsToShow.join(", ")}]`
          : "";
      return `- (${clarity} / 출처: ${src} / 시기: ${m.time_display}${peopleStr}${moodStr}) ${masked.summaryText}${kw}`;
    });
    return [
      "=== 장기 기억 저장소 (출처와 풍화 수준이 반영된 캐릭터의 현재 인지 범위) ===",
      ...lines,
      "풍화로 사라진 세부 사항이나 시점을 임의로 복원·단언하지 않으며, '혼자 겪은 일상'과 '대화로 나눈 이야기'의 주체를 구분한다.",
    ].join("\n");
  }
}
