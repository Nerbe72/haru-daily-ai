import { academicDay, academicPlanKey, educationSummary, ensureEducation, readEducation } from "./education.js";
import { setTimeout as delay } from "node:timers/promises";
import type { DatabaseSync } from "node:sqlite";
import {
  getEffectivePersona,
  getPersonaMeta,
  getRandomPersonaContent,
  readMarkdownFile,
  readPersonaFile,
  readUserProfile,
  savePersonaMeta,
  saveRandomPersonaContent,
  type PersonaMetaRecord,
} from "./persona.js";

export type PeriodId = "dawn" | "morning" | "afternoon" | "evening" | "night";

export type RelationType =
  | "family"
  | "first_met"
  | "awkward"
  | "acquaintance"
  | "close"
  | "very_close"
  | "trusted"
  | "lover"
  | "soulmate";

export type HaruProfile = {
  identity: string;
  personality: string;
  attitude: string;
};

export type PersonRecord = {
  id: number;
  name: string;
  call_name: string;
  role: string;
  gender: string;
  personality: string;
  speech_style: string;
  relation: RelationType;
  note: string;
  first_met_at: string;
  last_seen_at: string;
  meet_count: number;
  affinity: number;
  is_user: boolean;
  in_encounter: boolean;
  is_dating: boolean;
  dating_since: string;
};

export type ScenePerson = {
  name: string;
  call_name?: string;
  role: string;
  relation: RelationType;
};

export type PlanSlot = {
  period: PeriodId;
  summary: string;
};

export type PersonaDetailRecord = {
  id: number;
  category: "like" | "dislike" | "habit" | "detail";
  key: string;
  value: string;
  source: "chat" | "life";
  updated_at: string;
};

export type PersonaDriftRecord = {
  id: number;
  trait: string;
  category: "personality" | "speech" | "habit";
  progress: number; // 0..100 (100 = fully shifted)
  user_agreed: boolean;
  locked: boolean;
  note: string;
  started_at: string;
  updated_at: string;
};

export type PersonaBackstoryRecord = {
  id: number;
  period_label: string;
  topic: string;
  summary: string;
  intensity: number; // 5..10
  is_core: boolean; // intensity >= 9
  decay_stage: 0 | 1 | 2 | 3 | 4;
  created_at: string;
  last_decayed_at: string;
};

export type PersonaBodyRecord = {
  persona_hash: string;
  height_cm: number;
  weight_kg: number;
  build: string;
  stride_cm: number;
  walk_speed_kmh: number;
  inferred_fields: string[];
  updated_at: string;
};

export type PlaceRecord = {
  id: number;
  name: string;
  category: string;
  is_real_landmark: boolean;
  note: string;
  created_at: string;
};

export type PlaceRouteRecord = {
  id: number;
  from_place: string;
  to_place: string;
  distance_km: number;
  walk_min: number;
  transit_min: number;
  transit_detail: string;
  created_at: string;
};

export type WorldMapState = {
  places: PlaceRecord[];
  routes: PlaceRouteRecord[];
};

export type RoutineImportance = "high" | "normal" | "low";
function routineImportance(value: unknown): RoutineImportance {
  return value === "high" || value === "low" ? value : "normal";
}
export type FixedRoutineRecord = {
  importance: RoutineImportance;
  id: number;
  name: string;
  category: string;
  detail: string;
  days: string[]; // e.g. ["월", "수", "금"]
  start_time: string; // "HH:MM"
  end_time: string; // "HH:MM"
  can_reply: boolean;
  busy_reason: string;
  start_day: string; // "YYYY-MM-DD"
  end_day: string; // "YYYY-MM-DD" or ""
  status: "active" | "ended";
  note: string;
  created_at: string;
};

export type SubScheduleBlock = {
  kind?: "activity" | "preparation" | "travel";
  start: string; // "HH:MM"
  end: string; // "HH:MM"
  title: string;
  detail: string;
  can_reply: boolean;
  busy_reason: string;
  rigidity?: ScheduleRigidity | "free";
  location?: string;
};

export type ScheduleBlock = {
  kind?: SubScheduleBlock["kind"];
  order?: number; // 0-based sequential index on the day's timeline
  day_offset?: -1 | 0; // -1 = carried over from yesterday (e.g. 23:30-07:30), 0 = starts today
  start: string; // "HH:MM"
  end: string; // "HH:MM"
  title: string;
  detail: string;
  can_reply: boolean;
  busy_reason: string;
  rigidity?: ScheduleRigidity | "free";
  is_sleep?: boolean;
  sleep_start_unrecorded?: boolean;
  location?: string;
  from_promise?: boolean;
  promise_id?: number;
  mid_sleep_wake?: boolean;
  is_fixed?: boolean;
  is_routine?: boolean;
  routine_importance?: RoutineImportance;
  is_academic?: boolean;
  sub_blocks?: SubScheduleBlock[];
};

export type PromiseRecord = {
  id: number;
  target_day: string; // "YYYY-MM-DD"
  start_time: string; // "HH:MM" or ""
  end_time: string; // "HH:MM" or ""
  title: string;
  detail: string;
  location?: string;
  can_reply: boolean;
  notify_user: boolean;
  notified: boolean;
  occupies_schedule: boolean;
  mode: "replace" | "insert";
  status: "scheduled" | "applied" | "done" | "cancelled";
  created_at: string;
};

export type DailyPlan = {
  day: string;
  created_at: string;
  theme: string;
  blocks: ScheduleBlock[];
  slots?: PlanSlot[];
};

export type AvailabilityState = {
  canReply: boolean;
  reason: string;
  currentBlock: ScheduleBlock | null;
  currentSubBlock?: SubScheduleBlock | null;
  nextBlock: ScheduleBlock | null;
};

export type SleepFatigueState = {
  active: boolean;
  day: string;
  sleep_hours: number;
  sleep_start: string;
  wake_time: string;
  target_early_bedtime: string;
  reason: string;
};

export type LifeStepResult = {
  kind: "plan" | "event";
  wantsToContactUser?: boolean;
  contactHint?: string;
  wakeWantsReply?: boolean;
};

export type LifeLogEntry = {
  id: number;
  day: string;
  period: PeriodId;
  occurred_at: string; // YYYY-MM-DD HH:MM (minute precision)
  activity: string;
  detail: string;
  scene: string; // Novel-style narrative (actions, dialogue, inner thoughts)
  scene_stage: string; // Pacing/progress note for smooth transitions
  next_delay_minutes: number; // 5..20 minutes until next scene
  people: ScenePerson[];
  mood: string;
  intensity: number; // 1..10
  keywords: string[];
  archived: number;
};

export type ActiveChatContext = {
  active: boolean;
  messages: string[];
};

export type LlmMessage = { role: string; content: string };
export type GenerateOptions = {
  jsonSchema?: Record<string, unknown>;
  dailyPlanDay?: string;
  timeoutMs?: number;
  queries?: import("./talk-queries.js").TalkQueries;
  json?: boolean;
  maxTokens?: number;
  signal?: AbortSignal;
  thinking?: boolean;
};
export type GenerateFn = (
  messages: LlmMessage[],
  options?: GenerateOptions,
) => Promise<string>;

export class DailyPlanGenerationError extends Error {}

const PERIOD_LABELS: Record<PeriodId, string> = {
  dawn: "새벽",
  morning: "오전",
  afternoon: "오후",
  evening: "저녁",
  night: "밤",
};

const RELATION_LABELS: Record<RelationType, string> = {
  family: "가족 · 아주 가까운 사이",
  first_met: "첫 조우",
  awkward: "어색한 사이",
  acquaintance: "아는 사이",
  close: "친한 사이",
  very_close: "아주 가까운 사이",
  trusted: "신뢰하는 사이",
  lover: "연인 사이",
  soulmate: "특별한 연인",
};

export function affinityToUserRelation(
  affinity: number,
  isDating = false,
): RelationType {
  if (isDating) {
    return affinity >= 95 ? "soulmate" : "lover";
  }
  // Without actually agreeing to date in chat, affinity tops out at 'trusted'
  if (affinity >= 75) return "trusted";
  if (affinity >= 60) return "very_close";
  if (affinity >= 45) return "close";
  if (affinity >= 30) return "acquaintance";
  if (affinity >= 15) return "awkward";
  return "first_met";
}

function defaultAffinityForRelation(rel: RelationType): number {
  switch (rel) {
    case "family":
      return 60;
    case "soulmate":
      return 96;
    case "lover":
      return 88;
    case "trusted":
      return 78;
    case "very_close":
      return 65;
    case "close":
      return 52;
    case "acquaintance":
      return 35;
    case "awkward":
      return 20;
    default:
      return 10;
  }
}

const MEET_COOLDOWN_MS = 2 * 60 * 60 * 1000; // 2 hours gap = new encounter

const WEEKDAYS = ["일", "월", "화", "수", "목", "금", "토"];

export function formatDay(now: Date): string {
  return [
    now.getFullYear(),
    String(now.getMonth() + 1).padStart(2, "0"),
    String(now.getDate()).padStart(2, "0"),
  ].join("-");
}

/** Minute-precision timestamp (YYYY-MM-DD HH:MM); seconds are intentionally excluded. */
export function formatMinute(now: Date): string {
  return (
    formatDay(now) +
    " " +
    String(now.getHours()).padStart(2, "0") +
    ":" +
    String(now.getMinutes()).padStart(2, "0")
  );
}

export function getPeriod(now: Date): PeriodId {
  const hour = now.getHours();
  if (hour < 7) return "dawn";
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  if (hour < 21) return "evening";
  return "night";
}

export function periodLabel(period: PeriodId): string {
  return PERIOD_LABELS[period];
}

export function relationLabel(relation: RelationType): string {
  return RELATION_LABELS[relation];
}

function normalizeRelation(value: unknown, allowUserTiers = false): RelationType {
  const raw = String(value ?? "").trim().toLowerCase();
  if (raw === "family" || raw.includes("가족")) return "family";
  if (allowUserTiers) {
    if (raw === "soulmate" || raw.includes("특별")) return "soulmate";
    if (raw === "lover" || raw.includes("연인")) return "lover";
    if (raw === "trusted" || raw.includes("신뢰")) return "trusted";
    if (raw === "very_close" || raw.includes("아주 가까")) return "very_close";
  }
  if (raw === "first_met" || raw.includes("첫")) return "first_met";
  if (raw === "awkward" || raw.includes("어색") || raw.includes("불편"))
    return "awkward";
  if (raw === "close" || raw.includes("친한") || raw.includes("가까"))
    return "close";
  if (raw === "acquaintance" || raw.includes("아는")) return "acquaintance";
  return "first_met";
}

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

export function extractJsonObject(raw: string): Record<string, unknown> | null {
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

function clampIntensity(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return 3;
  return Math.max(1, Math.min(10, Math.round(n)));
}

function clampDelayMinutes(value: unknown, maxMinutes = 20, minMinutes = 5): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return Math.min(10, maxMinutes);
  return Math.min(maxMinutes, Math.max(minMinutes, Math.round(n)));
}

function isSleepBlock(block: ScheduleBlock | null): boolean {
  if (!block) return false;
  if (block.is_sleep === true) return true;
  if (block.is_sleep === false) return false;
  const s = parseClockMinutes(block.start);
  const e = parseClockMinutes(block.end);
  return s >= 0 && e >= 0 && s > e && !block.from_promise;
}

function getBlockRemainingMinutes(
  block: ScheduleBlock | null,
  now: Date,
): number {
  if (!block) return 0;
  const range = getBlockTimelineRange(block);
  if (!range) return 0;
  const [absStart, absEnd] = range;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  if (nowMin >= absStart && nowMin < absEnd) {
    return Math.max(0, absEnd - nowMin);
  }
  return 0;
}

function sceneWindow(plan: DailyPlan | null, now: Date) {
  const parent = getCurrentBlock(plan, now);
  const sub = getCurrentSubBlock(parent, now);
  const minute = now.getHours() * 60 + now.getMinutes();
  const next = getNextBlock(plan, now);
  const boundaries = [
    getBlockRemainingMinutes(parent, now),
    sub ? parseClockMinutes(sub.end) - minute : 0,
    ...(parent?.sub_blocks ?? []).map(child => parseClockMinutes(child.start) - minute),
    next ? parseClockMinutes(next.start) - minute : 0,
  ].filter(delta => delta > 0);
  const remaining = boundaries.length ? Math.min(...boundaries) : 0;
  const limit = isSleepBlock(parent) ? 720 : 20;
  return { remaining, maxDelay: Math.min(limit, remaining || limit) };
}

function normalizeKeywords(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((v) => String(v ?? "").trim())
    .filter((v) => v.length > 0)
    .slice(0, 4);
}

function canonicalizePersonName(name: string): string {
  return name.replace(/\s*\([^)]*\)\s*/g, "").trim() || name.trim();
}

function isExactUserMatch(name: string, userName: string): boolean {
  const raw = name.trim();
  const base = canonicalizePersonName(raw);
  if (!base) return false;
  if (base === "나") return true;
  if (userName && userName !== "나") {
    return base.toLowerCase() === userName.trim().toLowerCase();
  }
  return false;
}

function normalizeScenePeople(value: unknown): Array<{
  name: string;
  call_name: string;
  role: string;
  gender: string;
  personality: string;
  speech_style: string;
  relation: RelationType;
  note: string;
  initial_affinity?: number;
  affinity_delta?: number;
  is_recurring_named_person: boolean;
  is_user: boolean;
}> {
  if (!Array.isArray(value)) return [];
  const out: Array<{
    name: string;
    call_name: string;
    role: string;
    gender: string;
    personality: string;
    speech_style: string;
    relation: RelationType;
    note: string;
    initial_affinity?: number;
    affinity_delta?: number;
    is_recurring_named_person: boolean;
    is_user: boolean;
  }> = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const name = String(rec.name ?? "").trim();
    if (!name) continue;
    const role = String(rec.role ?? "").trim() || "주변 인물";
    const relation = normalizeRelation(rec.relation);
    const initAff = Number(rec.initial_affinity);
    const affDelta = Number(rec.affinity_delta);
    out.push({
      name,
      call_name: String(rec.call_name ?? "").trim(),
      role,
      gender: String(rec.gender ?? "").trim(),
      personality: String(rec.personality ?? "").trim(),
      speech_style: String(rec.speech_style ?? "").trim(),
      relation,
      note: String(rec.note ?? "").trim(),
      initial_affinity: Number.isFinite(initAff) ? initAff : undefined,
      affinity_delta: Number.isFinite(affDelta) ? affDelta : undefined,
      is_recurring_named_person: rec.is_recurring_named_person !== false,
      is_user: rec.is_user === true,
    });
  }
  return out.slice(0, 4);
}

export function initLifeTables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS daily_plan (
      day TEXT PRIMARY KEY,
      created_at TEXT NOT NULL,
      theme TEXT NOT NULL,
      plan_json TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS scene_queue (
      due_ms INTEGER PRIMARY KEY,
      context TEXT NOT NULL, raw TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS life_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      day TEXT NOT NULL,
      period TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      activity TEXT NOT NULL,
      detail TEXT NOT NULL,
      scene TEXT NOT NULL DEFAULT '',
      scene_stage TEXT NOT NULL DEFAULT '',
      next_delay_minutes INTEGER NOT NULL DEFAULT 10,
      people_json TEXT NOT NULL DEFAULT '[]',
      mood TEXT NOT NULL,
      intensity INTEGER NOT NULL,
      keywords TEXT NOT NULL DEFAULT '[]',
      archived INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS people (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL,
      relation TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      first_met_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      meet_count INTEGER NOT NULL DEFAULT 1,
      affinity REAL NOT NULL DEFAULT 10,
      is_user INTEGER NOT NULL DEFAULT 0,
      in_encounter INTEGER NOT NULL DEFAULT 0,
      last_encounter_at TEXT NOT NULL DEFAULT '',
      is_dating INTEGER NOT NULL DEFAULT 0,
      dating_since TEXT NOT NULL DEFAULT '',
      gender TEXT NOT NULL DEFAULT '',
      personality TEXT NOT NULL DEFAULT '',
      speech_style TEXT NOT NULL DEFAULT '',
      call_name TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS promises (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      target_day TEXT NOT NULL,
      start_time TEXT NOT NULL DEFAULT '',
      end_time TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      detail TEXT NOT NULL DEFAULT '',
      can_reply INTEGER NOT NULL DEFAULT 1,
      notify_user INTEGER NOT NULL DEFAULT 1,
      notified INTEGER NOT NULL DEFAULT 0,
      mode TEXT NOT NULL DEFAULT 'insert',
      status TEXT NOT NULL DEFAULT 'scheduled',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS persona_drift (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      trait TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL DEFAULT 'personality',
      progress REAL NOT NULL DEFAULT 0,
      user_agreed INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      started_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS persona_details (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL DEFAULT 'detail',
      key TEXT NOT NULL UNIQUE,
      value TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'chat',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS fixed_routines (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '일과',
      detail TEXT NOT NULL DEFAULT '',
      days_json TEXT NOT NULL DEFAULT '[]',
      start_time TEXT NOT NULL,
      end_time TEXT NOT NULL,
      can_reply INTEGER NOT NULL DEFAULT 0,
      busy_reason TEXT NOT NULL DEFAULT '',
      start_day TEXT NOT NULL,
      end_day TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS places (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL DEFAULT '장소',
      is_real_landmark INTEGER NOT NULL DEFAULT 0,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS place_routes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_place TEXT NOT NULL,
      to_place TEXT NOT NULL,
      distance_km REAL NOT NULL DEFAULT 1.0,
      walk_min INTEGER NOT NULL DEFAULT 15,
      transit_min INTEGER NOT NULL DEFAULT 0,
      transit_detail TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      UNIQUE(from_place, to_place)
    );
    CREATE TABLE IF NOT EXISTS persona_body (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      persona_hash TEXT NOT NULL DEFAULT '',
      height_cm REAL NOT NULL DEFAULT 162,
      weight_kg REAL NOT NULL DEFAULT 50,
      build TEXT NOT NULL DEFAULT '보통 체형',
      stride_cm REAL NOT NULL DEFAULT 67,
      walk_speed_kmh REAL NOT NULL DEFAULT 4.3,
      inferred_fields_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS persona_backstory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      period_label TEXT NOT NULL DEFAULT '어릴 적',
      topic TEXT NOT NULL UNIQUE,
      summary TEXT NOT NULL,
      intensity INTEGER NOT NULL DEFAULT 6,
      is_core INTEGER NOT NULL DEFAULT 0,
      decay_stage INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      last_decayed_at TEXT NOT NULL
    );
  `);

  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='pending_scene'").get()) {
    db.exec(`SAVEPOINT migrate_draft;
      INSERT OR IGNORE INTO scene_queue SELECT due_ms, context, raw FROM pending_scene;
      DROP TABLE pending_scene;
      RELEASE migrate_draft;`);
  }
  if (!db.prepare("PRAGMA table_info(fixed_routines)").all().some(c => c.name === "importance")) {
    db.exec("ALTER TABLE fixed_routines ADD COLUMN importance TEXT NOT NULL DEFAULT 'normal'");
  }
  if (!db.prepare("PRAGMA table_info(persona_drift)").all().some(c => c.name === "locked")) {
    db.exec("ALTER TABLE persona_drift ADD COLUMN locked INTEGER NOT NULL DEFAULT 0");
  }
  // Migrate existing life_log tables that predate scene/people_json columns
  const cols = db
    .prepare("PRAGMA table_info(life_log)")
    .all() as Array<{ name: string }>;
  const colNames = new Set(cols.map((c) => c.name));
  if (!colNames.has("scene")) {
    db.exec("ALTER TABLE life_log ADD COLUMN scene TEXT NOT NULL DEFAULT ''");
  }
  if (!colNames.has("scene_stage")) {
    db.exec(
      "ALTER TABLE life_log ADD COLUMN scene_stage TEXT NOT NULL DEFAULT ''",
    );
  }
  if (!colNames.has("next_delay_minutes")) {
    db.exec(
      "ALTER TABLE life_log ADD COLUMN next_delay_minutes INTEGER NOT NULL DEFAULT 10",
    );
  }
  if (!colNames.has("people_json")) {
    db.exec(
      "ALTER TABLE life_log ADD COLUMN people_json TEXT NOT NULL DEFAULT '[]'",
    );
  }

  // Migrate existing promises tables that predate notify_user / notified columns
  const promiseCols = db
    .prepare("PRAGMA table_info(promises)")
    .all() as Array<{ name: string }>;
  const promiseColNames = new Set(promiseCols.map((c) => c.name));
  if (!promiseColNames.has("notify_user")) {
    db.exec(
      "ALTER TABLE promises ADD COLUMN notify_user INTEGER NOT NULL DEFAULT 1",
    );
  }
  if (!promiseColNames.has("notified")) {
    db.exec(
      "ALTER TABLE promises ADD COLUMN notified INTEGER NOT NULL DEFAULT 0",
    );
  }
  if (!promiseColNames.has("plan_before_json")) {
    db.exec(
      "ALTER TABLE promises ADD COLUMN plan_before_json TEXT NOT NULL DEFAULT ''",
    );
  }
  if (!promiseColNames.has("detail_ask_at")) {
    db.exec(
      "ALTER TABLE promises ADD COLUMN detail_ask_at TEXT NOT NULL DEFAULT ''",
    );
  }
  if (!promiseColNames.has("detail_asked")) {
    db.exec(
      "ALTER TABLE promises ADD COLUMN detail_asked INTEGER NOT NULL DEFAULT 0",
    );
  }
  if (!promiseColNames.has("occupies_schedule")) {
    db.exec(
      "ALTER TABLE promises ADD COLUMN occupies_schedule INTEGER NOT NULL DEFAULT 1",
    );
  }
  if (!promiseColNames.has("location")) {
    db.exec(
      "ALTER TABLE promises ADD COLUMN location TEXT NOT NULL DEFAULT ''",
    );
  }

  // Migrate existing people tables that predate affinity / is_user / in_encounter columns
  const peopleCols = db
    .prepare("PRAGMA table_info(people)")
    .all() as Array<{ name: string }>;
  const peopleColNames = new Set(peopleCols.map((c) => c.name));
  if (!peopleColNames.has("affinity")) {
    db.exec("ALTER TABLE people ADD COLUMN affinity REAL NOT NULL DEFAULT 10");
  }
  if (!peopleColNames.has("is_user")) {
    db.exec("ALTER TABLE people ADD COLUMN is_user INTEGER NOT NULL DEFAULT 0");
  }
  if (!peopleColNames.has("in_encounter")) {
    db.exec(
      "ALTER TABLE people ADD COLUMN in_encounter INTEGER NOT NULL DEFAULT 0",
    );
  }
  if (!peopleColNames.has("last_encounter_at")) {
    db.exec(
      "ALTER TABLE people ADD COLUMN last_encounter_at TEXT NOT NULL DEFAULT ''",
    );
  }
  if (!peopleColNames.has("is_dating")) {
    db.exec("ALTER TABLE people ADD COLUMN is_dating INTEGER NOT NULL DEFAULT 0");
  }
  if (!peopleColNames.has("dating_since")) {
    db.exec(
      "ALTER TABLE people ADD COLUMN dating_since TEXT NOT NULL DEFAULT ''",
    );
  }
  if (!peopleColNames.has("gender")) {
    db.exec("ALTER TABLE people ADD COLUMN gender TEXT NOT NULL DEFAULT ''");
  }
  if (!peopleColNames.has("personality")) {
    db.exec(
      "ALTER TABLE people ADD COLUMN personality TEXT NOT NULL DEFAULT ''",
    );
  }
  if (!peopleColNames.has("speech_style")) {
    db.exec(
      "ALTER TABLE people ADD COLUMN speech_style TEXT NOT NULL DEFAULT ''",
    );
  }
  if (!peopleColNames.has("call_name")) {
    db.exec(
      "ALTER TABLE people ADD COLUMN call_name TEXT NOT NULL DEFAULT ''",
    );
  }

  // Ensure the user ("나") exists in people with is_user = 1
  const existingUser = db
    .prepare("SELECT id FROM people WHERE is_user = 1")
    .get();
  if (!existingUser) {
    db.prepare(
      `INSERT OR IGNORE INTO people(name, role, relation, note, first_met_at, last_seen_at, meet_count, affinity, is_user, in_encounter, last_encounter_at)
       VALUES('나', '사용자', 'close', '채팅을 나누고 있는 사용자', '', '', 0, 48, 1, 0, '')`,
    ).run();
  }

  deduplicatePeople(db);
}

function normalizePersonKey(s: string): string {
  return s.replace(/\s+/g, "").replace(/[()（）]/g, "").trim().toLowerCase();
}

function isSelfCharacterName(
  db: DatabaseSync,
  candidateName: string,
): boolean {
  const meta = getPersonaMeta(db);
  if (!meta) return false;
  const norm = normalizePersonKey(candidateName);
  if (!norm) return false;
  const charShort = normalizePersonKey(meta.character_name);
  const charFull = normalizePersonKey(meta.character_full_name);
  return (Boolean(charShort) && norm === charShort) || (Boolean(charFull) && norm === charFull);
}

function scoreCanonicalPersonName(name: string, callName: string, role: string): number {
  const n = name.trim();
  if (!n) return -100;
  let score = 0;
  // Penalize possessive/descriptive placeholders like "캐릭터의 아빠"
  if (n.includes("의 ") || n.includes("(")) score -= 20;
  // Prefer actual personal name distinct from generic call_name/role (e.g. "이수현" over "엄마")
  const normN = normalizePersonKey(n);
  const normC = normalizePersonKey(callName);
  const normR = normalizePersonKey(role);
  if (normC && normN !== normC) score += 15;
  if (normR && normN !== normR) score += 10;
  if (n.length >= 2 && n.length <= 12) score += 5;
  return score;
}

/**
 * Removes stray non-user rows matching the user or the character herself,
 * and merges duplicate people rows (including family members created under
 * different aliases/generic titles such as "엄마" / "이수현" / "김미영").
 */
export function deduplicatePeople(db: DatabaseSync): number {
  const userRow = db
    .prepare("SELECT id, name FROM people WHERE is_user = 1 LIMIT 1")
    .get() as { id: number; name: string } | undefined;
  const userName = userRow?.name ?? "나";

  const rows = db
    .prepare(
      `SELECT id, name, call_name, role, gender, personality, speech_style, relation, note, first_met_at, last_seen_at, meet_count, affinity, is_user
       FROM people
       ORDER BY id ASC`,
    )
    .all() as Array<{
    id: number;
    name: string;
    call_name: string;
    role: string;
    gender: string;
    personality: string;
    speech_style: string;
    relation: string;
    note: string;
    first_met_at: string;
    last_seen_at: string;
    meet_count: number;
    affinity: number;
    is_user: number;
  }>;

  let removed = 0;
  const nonUsers: typeof rows = [];
  for (const r of rows) {
    if (Number(r.is_user) === 1) continue;
    if (
      isExactUserMatch(r.name, userName) ||
      isSelfCharacterName(db, r.name) ||
      r.role.includes("본인")
    ) {
      db.prepare("DELETE FROM people WHERE id = ?").run(r.id);
      removed++;
      continue;
    }
    nonUsers.push(r);
  }

  // Group duplicates:
  // 1) Family members sharing the same non-empty call_name (e.g. "엄마", "아빠")
  // 2) Same normalized name, or one row's name matching another's call_name in same relation
  const groups: Array<typeof nonUsers> = [];
  for (const row of nonUsers) {
    const rName = normalizePersonKey(row.name);
    const rCall = normalizePersonKey(row.call_name);
    const rIsFam = row.relation === "family";
    let matchedGroup: typeof nonUsers | undefined;
    for (const g of groups) {
      const hit = g.some((m) => {
        const mName = normalizePersonKey(m.name);
        const mCall = normalizePersonKey(m.call_name);
        const mIsFam = m.relation === "family";
        if (rName && mName && rName === mName) return true;
        if (rIsFam && mIsFam && rCall && rCall === mCall && (rName === rCall || mName === mCall)) return true;
        if (rIsFam && mIsFam && ((rCall && rCall === mName) || (mCall && mCall === rName))) return true;

        return false;
      });
      if (hit) {
        matchedGroup = g;
        break;
      }
    }
    if (matchedGroup) matchedGroup.push(row);
    else groups.push([row]);
  }

  for (const g of groups) {
    if (g.length <= 1) continue;
    // Choose canonical primary row: highest canonical name score, then earliest id
    const sorted = [...g].sort((a, b) => {
      const sa = scoreCanonicalPersonName(a.name, a.call_name, a.role);
      const sb = scoreCanonicalPersonName(b.name, b.call_name, b.role);
      if (sb !== sa) return sb - sa;
      return a.id - b.id;
    });
    const keeper = sorted[0];
    const bestCall =
      g.map((x) => x.call_name.trim()).find((v) => v && normalizePersonKey(v) !== normalizePersonKey(keeper.name)) ||
      keeper.call_name;
    const bestRole =
      g.map((x) => x.role.trim()).sort((a, b) => a.length - b.length).find(Boolean) || keeper.role;
    const bestGender = g.map((x) => x.gender.trim()).find(Boolean) || keeper.gender;
    const bestPersonality =
      g.map((x) => x.personality.trim()).sort((a, b) => b.length - a.length)[0] || keeper.personality;
    const bestSpeech =
      g.map((x) => x.speech_style.trim()).sort((a, b) => b.length - a.length)[0] || keeper.speech_style;
    const bestNote =
      g.map((x) => x.note.trim()).sort((a, b) => b.length - a.length)[0] || keeper.note;
    const isFam = g.some((x) => x.relation === "family");
    const bestAffinity = Math.max(...g.map((x) => Number(x.affinity) || 0));
    const bestMeetCount = isFam ? 0 : Math.max(...g.map((x) => Number(x.meet_count) || 0));
    const bestLastSeen =
      g.map((x) => x.last_seen_at).filter(Boolean).sort().slice(-1)[0] || keeper.last_seen_at;

    // Delete duplicates first to avoid UNIQUE(name) conflicts
    for (const dup of sorted.slice(1)) {
      db.prepare("DELETE FROM people WHERE id = ?").run(dup.id);
      removed++;
    }
    db.prepare(
      `UPDATE people
       SET name = ?, call_name = ?, role = ?, gender = ?, personality = ?, speech_style = ?, relation = ?, note = ?, last_seen_at = ?, meet_count = ?, affinity = ?
       WHERE id = ?`,
    ).run(
      keeper.name,
      bestCall,
      bestRole,
      bestGender,
      bestPersonality,
      bestSpeech,
      isFam ? "family" : keeper.relation,
      bestNote,
      bestLastSeen,
      bestMeetCount,
      Math.round(bestAffinity * 10) / 10,
      keeper.id,
    );
  }
  return removed;
}

export function getUserPerson(db: DatabaseSync): PersonRecord {
  const row = db
    .prepare(
      `SELECT id, name, call_name, role, gender, personality, speech_style, relation, note, first_met_at, last_seen_at, meet_count, affinity, is_user, in_encounter, is_dating, dating_since
       FROM people
       WHERE is_user = 1
       LIMIT 1`,
    )
    .get() as Record<string, unknown> | undefined;
  if (!row) {
    initLifeTables(db);
    return getUserPerson(db);
  }
  const affinity = Math.max(0, Math.min(100, Number(row.affinity ?? 48)));
  const isDating = Number(row.is_dating) === 1;
  return {
    id: Number(row.id),
    name: String(row.name),
    call_name: String(row.call_name ?? ""),
    role: String(row.role),
    gender: String(row.gender ?? ""),
    personality: String(row.personality ?? ""),
    speech_style: String(row.speech_style ?? ""),
    relation: affinityToUserRelation(affinity, isDating),
    note: String(row.note ?? ""),
    first_met_at: String(row.first_met_at ?? ""),
    last_seen_at: String(row.last_seen_at ?? ""),
    meet_count: Number(row.meet_count ?? 0),
    affinity: Math.round(affinity * 10) / 10,
    is_user: true,
    in_encounter: Number(row.in_encounter) === 1,
    is_dating: isDating,
    dating_since: String(row.dating_since ?? ""),
  };
}

function displayCallName(name: string, call: string, names: string[]) {
  const label = call.trim();
  if (!label || label === name) return "";
  const stem = label.replace(/[이아야]$/, "");
  const matches = (full: string) => full === label || (/^[가-힣]{2,4}$/.test(full) && [full.slice(1), full].some(part => part === label || part === stem));
  // Ordinary inflections of a personal name add no information to the card.
  // Never reuse another registered person's given name as this person's alias.
  return matches(name) || names.some(other => other !== name && matches(other)) ? "" : label;
}

export function getPeople(db: DatabaseSync, limit = 30): PersonRecord[] {
  const rows = db
    .prepare(
      `SELECT id, name, call_name, role, gender, personality, speech_style, relation, note, first_met_at, last_seen_at, meet_count, affinity, is_user, in_encounter, is_dating, dating_since
       FROM people
       ORDER BY is_user DESC, CASE WHEN relation = 'family' THEN 0 ELSE 1 END, last_seen_at DESC, id DESC
       LIMIT ?`,
    )
    .all(limit) as Array<{
    id: number;
    name: string;
    call_name: string;
    role: string;
    gender: string;
    personality: string;
    speech_style: string;
    relation: string;
    note: string;
    first_met_at: string;
    last_seen_at: string;
    meet_count: number;
    affinity: number;
    is_user: number;
    in_encounter: number;
    is_dating: number;
    dating_since: string;
  }>;
  const knownNames = db.prepare("SELECT name FROM people").all().map(row => String(row.name));
  return rows.map((r) => {
    const isUser = Number(r.is_user) === 1;
    const isDating = isUser && Number(r.is_dating) === 1;
    const rawRel = normalizeRelation(r.relation, isUser);
    const affinity = Math.max(
      0,
      Math.min(
        isUser ? 100 : rawRel === "family" ? 80 : 59,
        Number(r.affinity ?? defaultAffinityForRelation(rawRel)),
      ),
    );
    return {
      id: Number(r.id),
      name: String(r.name),
      call_name: displayCallName(r.name, r.call_name, knownNames),
      role: String(r.role),
      gender: String(r.gender ?? ""),
      personality: String(r.personality ?? ""),
      speech_style: String(r.speech_style ?? ""),
      relation: isUser ? affinityToUserRelation(affinity, isDating) : rawRel,
      note: String(r.note ?? ""),
      first_met_at: String(r.first_met_at),
      last_seen_at: String(r.last_seen_at),
      meet_count: Number(r.meet_count),
      affinity: Math.round(affinity * 10) / 10,
      is_user: isUser,
      in_encounter: Number(r.in_encounter) === 1,
      is_dating: isDating,
      dating_since: isDating ? String(r.dating_since ?? "") : "",
    };
  });
}

function upsertPeople(
  db: DatabaseSync,
  involved: Array<{
    name: string;
    call_name: string;
    role: string;
    gender: string;
    personality: string;
    speech_style: string;
    relation: RelationType;
    note: string;
    initial_affinity?: number;
    affinity_delta?: number;
    is_recurring_named_person: boolean;
    is_user: boolean;
  }>,
  occurredAt: string,
): ScenePerson[] {
  const result: ScenePerson[] = [];
  const nowMs = parseMinuteMs(occurredAt);
  const userRow = db
    .prepare("SELECT name FROM people WHERE is_user = 1 LIMIT 1")
    .get() as { name: string } | undefined;
  const userName = userRow?.name ?? "나";

  const names = db.prepare("SELECT name FROM people").all().map(row => String(row.name));
  names.push(...involved.map(person => canonicalizePersonName(person.name)));
  for (const rawPerson of involved) {
    // AI marks is_user / is_recurring_named_person directly; also guard exact user name & self character name
    if (
      rawPerson.is_user ||
      !rawPerson.is_recurring_named_person ||
      isExactUserMatch(rawPerson.name, userName) ||
      isSelfCharacterName(db, rawPerson.name) ||
      rawPerson.role.includes("본인")
    ) {
      continue;
    }

    const p = {
      ...rawPerson,
      name: canonicalizePersonName(rawPerson.name),
      call_name: displayCallName(canonicalizePersonName(rawPerson.name), rawPerson.call_name, names),
    };
    if (!p.name) continue;

    // Match by exact name, call_name, or same family call_name to prevent duplicate family/friend entries
    const existing = db
      .prepare(
        `SELECT id, name, call_name, role, gender, personality, speech_style, relation, note, last_seen_at, meet_count, affinity, is_user
         FROM people
         WHERE name = ?
            OR (? = 'family' AND relation = 'family' AND call_name != '' AND (call_name = ? OR name = ?) AND (name = call_name OR name = ?))
         ORDER BY (name = ?) DESC LIMIT 1`,
      )
      .get(p.name, p.relation, p.name, p.call_name, p.call_name, p.name) as
      | {
          id: number;
          name: string;
          call_name: string;
          role: string;
          gender: string;
          personality: string;
          speech_style: string;
          relation: string;
          note: string;
          last_seen_at: string;
          meet_count: number;
          affinity: number;
          is_user: number;
        }
      | undefined;

    if (existing && Number(existing.is_user) === 1) continue;

    if (!existing) {
      const isFamily = p.relation === "family";
      // Non-family NPCs are capped at 'close' (친한 사이, max 59); family starts around 60 with cap 80 (AI decides initial_affinity)
      const cappedRel: RelationType = isFamily
        ? "family"
        : normalizeRelation(p.relation, false);
      const rawInit =
        typeof p.initial_affinity === "number" && Number.isFinite(p.initial_affinity)
          ? p.initial_affinity
          : defaultAffinityForRelation(cappedRel);
      const initAffinity = isFamily
        ? Math.max(10, Math.min(80, Math.round(rawInit * 10) / 10))
        : Math.max(5, Math.min(59, Math.round(rawInit * 10) / 10));
      db.prepare(
        `INSERT INTO people(name, call_name, role, gender, personality, speech_style, relation, note, first_met_at, last_seen_at, meet_count, affinity, is_user)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      ).run(
        p.name,
        p.call_name,
        p.role,
        p.gender,
        p.personality,
        p.speech_style,
        cappedRel,
        p.note,
        isFamily ? "" : occurredAt,
        occurredAt,
        isFamily ? 0 : 1,
        initAffinity,
      );
      result.push({
        name: p.name,
        call_name: p.call_name || undefined,
        role: p.role,
        relation: cappedRel,
      });
    } else {
      const existingRel = normalizeRelation(existing.relation, false);
      const isFamily = existingRel === "family" || p.relation === "family";
      const nextCallName = p.call_name || displayCallName(existing.name, existing.call_name, names);
      const nextRole = p.role || existing.role;
      const nextGender = p.gender || existing.gender || "";
      const nextPersonality = p.personality || existing.personality || "";
      const nextSpeech = p.speech_style || existing.speech_style || "";
      const incomingRel = normalizeRelation(p.relation, false);
      const nextRelation: RelationType = isFamily
        ? "family"
        : incomingRel === "first_met" && existing.meet_count >= 1
          ? existingRel === "first_met"
            ? "acquaintance"
            : existingRel
          : incomingRel;
      const nextNote = p.note || existing.note;

      let nextCount = Number(existing.meet_count);
      let nextAffinity = Number(
        existing.affinity ?? defaultAffinityForRelation(existingRel),
      );
      const lastMs = parseMinuteMs(existing.last_seen_at);
      const cooledDown = lastMs <= 0 || nowMs - lastMs >= MEET_COOLDOWN_MS;
      const aiDelta =
        typeof p.affinity_delta === "number" && Number.isFinite(p.affinity_delta)
          ? Math.max(-3, Math.min(3, p.affinity_delta))
          : null;
      if (isFamily) {
        nextCount = 0;
        if (aiDelta !== null) {
          nextAffinity = Math.max(0, Math.min(80, nextAffinity + aiDelta));
        } else if (cooledDown) {
          nextAffinity = Math.max(0, Math.min(80, nextAffinity + 1));
        }
      } else {
        if (cooledDown) {
          nextCount += 1;
          nextAffinity = Math.max(
            0,
            Math.min(59, nextAffinity + (aiDelta !== null ? aiDelta : 3)),
          );
        } else if (aiDelta !== null && aiDelta !== 0) {
          nextAffinity = Math.max(0, Math.min(59, nextAffinity + aiDelta));
        }
      }

      db.prepare(
        `UPDATE people
         SET call_name = ?, role = ?, gender = ?, personality = ?, speech_style = ?, relation = ?, note = ?, last_seen_at = ?, meet_count = ?, affinity = ?
         WHERE id = ?`,
      ).run(
        nextCallName,
        nextRole,
        nextGender,
        nextPersonality,
        nextSpeech,
        nextRelation,
        nextNote,
        occurredAt,
        nextCount,
        Math.round(nextAffinity * 10) / 10,
        existing.id,
      );
      result.push({ name: existing.name, role: nextRole, relation: nextRelation });
    }
  }
  return result;
}

function formatClockMinutes(totalMin: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(totalMin)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function getUpcomingPromises(
  db: DatabaseSync,
  fromDay: string,
  limit = 20,
): PromiseRecord[] {
  const rows = db
    .prepare(
      `SELECT id, target_day, start_time, end_time, title, detail, location, can_reply, notify_user, notified, occupies_schedule, mode, status, created_at
       FROM promises
       WHERE target_day >= ? AND status IN ('scheduled', 'applied')
       ORDER BY target_day ASC, start_time ASC, id ASC
       LIMIT ?`,
    )
    .all(fromDay, limit) as Array<{
    id: number;
    target_day: string;
    start_time: string;
    end_time: string;
    title: string;
    detail: string;
    location: string;
    can_reply: number;
    notify_user: number;
    notified: number;
    occupies_schedule: number;
    mode: string;
    status: string;
    created_at: string;
  }>;
  return rows.map((r) => ({
    id: Number(r.id),
    target_day: String(r.target_day),
    start_time: String(r.start_time ?? ""),
    end_time: String(r.end_time ?? ""),
    title: String(r.title),
    detail: String(r.detail ?? ""),
    location: String(r.location ?? "").trim() || undefined,
    can_reply: Number(r.can_reply) !== 0,
    notify_user: Number(r.notify_user) !== 0,
    notified: Number(r.notified) !== 0,
    occupies_schedule: Number(r.occupies_schedule ?? 1) !== 0,
    mode: r.mode === "replace" ? "replace" : "insert",
    status: (r.status as PromiseRecord["status"]) || "scheduled",
    created_at: String(r.created_at),
  }));
}

export function getDuePromiseNotification(
  db: DatabaseSync,
  now = new Date(),
): PromiseRecord | null {
  const today = formatDay(now);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const todayPromises = getUpcomingPromises(db, today, 30).filter(
    (p) => p.target_day === today && p.notify_user && !p.notified && p.start_time,
  );
  for (const p of todayPromises) {
    const startMin = parseClockMinutes(p.start_time);
    if (startMin >= 0 && nowMin >= startMin && nowMin - startMin <= 30) {
      return p;
    }
  }
  return null;
}

export function markPromiseNotified(db: DatabaseSync, id: number): void {
  db.prepare("UPDATE promises SET notified = 1 WHERE id = ?").run(id);
}

/**
 * Computes a random timestamp ("YYYY-MM-DD HH:MM") between `now + 30min` and the evening
 * of the day before `targetDay` (21:00) so the character naturally asks the user for missing
 * promise details (time/plan) before the promised day arrives.
 */
export function computeRandomDetailAskAt(now: Date, targetDay: string): string {
  const [y, m, d] = targetDay.split("-").map(Number);
  if (!y || !m || !d) return "";
  const minMs = now.getTime() + 30 * 60 * 1000;
  // Day before targetDay at 21:00 local time
  const dayBeforeEvening = new Date(y, m - 1, d - 1, 21, 0, 0, 0);
  let maxMs = dayBeforeEvening.getTime();
  if (maxMs <= minMs) {
    // If targetDay is tomorrow and it's already late tonight, ask between now+30m and targetDay 10:00
    maxMs = Math.max(minMs + 30 * 60 * 1000, new Date(y, m - 1, d, 10, 0, 0, 0).getTime());
  }
  const chosenMs = minMs + Math.floor(Math.random() * Math.max(1, maxMs - minMs));
  const chosen = new Date(chosenMs);
  // Avoid scheduling a proactive question during deep overnight sleep (00:00~08:30)
  const hr = chosen.getHours();
  if (hr < 8 || (hr === 8 && chosen.getMinutes() < 30)) {
    chosen.setHours(9 + Math.floor(Math.random() * 3), Math.floor(Math.random() * 60), 0, 0);
  }
  return formatMinute(chosen);
}

/**
 * Returns a future promise whose time (`start_time`) is still TBD (`""`) and whose randomly
 * scheduled `detail_ask_at` has arrived. The sender marks it after delivery.
 */
export function getDuePromiseDetailInquiry(
  db: DatabaseSync,
  now = new Date(),
): PromiseRecord | null {
  const today = formatDay(now);
  const nowStr = formatMinute(now);
  const row = db
    .prepare(
      `SELECT id, target_day, start_time, end_time, title, detail, can_reply, notify_user, notified, mode, status, created_at
       FROM promises
       WHERE status IN ('scheduled', 'applied')
         AND start_time = ''
         AND target_day >= ?
         AND detail_asked = 0
         AND detail_ask_at != ''
         AND detail_ask_at <= ?
       ORDER BY target_day ASC, id ASC
       LIMIT 1`,
    )
    .get(today, nowStr) as
    | {
        id: number;
        target_day: string;
        start_time: string;
        end_time: string;
        title: string;
        detail: string;
        can_reply: number;
        notify_user: number;
        notified: number;
        mode: string;
        status: string;
        created_at: string;
      }
    | undefined;
  if (!row) return null;

  return {
    id: Number(row.id),
    target_day: String(row.target_day),
    start_time: String(row.start_time ?? ""),
    end_time: String(row.end_time ?? ""),
    title: String(row.title),
    detail: String(row.detail ?? ""),
    can_reply: Number(row.can_reply) === 1,
    notify_user: Number(row.notify_user) !== 0,
    notified: Number(row.notified) === 1,
    occupies_schedule: true,
    mode: row.mode === "replace" ? "replace" : "insert",
    status: row.status as PromiseRecord["status"],
    created_at: String(row.created_at),
  };
}

function buildUpcomingCalendarBlock(now: Date): string {
  const lines: string[] = [];
  const dow = now.getDay(); // 0=Sun..6=Sat
  for (let offset = 1; offset <= 14; offset++) {
    const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
    const wd = WEEKDAYS[dt.getDay()];
    let tag = "";
    if (offset === 1) tag = "내일";
    else if (offset === 2) tag = "모레";
    else if (dt.getDay() === 6 && offset <= 7 - dow) tag = "이번 주 토요일(주말)";
    else if (dt.getDay() === 0 && offset <= (dow === 0 ? 7 : 7 - dow + 1)) tag = "이번 주 일요일(주말)";
    else if (offset > 7 - dow && offset <= 14 - dow) tag = `다음 주 ${wd}요일`;
    lines.push(`- ${formatDay(dt)} (${wd}요일${tag ? ` · ${tag}` : ""})`);
  }
  return `다가오는 날짜 참고표 (상대 날짜 계산 시 반드시 이 표를 따를 것):\n${lines.join("\n")}`;
}

export function archivePastPromises(db: DatabaseSync, today: string): number {
  const info = db
    .prepare(
      "UPDATE promises SET status = 'done' WHERE target_day < ? AND status IN ('scheduled', 'applied')",
    )
    .run(today);
  return Number(info.changes);
}

const VALID_WEEKDAYS = new Set(["일", "월", "화", "수", "목", "금", "토"]);

function normalizeDays(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const raw of value) {
    const s = String(raw ?? "").trim().replace(/요일$/, "");
    if (VALID_WEEKDAYS.has(s) && !out.includes(s)) out.push(s);
  }
  return out;
}

export function archiveExpiredRoutines(db: DatabaseSync, today: string): number {
  const info = db
    .prepare(
      "UPDATE fixed_routines SET status = 'ended' WHERE status = 'active' AND end_day != '' AND end_day < ?",
    )
    .run(today);
  return Number(info.changes);
}

export function getActiveFixedRoutines(
  db: DatabaseSync,
  today?: string,
): FixedRoutineRecord[] {
  const rows = db
    .prepare(
      `SELECT id, name, category, detail, days_json, start_time, end_time, can_reply, busy_reason, start_day, end_day, status, note, created_at, importance
       FROM fixed_routines
       WHERE status = 'active'
       ORDER BY start_time ASC, id ASC`,
    )
    .all() as Array<Record<string, unknown>>;

  return rows
    .map((r) => {
      let days: string[] = [];
      try {
        days = normalizeDays(JSON.parse(String(r.days_json || "[]")));
      } catch {
        days = [];
      }
      return {
        id: Number(r.id),
        name: String(r.name),
        category: String(r.category || "일과"),
        detail: String(r.detail || ""),
        days,
        importance: routineImportance(r.importance),
        start_time: String(r.start_time),
        end_time: String(r.end_time),
        can_reply: Number(r.can_reply) !== 0,
        busy_reason: String(r.busy_reason || ""),
        start_day: String(r.start_day || ""),
        end_day: String(r.end_day || ""),
        status: "active" as const,
        note: String(r.note || ""),
        created_at: String(r.created_at || ""),
      };
    })
    .filter((r) => !today || (!r.end_day || r.end_day >= today));
}

export function getFixedRoutinesForDate(
  db: DatabaseSync,
  date: Date,
): FixedRoutineRecord[] {
  const day = formatDay(date);
  const weekday = WEEKDAYS[date.getDay()];
  return getActiveFixedRoutines(db, day).filter(
    (r) =>
      (!r.start_day || r.start_day <= day) &&
      (!r.end_day || r.end_day >= day) &&
      r.days.includes(weekday),
  );
}

function routinesOverlap(
  aDays: string[],
  aStart: string,
  aEnd: string,
  bDays: string[],
  bStart: string,
  bEnd: string,
): boolean {
  if (!aDays.some((d) => bDays.includes(d))) return false;
  const as = parseClockMinutes(aStart);
  const ae = parseClockMinutes(aEnd);
  const bs = parseClockMinutes(bStart);
  const be = parseClockMinutes(bEnd);
  if (as < 0 || ae <= as || bs < 0 || be <= bs) return false;
  return as < be && bs < ae;
}

export function addFixedRoutine(
  db: DatabaseSync,
  input: {
    name: string;
    category: string;
    detail: string;
    days: string[];
    start_time: string;
    end_time: string;
    can_reply: boolean;
    busy_reason?: string;
    start_day: string;
    end_day?: string;
    note?: string;
    importance?: RoutineImportance;
  },
  now = new Date(),
): FixedRoutineRecord | null {
  const name = input.name.trim();
  const days = normalizeDays(input.days);
  const start = normalizeClock(input.start_time, "");
  const end = normalizeClock(input.end_time, "");
  if (!name || days.length === 0 || !start || !end) return null;
  if (parseClockMinutes(end) <= parseClockMinutes(start)) return null;

  // Check overlap against existing active fixed routines (same day + overlapping time)
  const existing = getActiveFixedRoutines(db, formatDay(now));
  for (const r of existing) {
    if (r.name === name) return null;
    if (routinesOverlap(days, start, end, r.days, r.start_time, r.end_time)) {
      return null;
    }
  }

  const createdAt = formatMinute(now);
  const busyReason = input.can_reply
    ? ""
    : input.busy_reason?.trim() || `${name} 진행 중`;
  const res = db
    .prepare(
      `INSERT INTO fixed_routines(name, category, detail, days_json, start_time, end_time, can_reply, busy_reason, start_day, end_day, status, note, created_at, importance)
       VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
    )
    .run(
      name,
      input.category.trim() || "일과",
      input.detail.trim(),
      JSON.stringify(days),
      start,
      end,
      Number(input.can_reply),
      busyReason,
      input.start_day,
      input.end_day?.trim() || "",
      input.note?.trim() || "",
      createdAt,
      routineImportance(input.importance),
    );

  return {
    id: Number(res.lastInsertRowid),
    name,
    category: input.category.trim() || "일과",
    detail: input.detail.trim(),
    days,
    importance: routineImportance(input.importance),
    start_time: start,
    end_time: end,
    can_reply: input.can_reply,
    busy_reason: busyReason,
    start_day: input.start_day,
    end_day: input.end_day?.trim() || "",
    status: "active",
    note: input.note?.trim() || "",
    created_at: createdAt,
  };
}

export function endFixedRoutine(db: DatabaseSync, nameQuery: string): boolean {
  const q = nameQuery.trim();
  if (!q) return false;
  const info = db
    .prepare(
      "UPDATE fixed_routines SET status = 'ended' WHERE status = 'active' AND name LIKE ?",
    )
    .run(`%${q}%`);
  return Number(info.changes) > 0;
}

/**
 * Merges a non-fixed adjustment into today's timetable while strictly protecting
 * all `is_fixed: true` blocks from deletion or modification.
 */
export function mergeFlexibleAdjustment(
  blocks: ScheduleBlock[],
  incoming: ScheduleBlock,
): ScheduleBlock[] {
  const newStart = parseClockMinutes(incoming.start);
  const newEnd = parseClockMinutes(incoming.end);
  if (newStart < 0 || newEnd <= newStart) return blocks;

  // Reject adjustment if it collides with any fixed routine block
  for (const b of blocks) {
    if (!b.is_fixed && !b.is_routine) continue;
    const bs = parseClockMinutes(b.start);
    const be = parseClockMinutes(b.end);
    if (bs >= 0 && be > bs && newStart < be && bs < newEnd) {
      return blocks;
    }
  }
  return mergeBlockIntoTimetable(blocks, { ...incoming, is_fixed: undefined });
}

export function syncUserPersonName(db: DatabaseSync, userName: string): void {
  const nextName = userName.trim() || "나";
  const current = db
    .prepare("SELECT id, name FROM people WHERE is_user = 1 LIMIT 1")
    .get() as { id: number; name: string } | undefined;
  if (!current || current.name === nextName) return;
  // Avoid UNIQUE conflict if an NPC happens to share the exact name
  const conflict = db
    .prepare("SELECT id FROM people WHERE name = ? AND id != ?")
    .get(nextName, current.id);
  if (conflict) return;
  db.prepare("UPDATE people SET name = ? WHERE id = ?").run(
    nextName,
    current.id,
  );
}

export function getPersonaDrifts(
  db: DatabaseSync,
  limit = 12,
): PersonaDriftRecord[] {
  const rows = db
    .prepare(
      `SELECT id, trait, category, progress, user_agreed, locked, note, started_at, updated_at
       FROM persona_drift
       ORDER BY locked DESC, updated_at DESC, id DESC
       LIMIT ?`,
    )
    .all(limit) as Array<{
    id: number;
    trait: string;
    category: string;
    progress: number;
    locked: number;
    user_agreed: number;
    note: string;
    started_at: string;
    updated_at: string;
  }>;
  return rows.map((r) => ({
    id: Number(r.id),
    trait: String(r.trait),
    category:
      r.category === "speech" || r.category === "habit"
        ? r.category
        : "personality",
    progress: Math.round(Math.max(0, Math.min(100, Number(r.progress))) * 100) / 100,
    locked: Boolean(r.locked),
    user_agreed: Number(r.user_agreed) === 1,
    note: String(r.note ?? ""),
    started_at: String(r.started_at ?? ""),
    updated_at: String(r.updated_at ?? ""),
  }));
}

export function applyInteractionDrifts(db: DatabaseSync, changes: unknown, now: Date) {
  if (!Array.isArray(changes)) return;
  const seen = new Set<string>();
  const timestamp = formatMinute(now);
  for (const change of changes) {
    if (!change || typeof change.trait !== "string") continue;
    const trait = change.trait.trim();
    const { category, mode, direction, score, target, baseline } = change;
    if (!trait || seen.has(trait) || !["speech", "personality", "habit"].includes(category)) continue;
    const existing = db.prepare("SELECT progress, locked FROM persona_drift WHERE trait=?").get(trait);
    let progress: number;
    if (mode === "adjust") {
      if (existing?.locked || !Number.isInteger(score) || score < 1 || score > 100 ||
          !["increase", "decrease"].includes(direction)) continue;
      if (!existing && (!Number.isFinite(baseline) || baseline < 0 || baseline > 100)) continue;
      const current = existing ? Number(existing.progress) : baseline;
      progress = current + (direction === "increase" ? score : -score) / 100;
    } else if (mode === "agree_fixed" || mode === "agree_flexible") {
      if (!Number.isFinite(target) || target < 0 || target > 100) continue;
      progress = target;
      if (mode === "agree_flexible") {
        if (!["increase", "decrease"].includes(direction)) continue;
        const current = existing ? Number(existing.progress) : baseline;
        if (!Number.isFinite(current) || current < 0 || current > 100) continue;
        progress = direction === "increase" ? Math.max(current, target) : Math.min(current, target);
      }
    } else continue;
    seen.add(trait);
    progress = Math.round(Math.max(0, Math.min(100, progress)) * 100) / 100;
    db.prepare(`INSERT INTO persona_drift(trait,category,progress,user_agreed,locked,note,started_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(trait) DO UPDATE SET progress=excluded.progress,
      user_agreed=excluded.user_agreed, locked=excluded.locked, note=excluded.note, updated_at=excluded.updated_at`)
      .run(trait, category, progress, Number(mode !== "adjust"), Number(mode === "agree_fixed"),
        typeof change.note === "string" ? change.note.trim() : "", timestamp, timestamp);
  }
}

export function getPersonaDetails(
  db: DatabaseSync,
  limit = 30,
): PersonaDetailRecord[] {
  const rows = db
    .prepare(
      `SELECT id, category, key, value, source, updated_at
       FROM persona_details
       ORDER BY updated_at DESC, id DESC
       LIMIT ?`,
    )
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map((r) => {
    const cat = String(r.category ?? "detail");
    return {
      id: Number(r.id),
      category:
        cat === "like" || cat === "dislike" || cat === "habit" ? cat : "detail",
      key: String(r.key),
      value: String(r.value),
      source: r.source === "life" ? "life" : "chat",
      updated_at: String(r.updated_at ?? ""),
    };
  });
}

export function applyPersonaDetailChanges(
  db: DatabaseSync,
  changes: unknown,
  source: "chat" | "life" | "hobby_auto",
  now = new Date(),
): number {
  if (!Array.isArray(changes) || changes.length === 0) return 0;
  const nowMin = formatMinute(now);
  let count = 0;
  for (const item of changes.slice(0, 4)) {
    if (!item || typeof item !== "object") continue;
    const rec = item as Record<string, unknown>;
    const action = String(rec.action ?? "upsert").toLowerCase();
    const key = String(rec.key ?? "").trim();
    if (!key) continue;

    if (action === "remove" || action === "delete") {
      const info = db
        .prepare("DELETE FROM persona_details WHERE key LIKE ?")
        .run(`%${key}%`);
      if (Number(info.changes) > 0) count++;
      continue;
    }

    const value = String(rec.value ?? "").trim();
    if (!value) continue;
    const rawCat = String(rec.category ?? "detail").toLowerCase();
    const category =
      rawCat === "like" || rawCat === "dislike" || rawCat === "habit"
        ? rawCat
        : "detail";
    db.prepare(
      `INSERT OR REPLACE INTO persona_details(category, key, value, source, updated_at)
       VALUES(?, ?, ?, ?, ?)`,
    ).run(category, key, value, source, nowMin);
    count++;
  }
  return count;
}

const DETAIL_CAT_LABELS: Record<PersonaDetailRecord["category"], string> = {
  like: "선호",
  dislike: "비선호",
  habit: "습관",
  detail: "디테일",
};

export function isPersonalHobbiesEnabled(db: DatabaseSync): boolean {
  const val = String(
    db.prepare("SELECT value FROM settings WHERE name='allow_personal_hobbies'").get()?.value ?? "0",
  );
  return val === "1";
}

export function setPersonalHobbiesEnabled(db: DatabaseSync, enabled: boolean): void {
  db.prepare("INSERT OR REPLACE INTO settings VALUES('allow_personal_hobbies', ?)").run(
    enabled ? "1" : "0",
  );
  if (!enabled) {
    db.prepare("DELETE FROM persona_details WHERE source = 'hobby_auto'").run();
    db.prepare("INSERT OR REPLACE INTO settings VALUES('persona_hobbies_hash', '')").run();
  }
}

export function formatPersonaDetailsBlock(
  details: PersonaDetailRecord[],
): string {
  if (details.length === 0) return "";
  const dislikes = details.filter((d) => d.category === "dislike").slice(0, 8);
  const others = details.filter((d) => d.category !== "dislike").slice(0, 12);
  const lines: string[] = ["=== 캐릭터 취향 및 개인 디테일 ==="];
  if (dislikes.length > 0) {
    lines.push(
      "[비선호 — 싫어하는 항목이므로 페르소나의 성격과 상대와의 관계에 맞게 불편감·거절·완곡한 회피·조건부 타협 등 자연스러운 태도를 보일 것]:",
    );
    for (const d of dislikes) {
      lines.push(`- [비선호] ${d.key}: ${d.value}`);
    }
  }
  for (const d of others) {
    lines.push(`- [${DETAIL_CAT_LABELS[d.category]}] ${d.key}: ${d.value}`);
  }
  return lines.join("\n");
}

const MAX_BACKSTORY_MEMORIES = 10;

export function getPersonaBackstories(
  db: DatabaseSync,
  limit = MAX_BACKSTORY_MEMORIES,
): PersonaBackstoryRecord[] {
  const rows = db
    .prepare(
      `SELECT id, period_label, topic, summary, intensity, is_core, decay_stage, created_at, last_decayed_at
       FROM persona_backstory
       ORDER BY is_core DESC, intensity DESC, decay_stage ASC, id DESC
       LIMIT ?`,
    )
    .all(limit) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: Number(r.id),
    period_label: String(r.period_label ?? "과거"),
    topic: String(r.topic ?? ""),
    summary: String(r.summary ?? ""),
    intensity: clampIntensity(r.intensity),
    is_core: Number(r.is_core) === 1,
    decay_stage: Math.max(
      0,
      Math.min(4, Math.round(Number(r.decay_stage ?? 0))),
    ) as 0 | 1 | 2 | 3 | 4,
    created_at: String(r.created_at ?? ""),
    last_decayed_at: String(r.last_decayed_at ?? ""),
  }));
}

/**
 * Records a newly revealed past/childhood backstory memory discovered through user chat.
 * - Only stores sufficiently intense past memories (intensity >= 5).
 * - Enforces a strict cap (MAX_BACKSTORY_MEMORIES = 10); replaces the weakest non-core item only if strictly stronger.
 * - Initial clarity (decay_stage) scales with intensity (9-10: permanent vivid core, 7-8: vivid, 6: moderate, 5: hazy).
 */
export function recordBackstoryMemory(
  db: DatabaseSync,
  input: {
    period_label?: string;
    topic?: string;
    summary?: string;
    intensity?: number;
  },
  now = new Date(),
): boolean {
  const topic = String(input.topic ?? "").trim();
  const summary = String(input.summary ?? "").trim();
  if (!topic || !summary) return false;
  const intensity = clampIntensity(input.intensity);
  if (intensity < 5) return false;

  const periodLabel = String(input.period_label ?? "예전").trim() || "예전";
  const isCore = intensity >= 9 ? 1 : 0;
  const initialStage = intensity >= 7 ? 0 : intensity === 6 ? 1 : 2;
  const stamp = formatMinute(now);

  const existing = db
    .prepare("SELECT id, intensity FROM persona_backstory WHERE topic = ?")
    .get(topic) as { id: number; intensity: number } | undefined;
  if (existing) {
    const nextInt = Math.max(Number(existing.intensity), intensity);
    const nextCore = nextInt >= 9 ? 1 : 0;
    db.prepare(
      `UPDATE persona_backstory
       SET period_label = ?, summary = ?, intensity = ?, is_core = ?, last_decayed_at = ?
       WHERE id = ?`,
    ).run(periodLabel, summary, nextInt, nextCore, stamp, existing.id);
    return true;
  }

  const countRow = db
    .prepare("SELECT COUNT(*) AS c FROM persona_backstory")
    .get() as { c: number };
  if (Number(countRow.c) >= MAX_BACKSTORY_MEMORIES) {
    const weakest = db
      .prepare(
        `SELECT id, intensity FROM persona_backstory
         WHERE is_core = 0
         ORDER BY intensity ASC, decay_stage DESC, id ASC
         LIMIT 1`,
      )
      .get() as { id: number; intensity: number } | undefined;
    if (!weakest || intensity <= Number(weakest.intensity)) {
      return false;
    }
    db.prepare("DELETE FROM persona_backstory WHERE id = ?").run(weakest.id);
  }

  db.prepare(
    `INSERT INTO persona_backstory(period_label, topic, summary, intensity, is_core, decay_stage, created_at, last_decayed_at)
     VALUES(?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(periodLabel, topic, summary, intensity, isCore, initialStage, stamp, stamp);
  return true;
}

/**
 * Applies gentle time-based memory decay to non-core backstory memories.
 * Core memories (intensity >= 9) never decay; faint ones (intensity <= 5) can eventually fade out.
 */
export function decayBackstoryMemories(
  db: DatabaseSync,
  now = new Date(),
): number {
  const rows = getPersonaBackstories(db, MAX_BACKSTORY_MEMORIES);
  const nowMs = now.getTime();
  const stamp = formatMinute(now);
  let changed = 0;

  for (const b of rows) {
    if (b.is_core || b.intensity >= 9) continue;
    const baseMs = parseMinuteMs(b.created_at);
    if (baseMs <= 0) continue;
    const ageDays = Math.max(0, (nowMs - baseMs) / (24 * 60 * 60 * 1000));
    // Target decay stage by intensity & real elapsed days
    const stepDays =
      b.intensity >= 7 ? 180 : b.intensity === 6 ? 60 : 21;
    const baseStage = b.intensity >= 7 ? 0 : b.intensity === 6 ? 1 : 2;
    const nextStage = Math.min(4, baseStage + Math.floor(ageDays / stepDays));

    // Weak non-core backstory memories (intensity <= 5) eventually fade completely after prolonged decay
    if (b.intensity <= 5 && ageDays >= stepDays * 4) {
      db.prepare("DELETE FROM persona_backstory WHERE id = ?").run(b.id);
      changed++;
      continue;
    }
    if (nextStage > b.decay_stage) {
      db.prepare(
        "UPDATE persona_backstory SET decay_stage = ?, last_decayed_at = ? WHERE id = ?",
      ).run(nextStage, stamp, b.id);
      changed++;
    }
  }
  return changed;
}

const BACKSTORY_CLARITY: Record<number, string> = {
  0: "선명함",
  1: "대체로 기억남",
  2: "큰 줄기만 남음",
  3: "흐릿한 단편",
  4: "희미한 잔상",
};

function scrubBackstoryFineDetails(text: string): string {
  return text
    .replace(/(?<!\d)\d{4}[-./]\d{1,2}[-./]\d{1,2}(?!\d)/g, "예전 어느 날")
    .replace(/(?<!\d)\d{4}년\s*\d{1,2}월\s*\d{1,2}일/g, "예전 어느 날")
    .replace(/(?<!\d)\d{1,2}월\s*\d{1,2}일/g, "어느 날")
    .replace(/(?<!\d)\d{1,2}:\d{2}(?!\d)/g, "어느 시각")
    .replace(/\d{1,2}시\s*\d{1,2}분/g, "몇 시쯤");
}

function splitBackstorySentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function maskBackstoryByStage(b: PersonaBackstoryRecord): {
  periodText: string;
  bodyText: string;
} {
  if (b.is_core || b.decay_stage === 0) {
    // Stage 0: 선명함 — 전체 시기와 세부 요약 온전히 유지
    return { periodText: b.period_label, bodyText: `${b.topic}: ${b.summary}` };
  }
  const scrubbed = scrubBackstoryFineDetails(b.summary);
  const scrubbedPeriod = scrubBackstoryFineDetails(b.period_label);
  const sentences = splitBackstorySentences(scrubbed);
  if (b.decay_stage === 1) {
    // Stage 1: 대체로 기억남 — 세세한 숫자·날짜가 무뎌지고 핵심 1~2문장 위주로 남음
    const kept = sentences.slice(0, 2).join(" ");
    const body = kept.length > 130 ? kept.slice(0, 130).trim() + "…" : kept;
    return { periodText: scrubbedPeriod, bodyText: `${b.topic}: ${body}` };
  }
  if (b.decay_stage === 2) {
    // Stage 2: 큰 줄기만 남음 — 부수적 정황 소멸, 첫 핵심 문장(최대 75자)만 유지
    const first = sentences[0] ?? scrubbed;
    const body = first.length > 75 ? first.slice(0, 75).trim() + "…" : first;
    return { periodText: `${scrubbedPeriod} 무렵`, bodyText: `${b.topic}: ${body}` };
  }
  if (b.decay_stage === 3) {
    // Stage 3: 흐릿한 단편 — 전후 경위 소멸, 첫 짧은 구절만 단편으로 남음
    const first = sentences[0] ?? scrubbed;
    const clause = first.split(/[,，·—-]/)[0]?.trim() ?? first;
    const frag = clause.length > 34 ? clause.slice(0, 34).trim() : clause;
    return {
      periodText: `예전(${scrubbedPeriod}쯤으로 어렴풋이 기억)`,
      bodyText: `${b.topic} — "${frag}…" 정도의 단편만 남고 구체적 경위는 흐릿함`,
    };
  }
  // Stage 4: 희미한 잔상 — 본문 서사 완전 마스킹, 주제만 어렴풋이 잔존
  return {
    periodText: "시기 가물가물함",
    bodyText: `${b.topic} — 관련된 일이 있었다는 희미한 잔상만 남고 세부 내용은 기억나지 않음`,
  };
}

export function formatBackstoryBlock(
  backstories: PersonaBackstoryRecord[],
): string {
  if (backstories.length === 0) return "";
  return [
    "=== 과거 · 어린 시절 기억 (풍화 단계만큼만 실제 인지 가능 · 사라진 세부 내용 임의 복원 금지) ===",
    ...backstories.map((b) => {
      const masked = maskBackstoryByStage(b);
      const clarity = b.is_core
        ? "영구 핵심 기억"
        : BACKSTORY_CLARITY[b.decay_stage] ?? "기억";
      return `- [${masked.periodText} · 강렬함 ${b.intensity}/10 · ${clarity}] ${masked.bodyText}`;
    }),
  ].join("\n");
}

export function computeStrideAndWalkSpeed(
  heightCm: number,
  strideFactor = 1.0,
  gender: "female" | "male" | "other" = "other",
): { stride_cm: number; walk_speed_kmh: number } {
  const h = Math.max(120, Math.min(220, heightCm));
  const baseRatio = gender === "female" ? 0.412 : 0.415;
  const clampedFactor = Math.max(0.94, Math.min(1.06, strideFactor));

  const strideCm = Math.round(h * baseRatio * clampedFactor * 10) / 10;
  // Natural comfortable cadence ~108 steps/min -> km/h = (stride_m * 108 * 60) / 1000
  const rawSpeed = ((strideCm / 100) * 108 * 60) / 1000;
  const walkSpeedKmh = Math.round(Math.max(3.4, Math.min(5.6, rawSpeed)) * 10) / 10;
  return { stride_cm: strideCm, walk_speed_kmh: walkSpeedKmh };
}

export function calcWalkMinutesFromBody(
  distanceKm: number,
  body: PersonaBodyRecord | null,
): number {
  const speed = body && body.walk_speed_kmh > 0 ? body.walk_speed_kmh : 4.3;
  return Math.max(1, Math.round((distanceKm / speed) * 60));
}

export function getPersonaBody(db: DatabaseSync): PersonaBodyRecord | null {
  const row = db
    .prepare(
      `SELECT persona_hash, height_cm, weight_kg, build, stride_cm, walk_speed_kmh, inferred_fields_json, updated_at
       FROM persona_body WHERE id = 1`,
    )
    .get() as Record<string, unknown> | undefined;
  if (!row) return null;
  let inferred: string[] = [];
  try {
    const parsed = JSON.parse(String(row.inferred_fields_json ?? "[]"));
    if (Array.isArray(parsed)) inferred = parsed.map(String).filter(Boolean);
  } catch {
    inferred = [];
  }
  return {
    persona_hash: String(row.persona_hash ?? ""),
    height_cm: Math.round(Number(row.height_cm ?? 162) * 10) / 10,
    weight_kg: Math.round(Number(row.weight_kg ?? 50) * 10) / 10,
    build: String(row.build ?? "보통 체형"),
    stride_cm: Math.round(Number(row.stride_cm ?? 67) * 10) / 10,
    walk_speed_kmh: Math.round(Number(row.walk_speed_kmh ?? 4.3) * 10) / 10,
    inferred_fields: inferred,
    updated_at: String(row.updated_at ?? ""),
  };
}

export function savePersonaBody(
  db: DatabaseSync,
  body: Omit<PersonaBodyRecord, "updated_at">,
  now = new Date(),
): PersonaBodyRecord {
  const stamp = formatMinute(now);
  db.prepare(
    `INSERT OR REPLACE INTO persona_body(id, persona_hash, height_cm, weight_kg, build, stride_cm, walk_speed_kmh, inferred_fields_json, updated_at)
     VALUES(1, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    body.persona_hash,
    body.height_cm,
    body.weight_kg,
    body.build,
    body.stride_cm,
    body.walk_speed_kmh,
    JSON.stringify(body.inferred_fields),
    stamp,
  );
  // Recalculate walk_min for all existing routes in place_routes using the updated stride/walk speed
  const routes = db
    .prepare("SELECT id, distance_km FROM place_routes")
    .all() as Array<{ id: number; distance_km: number }>;
  const upd = db.prepare("UPDATE place_routes SET walk_min = ? WHERE id = ?");
  const fullBody: PersonaBodyRecord = { ...body, updated_at: stamp };
  for (const r of routes) {
    upd.run(calcWalkMinutesFromBody(Number(r.distance_km), fullBody), r.id);
  }
  return fullBody;
}

export function formatPersonaBodyBlock(body: PersonaBodyRecord | null): string {
  if (!body) return "";
  const infNote =
    body.inferred_fields.length > 0
      ? ` (추론 항목: ${body.inferred_fields.join(", ")})`
      : "";
  return `=== 신체 · 체형 · 보폭 정보 ===\n- 키 ${body.height_cm}cm / 몸무게 ${body.weight_kg}kg / 체형: ${body.build}${infNote}\n- 보폭 약 ${body.stride_cm}cm (도보 평속 약 ${body.walk_speed_kmh}km/h · 도보 이동시간에 자동 반영됨)`;
}

export function getWorldMap(db: DatabaseSync): WorldMapState {
  const placeRows = db
    .prepare(
      "SELECT id, name, category, is_real_landmark, note, created_at FROM places ORDER BY id ASC LIMIT 40",
    )
    .all() as Array<Record<string, unknown>>;
  const routeRows = db
    .prepare(
      "SELECT id, from_place, to_place, distance_km, walk_min, transit_min, transit_detail, created_at FROM place_routes ORDER BY id ASC LIMIT 60",
    )
    .all() as Array<Record<string, unknown>>;
  return {
    places: placeRows.map((r) => ({
      id: Number(r.id),
      name: String(r.name),
      category: String(r.category ?? "장소"),
      is_real_landmark: Number(r.is_real_landmark) === 1,
      note: String(r.note ?? ""),
      created_at: String(r.created_at ?? ""),
    })),
    routes: routeRows.map((r) => ({
      id: Number(r.id),
      from_place: String(r.from_place),
      to_place: String(r.to_place),
      distance_km: Math.round(Number(r.distance_km ?? 1) * 10) / 10,
      walk_min: Math.max(1, Math.round(Number(r.walk_min ?? 15))),
      transit_min: Math.max(0, Math.round(Number(r.transit_min ?? 0))),
      transit_detail: String(r.transit_detail ?? ""),
      created_at: String(r.created_at ?? ""),
    })),
  };
}

export function applyWorldMapUpdates(
  db: DatabaseSync,
  updates: {
    places?: Array<{
      name: string;
      category?: string;
      is_real_landmark?: boolean;
      note?: string;
    }>;
    routes?: Array<{
      from_place: string;
      to_place: string;
      distance_km: number;
      walk_min: number;
      transit_min?: number;
      transit_detail?: string;
    }>;
  },
  now = new Date(),
): number {
  const stamp = formatMinute(now);
  let count = 0;

  if (Array.isArray(updates.places)) {
    const stmt = db.prepare(
      `INSERT INTO places(name, category, is_real_landmark, note, created_at)
       VALUES(?, ?, ?, ?, ?)
       ON CONFLICT(name) DO UPDATE SET
         category = CASE WHEN excluded.category != '' THEN excluded.category ELSE places.category END,
         is_real_landmark = CASE WHEN excluded.is_real_landmark = 1 THEN 1 ELSE places.is_real_landmark END,
         note = CASE WHEN excluded.note != '' THEN excluded.note ELSE places.note END`,
    );
    for (const p of updates.places.slice(0, 12)) {
      const name = String(p?.name ?? "").trim();
      if (!name) continue;
      stmt.run(
        name,
        String(p.category ?? "장소").trim() || "장소",
        p.is_real_landmark ? 1 : 0,
        String(p.note ?? "").trim(),
        stamp,
      );
      count++;
    }
  }

  if (Array.isArray(updates.routes)) {
    const body = getPersonaBody(db);
    const ensurePlace = db.prepare(
      "INSERT OR IGNORE INTO places(name, category, is_real_landmark, note, created_at) VALUES(?, '장소', 0, '', ?)",
    );
    const routeStmt = db.prepare(
      `INSERT INTO place_routes(from_place, to_place, distance_km, walk_min, transit_min, transit_detail, created_at)
       VALUES(?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(from_place, to_place) DO UPDATE SET
         distance_km = excluded.distance_km,
         walk_min = excluded.walk_min,
         transit_min = excluded.transit_min,
         transit_detail = CASE WHEN excluded.transit_detail != '' THEN excluded.transit_detail ELSE place_routes.transit_detail END`,
    );
    for (const r of updates.routes.slice(0, 20)) {
      const a = String(r?.from_place ?? "").trim();
      const b = String(r?.to_place ?? "").trim();
      if (!a || !b || a === b) continue;
      const [fromP, toP] = a.localeCompare(b, "ko") <= 0 ? [a, b] : [b, a];
      const dist = Number(r.distance_km);
      const walk = Number(r.walk_min);
      const transit = Number(r.transit_min ?? 0);
      if (!Number.isFinite(dist) || dist <= 0 || dist > 200) continue;
      const safeDist = Math.round(dist * 10) / 10;
      // Always align walking time with the character's stride / walking speed when persona_body exists
      const safeWalk = body
        ? calcWalkMinutesFromBody(safeDist, body)
        : Number.isFinite(walk) && walk >= 1
          ? Math.round(walk)
          : Math.max(2, Math.round(safeDist * 14));
      const safeTransit =
        Number.isFinite(transit) && transit > 0 ? Math.round(transit) : 0;
      ensurePlace.run(fromP, stamp);
      ensurePlace.run(toP, stamp);
      routeStmt.run(
        fromP,
        toP,
        safeDist,
        safeWalk,
        safeTransit,
        String(r.transit_detail ?? "").trim(),
        stamp,
      );
      count++;
    }
  }
  return count;
}

export function formatWorldMapBlock(map: WorldMapState): string {
  if (map.places.length === 0 && map.routes.length === 0) return "";
  const lines: string[] = [
    "=== 생활 지도 (장소·거리·이동시간 — 모든 이동과 시간표에 일관되게 반영) ===",
  ];
  if (map.places.length > 0) {
    lines.push(
      "주요 장소: " +
        map.places
          .slice(0, 20)
          .map(
            (p) =>
              `${p.name}(${p.category}${p.is_real_landmark ? ",실제" : ""}${p.note ? `:${p.note}` : ""})`,
          )
          .join(" / "),
    );
  }
  if (map.routes.length > 0) {
    lines.push("구간별 거리 및 이동시간 (도보 30분 초과이거나 시간이 빠듯하면 교통편·환승 이용):");
    for (const r of map.routes.slice(0, 24)) {
      const transitPart =
        r.transit_min > 0
          ? ` / 교통편 ${r.transit_min}분${r.transit_detail ? `(${r.transit_detail})` : ""}`
          : " / 도보 이동";
      lines.push(
        `- ${r.from_place} ↔ ${r.to_place}: ${r.distance_km}km · 도보 ${r.walk_min}분${transitPart}`,
      );
    }
  }
  return lines.join("\n");
}

export function formatPersonaDriftBlock(drifts: PersonaDriftRecord[]): string {
  if (!drifts.length) return "";
  const catLabel = (c: PersonaDriftRecord["category"]) =>
    c === "speech" ? "말투" : c === "habit" ? "습관" : "성격";
  return [
    "사용자를 대할 때의 성격·말투·습관 변화 강도 (0~100%). 다른 사람에게 일반화하지 않는다.",
    ...drifts.map(d => `- [${catLabel(d.category)}] ${d.trait}: ${d.progress}%${d.locked ? " · 합의로 고정" : ""}`),
    "높을수록 해당 성향을 강하게 반영한다. 고정 합의는 기본 설정보다 우선해 합의된 강도로 유지한다.",
  ].join("\n");
}

export function getPromisesForDay(
  db: DatabaseSync,
  day: string,
): PromiseRecord[] {
  return getUpcomingPromises(db, day, 30).filter((p) => p.target_day === day);
}

/**
 * Splices or switches a new ScheduleBlock into an existing timetable:
 * - Removes existing blocks fully covered by [newStart, newEnd].
 * - Trims partially overlapping blocks cleanly so no two blocks collide.
/**
 * Converts a ScheduleBlock into a 1D minute interval [absStart, absEnd] relative to today 00:00:
 * - Yesterday's carry-over overnight block (day_offset: -1, e.g. 23:30-07:30) -> [-30, 450]
 * - Normal daytime block (day_offset: 0, e.g. 09:00-09:50) -> [540, 590]
 * - Tonight's overnight block (day_offset: 0, e.g. 23:30-07:30) -> [1410, 1890]
 */
export function getBlockTimelineRange(
  block: ScheduleBlock,
  fallbackIdx?: number,
): [number, number] | null {
  const s = parseClockMinutes(block.start);
  const e = parseClockMinutes(block.end);
  if (s < 0 || e < 0) return null;
  const dayOffset: -1 | 0 =
    block.day_offset === -1
      ? -1
      : block.day_offset === 0
        ? 0
        : fallbackIdx === 0 && s > e && e <= 12 * 60
          ? -1
          : 0;
  if (dayOffset === -1) {
    const absStart = s > e ? s - 24 * 60 : s;
    return absStart < e ? [absStart, e] : null;
  }
  if (s < e) return [s, e];
  if (s > e) return [s, e + 24 * 60];
  return null;
}

function formatAbsClock(absMin: number): { clock: string; day_offset: -1 | 0 } {
  const day_offset: -1 | 0 = absMin < 0 ? -1 : 0;
  const wrapped = ((absMin % (24 * 60)) + 24 * 60) % (24 * 60);
  return { clock: formatClockMinutes(wrapped), day_offset };
}

/**
 * Normalizes day_offset, sorts all blocks strictly by 1D timeline start/end,
 * and assigns sequential 0-based `order` indices so every block is uniquely addressable.
 */
export function indexAndSortTimetable(
  blocks: ScheduleBlock[],
): ScheduleBlock[] {
  const withRanges: Array<{
    block: ScheduleBlock;
    absStart: number;
    absEnd: number;
  }> = [];
  for (let idx = 0; idx < blocks.length; idx++) {
    const b = blocks[idx];
    const range = getBlockTimelineRange(b, idx);
    if (!range) continue;
    const day_offset: -1 | 0 = range[0] < 0 ? -1 : 0;
    withRanges.push({
      block: { ...b, day_offset },
      absStart: range[0],
      absEnd: range[1],
    });
  }

  withRanges.sort((a, b) => a.absStart - b.absStart || a.absEnd - b.absEnd);
  return withRanges.map((entry, idx) => ({
    ...entry.block,
    order: idx,
  }));
}

/**
 * Merges a new/changed block into an existing timetable on the unified 1D timeline:
 * - Splits or trims overlapping blocks cleanly (including overnight blocks).
 * - Re-sorts and re-indexes `order` (0, 1, 2, ...).
 */
export function mergeBlockIntoTimetable(
  blocks: ScheduleBlock[],
  incoming: ScheduleBlock,
): ScheduleBlock[] {
  const incomingRange = getBlockTimelineRange({
    ...incoming,
    day_offset: incoming.day_offset ?? 0,
  });
  if (!incomingRange) return indexAndSortTimetable(blocks);
  const [newStart, newEnd] = incomingRange;
  const normalized = indexAndSortTimetable(blocks);

  const updated: ScheduleBlock[] = [];
  for (const b of normalized) {
    const bRange = getBlockTimelineRange(b);
    if (!bRange) continue;
    const [bStart, bEnd] = bRange;
    // No overlap
    if (bEnd <= newStart || bStart >= newEnd) {
      updated.push(b);
      continue;
    }
    // Existing block spans across the entire incoming block -> split into before & after
    if (bStart < newStart && bEnd > newEnd) {
      const headEnd = formatAbsClock(newStart);
      const tailStart = formatAbsClock(newEnd);
      updated.push({
        ...b,
        end: headEnd.clock,
        day_offset: bStart < 0 ? -1 : 0,
      });
      updated.push({
        ...b,
        start: tailStart.clock,
        day_offset: tailStart.day_offset,
      });
      continue;
    }
    // Overlaps tail of existing block -> trim end
    if (bStart < newStart && bEnd > newStart) {
      if (newStart - bStart >= 5) {
        const trimmedEnd = formatAbsClock(newStart);
        updated.push({
          ...b,
          end: trimmedEnd.clock,
          day_offset: bStart < 0 ? -1 : 0,
        });
      }
      continue;
    }
    // Overlaps head of existing block -> trim start
    if (bStart < newEnd && bEnd > newEnd) {
      if (bEnd - newEnd >= 5) {
        const trimmedStart = formatAbsClock(newEnd);
        updated.push({
          ...b,
          start: trimmedStart.clock,
          day_offset: trimmedStart.day_offset,
        });
      }
      continue;
    }
    // Otherwise fully covered by incoming -> replaced/dropped
  }

  updated.push({
    ...incoming,
    day_offset: newStart < 0 ? -1 : 0,
  });
  return indexAndSortTimetable(updated);
}

// Restore only the slices displaced by this promise. Later overlapping promises
// keep their own blocks and get the same correction in their undo snapshots.
function removePromiseFromPlan(db: DatabaseSync, promise: PromiseRecord) {
  const snapshot = db.prepare("SELECT plan_before_json FROM promises WHERE id=?").get(promise.id);
  const before: ScheduleBlock[] = JSON.parse(String(snapshot?.plan_before_json || "[]"));
  const restore = (blocks: ScheduleBlock[]) => {
    const restored: ScheduleBlock[] = [];
    let changed = false;
    for (const [i, block] of blocks.entries()) {
      if (!block.from_promise || (block.promise_id ? block.promise_id !== promise.id : block.title !== promise.title)) {
        restored.push(block); continue;
      }
      changed = true;
      const span = getBlockTimelineRange(block, i);
      if (!span) continue;
      for (const [j, original] of before.entries()) {
        const previous = getBlockTimelineRange(original, j);
        if (!previous) continue;
        const start = Math.max(span[0],previous[0]), end = Math.min(span[1],previous[1]);
        if (start < end) restored.push({...original, start:formatAbsClock(start).clock, end:formatAbsClock(end).clock, day_offset:start < 0 ? -1 : 0});
      }
    }
    return changed ? JSON.stringify(indexAndSortTimetable(restored)) : "";
  };
  const plan = getDailyPlan(db,promise.target_day);
  const updated = plan && restore(plan.blocks);
  if (updated) db.prepare("UPDATE daily_plan SET plan_json=? WHERE day=?").run(updated,promise.target_day);
  for (const row of db.prepare("SELECT id,plan_before_json FROM promises WHERE target_day=? AND id!=? AND plan_before_json!='' AND status IN ('scheduled','applied')").all(promise.target_day,promise.id)) {
    const corrected = restore(JSON.parse(String(row.plan_before_json)));
    if (corrected) db.prepare("UPDATE promises SET plan_before_json=? WHERE id=?").run(corrected,row.id);
  }
}

export function applyPromiseToPlan(
  db: DatabaseSync,
  promise: PromiseRecord,
): boolean {
  // Simple contact/message reservations (occupies_schedule === false) stay as timed
  // reminder notifications only — they must NEVER overwrite or slice a block out of daily_plan.
  if (!promise.occupies_schedule) return false;
  const plan = getDailyPlan(db, promise.target_day);
  if (!plan || plan.blocks.length === 0) return false;
  if (!promise.start_time) return false;

  const startMin = parseClockMinutes(promise.start_time);
  if (startMin < 0) return false;
  const rawEndMin = promise.end_time ? parseClockMinutes(promise.end_time) : -1;
  let endMin = -1;
  if (rawEndMin > startMin) {
    endMin = rawEndMin;
  } else if (
    rawEndMin >= 0 &&
    rawEndMin < startMin &&
    rawEndMin + 24 * 60 - startMin <= 12 * 60
  ) {
    // Valid overnight promise (e.g. 22:00-01:00)
    endMin = rawEndMin + 24 * 60;
  }
  if (endMin < 0) {
    // Fallback only if model omitted end_time: fit cleanly up to the next block boundary on the 1D timeline
    const nextStart = plan.blocks
      .map((b, idx) => getBlockTimelineRange(b, idx))
      .filter((r): r is [number, number] => r !== null && r[0] > startMin)
      .map((r) => r[0])
      .sort((a, b) => a - b)[0];
    endMin =
      nextStart !== undefined &&
      nextStart - startMin >= 5 &&
      nextStart - startMin <= 180
        ? nextStart
        : Math.min(24 * 60, startMin + 60);
  }

  // Keep tonight's sleep block anchored at the tail of today's 1D timeline (avoid creating a post-midnight 00:xx-07:30 block that sorts to morning)
  const planEndMin =
    endMin > 23 * 60 + 55 && startMin < 23 * 60 + 50
      ? 23 * 60 + 55
      : Math.min(24 * 60, endMin);

  const block: ScheduleBlock = {
    start: formatClockMinutes(startMin),
    end: formatClockMinutes(planEndMin),
    title: promise.title,
    detail: promise.detail || promise.title,
    location: promise.location || undefined,
    can_reply: promise.can_reply,
    busy_reason: promise.can_reply ? "" : promise.title,
    from_promise: true,
    promise_id: promise.id,
  };

  const conflictsWithProtected = plan.blocks.some(block => {
    const range = getBlockTimelineRange(block);
    return (block.is_fixed || block.is_routine) && range && startMin < range[1] && range[0] < planEndMin;
  });
  if (conflictsWithProtected) return false;

  const beforeSnapshot = JSON.stringify(plan.blocks);
  const merged = mergeBlockIntoTimetable(plan.blocks, block);
  db.prepare("UPDATE daily_plan SET plan_json = ? WHERE day = ?").run(
    JSON.stringify(merged),
    promise.target_day,
  );
  db.prepare(
    "UPDATE promises SET status = 'applied', plan_before_json = CASE WHEN plan_before_json = '' THEN ? ELSE plan_before_json END WHERE id = ?",
  ).run(beforeSnapshot, promise.id);
  return true;
}

/**
 * When the character and user part ways early during an active promise (before its scheduled end_time),
 * trims the active promise block in today's `daily_plan` to `now` (and fills the freed gap cleanly)
 * and updates the matching `promises` row's `end_time` & `status = 'done'`.
 */
export function endActivePromiseEarly(
  db: DatabaseSync,
  now = new Date(),
): boolean {
  const today = formatDay(now);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const plan = getDailyPlan(db, today);
  let changed = false;

  if (plan && plan.blocks.length > 0) {
    const blocks = indexAndSortTimetable(plan.blocks);
    const updated: ScheduleBlock[] = [];
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      const range = getBlockTimelineRange(b, i);
      if (
        b.from_promise &&
        range &&
        range[0] <= nowMin &&
        nowMin < range[1]
      ) {
        const earlyEndMin = Math.max(range[0] + 1, nowMin);
        const earlyEndClock = formatClockMinutes(earlyEndMin);
        updated.push({
          ...b,
          end: earlyEndClock,
        });
        const freed = range[1] - earlyEndMin;
        if (freed >= 5) {
          const next = blocks[i + 1];
          const nextRange = next ? getBlockTimelineRange(next, i + 1) : null;
          if (
            next &&
            !next.is_fixed &&
            !next.from_promise &&
            nextRange &&
            nextRange[0] === range[1]
          ) {
            // Extend the immediately following flexible block back to earlyEndClock
            blocks[i + 1] = {
              ...next,
              start: earlyEndClock,
            };
          } else {
            updated.push({
              start: earlyEndClock,
              end: formatClockMinutes(Math.min(24 * 60, range[1])),
              title: "여유 시간",
              detail: "약속이 일찍 끝나 생긴 여유 시간",
              can_reply: true,
              busy_reason: "",
              day_offset: 0,
            });
          }
        }
        changed = true;
      } else {
        updated.push(b);
      }
    }
    if (changed) {
      db.prepare("UPDATE daily_plan SET plan_json = ? WHERE day = ?").run(
        JSON.stringify(indexAndSortTimetable(updated)),
        today,
      );
    }
  }

  // Also update matching active promise rows on today
  const activePromises = db
    .prepare(
      `SELECT id, start_time, end_time FROM promises
       WHERE target_day = ? AND status IN ('scheduled', 'applied')`,
    )
    .all(today) as Array<{ id: number; start_time: string; end_time: string }>;
  for (const p of activePromises) {
    const s = parseClockMinutes(p.start_time);
    const e = parseClockMinutes(p.end_time);
    const resolvedEnd =
      s >= 0 && e >= 0 && e < s && e + 24 * 60 - s <= 12 * 60
        ? e + 24 * 60
        : e;
    if (s >= 0 && s <= nowMin && (resolvedEnd < 0 || nowMin < resolvedEnd)) {
      const earlyEndClock = formatClockMinutes(Math.max(s + 1, nowMin));
      db.prepare(
        "UPDATE promises SET end_time = ?, status = 'done' WHERE id = ?",
      ).run(earlyEndClock, p.id);
      changed = true;
    }
  }

  return changed;
}

export type ScheduleRigidity = "hard_fixed" | "social" | "personal_flex";

function normalizeBlockRigidity(
  raw: unknown,
  isFixed?: boolean,
  canReply?: boolean,
): ScheduleRigidity | "free" {
  if (isFixed) return "hard_fixed";
  const s = String(raw ?? "").trim().toLowerCase();
  if (s === "hard_fixed" || s === "social" || s === "personal_flex" || s === "free") {
    return s;
  }
  return canReply === false ? "personal_flex" : "free";
}

export function classifyScheduleRigidity(b: ScheduleBlock): ScheduleRigidity {
  if (b.is_fixed || b.rigidity === "hard_fixed") return "hard_fixed";
  if (b.rigidity === "social") return "social";
  return "personal_flex";
}

export function isEncounterHighTension(db: DatabaseSync): boolean {
  return (
    String(
      db
        .prepare(
          "SELECT value FROM settings WHERE name='encounter_high_tension'",
        )
        .get()?.value ?? "0",
    ) === "1"
  );
}

function isObligatoryScheduleBlock(b: ScheduleBlock): boolean {
  if (b.is_fixed) return true;
  if (b.rigidity) {
    return (
      b.rigidity === "hard_fixed" ||
      b.rigidity === "social" ||
      b.rigidity === "personal_flex"
    );
  }
  return !b.can_reply;
}

/**
 * Returns the nearest upcoming obligatory schedule block (fixed routine, unavailable block,
 * meal/family/class/work/sleep/shower/curfew) and how many minutes remain until it starts.
 */
export function getUpcomingObligatorySchedule(
  db: DatabaseSync,
  now = new Date(),
): {
  nextBlock: ScheduleBlock;
  minutesUntil: number;
  blockKey: string;
  rigidity: ScheduleRigidity;
} | null {
  const today = formatDay(now);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const plan = getDailyPlan(db, today);
  if (!plan || plan.blocks.length === 0) return null;

  const blocks = indexAndSortTimetable(plan.blocks);
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.from_promise) continue;
    const range = getBlockTimelineRange(b, i);
    if (!range) continue;
    if (range[0] > nowMin && isObligatoryScheduleBlock(b)) {
      return {
        nextBlock: b,
        minutesUntil: range[0] - nowMin,
        blockKey: `${today}|${b.start}-${b.end}|${b.title}`,
        rigidity: classifyScheduleRigidity(b),
      };
    }
  }
  return null;
}

/**
 * When `in_encounter = 1` AND `encounter_high_tension = 1` right before a flexible or social block
 * (`minutesUntil <= 3`), automatically defers that block's start time forward in `daily_plan`
 * (personal_flex: +10m up to +20m max; social: +5m up to +8m max; hard_fixed: 0m)
 * so peak emotional moments aren't abruptly cut off and the timetable stays synced with reality.
 */
export function deferScheduleForHighTension(
  db: DatabaseSync,
  now = new Date(),
): { deferred: boolean; rigidity: ScheduleRigidity; shiftedBy: number } | null {
  const user = getUserPerson(db);
  if (!user.in_encounter || !isEncounterHighTension(db)) return null;

  const upcoming = getUpcomingObligatorySchedule(db, now);
  if (!upcoming || upcoming.minutesUntil > 3) return null;

  const { nextBlock, rigidity } = upcoming;
  if (rigidity === "hard_fixed") {
    return { deferred: false, rigidity, shiftedBy: 0 };
  }

  const today = formatDay(now);
  const deferId = `${today}|${nextBlock.title}`;
  const prevDeferId = String(
    db
      .prepare(
        "SELECT value FROM settings WHERE name='encounter_deferred_id'",
      )
      .get()?.value ?? "",
  );
  const prevDeferMin =
    prevDeferId === deferId
      ? Number(
          db
            .prepare(
              "SELECT value FROM settings WHERE name='encounter_deferred_min'",
            )
            .get()?.value ?? 0,
        )
      : 0;

  const maxDefer = rigidity === "personal_flex" ? 20 : 8;
  const step = rigidity === "personal_flex" ? 10 : 5;
  if (prevDeferMin >= maxDefer) {
    return { deferred: false, rigidity, shiftedBy: 0 };
  }

  const plan = getDailyPlan(db, today);
  if (!plan || plan.blocks.length === 0) return null;
  const blocks = indexAndSortTimetable(plan.blocks);
  const idx = blocks.findIndex(
    (b) =>
      b.order === nextBlock.order &&
      b.start === nextBlock.start &&
      b.end === nextBlock.end,
  );
  if (idx < 0) return null;
  const range = getBlockTimelineRange(blocks[idx], idx);
  if (!range) return null;

  const actualStep = Math.min(step, maxDefer - prevDeferMin);
  const newStartMin = Math.min(range[1] - 10, range[0] + actualStep);
  if (newStartMin <= range[0] || newStartMin >= 23 * 60 + 50) {
    return { deferred: false, rigidity, shiftedBy: 0 };
  }
  const newStartClock = formatClockMinutes(newStartMin);
  blocks[idx] = { ...blocks[idx], start: newStartClock };
  if (idx > 0) {
    const prevRange = getBlockTimelineRange(blocks[idx - 1], idx - 1);
    if (prevRange && prevRange[1] === range[0]) {
      blocks[idx - 1] = { ...blocks[idx - 1], end: newStartClock };
    }
  }

  db.prepare("UPDATE daily_plan SET plan_json = ? WHERE day = ?").run(
    JSON.stringify(indexAndSortTimetable(blocks)),
    today,
  );
  db.prepare(
    "INSERT OR REPLACE INTO settings(name, value) VALUES('encounter_deferred_id', ?)",
  ).run(deferId);
  db.prepare(
    "INSERT OR REPLACE INTO settings(name, value) VALUES('encounter_deferred_min', ?)",
  ).run(String(prevDeferMin + (newStartMin - range[0])));

  return { deferred: true, rigidity, shiftedBy: newStartMin - range[0] };
}

/**
 * Checks whether an active encounter (`in_encounter = 1`) is 1~3 minutes away from an obligatory
 * schedule block and hasn't sent a pre-farewell proposal for that block yet.
 * Keeps `in_encounter = 1` so the user and character can exchange final goodbyes naturally.
 */
export function getEncounterPreFarewell(
  db: DatabaseSync,
  now = new Date(),
): {
  nextBlock: ScheduleBlock;
  minutesUntil: number;
  rigidity: ScheduleRigidity;
  highTension: boolean;
} | null {
  const user = getUserPerson(db);
  if (!user.in_encounter) return null;

  const upcoming = getUpcomingObligatorySchedule(db, now);
  if (!upcoming || upcoming.minutesUntil < 1 || upcoming.minutesUntil > 3) {
    return null;
  }

  const lastPreKey = String(
    db
      .prepare(
        "SELECT value FROM settings WHERE name='last_pre_farewell_block_key'",
      )
      .get()?.value ?? "",
  );
  if (lastPreKey === upcoming.blockKey) return null;

  db.prepare(
    "INSERT OR REPLACE INTO settings(name, value) VALUES('last_pre_farewell_block_key', ?)",
  ).run(upcoming.blockKey);
  return {
    nextBlock: upcoming.nextBlock,
    minutesUntil: upcoming.minutesUntil,
    rigidity: upcoming.rigidity,
    highTension: isEncounterHighTension(db),
  };
}

/**
 * Checks whether an active in-person encounter (`in_encounter = 1`) must now end because
 * a different scheduled block (e.g. dinner, class, academy, sleep) has started.
 * - Returns `null` if `in_encounter` is already false (e.g. user parted ways early in chat),
 *   so automatic farewell chat will NEVER trigger after an early parting.
 * - Otherwise flips `in_encounter = 0`, marks any finished promise `done`, and returns the next block.
 */
export function closeStaleEncounterIfNeeded(
  db: DatabaseSync,
  now = new Date(),
  chatBoundary = 0,
  staleSec = 2 * 3600,
): boolean {
  const user = getUserPerson(db);
  if (!user.in_encounter) return false;
  const row = db
    .prepare("SELECT MAX(t) AS lastT FROM chat WHERE rowid > ?")
    .get(chatBoundary) as { lastT: number | null } | undefined;
  if (row?.lastT === null || row?.lastT === undefined) {
    db.prepare("UPDATE people SET in_encounter = 0 WHERE is_user = 1").run();
    db.prepare("INSERT OR REPLACE INTO settings VALUES('encounter_high_tension','0')").run();
    return true;
  }
  const lastDate = new Date(Number(row.lastT) * 1000);
  const gapSec = now.getTime() / 1000 - Number(row.lastT);
  const dayChanged = formatDay(lastDate) !== formatDay(now);
  if (gapSec >= staleSec || dayChanged) {
    db.prepare("UPDATE people SET in_encounter = 0 WHERE is_user = 1").run();
    db.prepare("INSERT OR REPLACE INTO settings VALUES('encounter_high_tension','0')").run();
    return true;
  }
  return false;
}

export function endEncounterForNextSchedule(
  db: DatabaseSync,
  now = new Date(),
): {
  nextBlock: ScheduleBlock;
  endedPromiseTitle: string;
  rigidity: ScheduleRigidity;
  highTension: boolean;
} | null {
  const user = getUserPerson(db);
  if (!user.in_encounter) return null;
  const highTension = isEncounterHighTension(db);

  const today = formatDay(now);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const plan = getDailyPlan(db, today);
  if (!plan || plan.blocks.length === 0) return null;

  const blocks = indexAndSortTimetable(plan.blocks);
  const avail = getAvailability(db, now);
  const cur = avail.currentBlock;
  if (!cur || cur.from_promise) return null;

  const curIdx = blocks.findIndex(
    (b) => b.order === cur.order && b.start === cur.start && b.end === cur.end,
  );
  const curRange = curIdx >= 0 ? getBlockTimelineRange(blocks[curIdx], curIdx) : null;
  if (!curRange) return null;

  // Only end an active encounter for a genuinely obligatory schedule (fixed routine, unavailable block,
  // meal/family/class/work/sleep/curfew), NEVER for casual solo leisure blocks like "취미 및 정리" or "자유 시간".
  if (!isObligatoryScheduleBlock(cur)) return null;

  // Hard per-block deduplication so the same schedule block can NEVER fire farewell twice
  const blockKey = `${today}|${cur.start}-${cur.end}|${cur.title}`;
  const lastKey = String(
    db
      .prepare("SELECT value FROM settings WHERE name='last_farewell_block_key'")
      .get()?.value ?? "",
  );
  if (lastKey === blockKey) return null;

  // Check if a promise block just ended right before `cur`
  let endedPromiseTitle = "";
  const prev = curIdx > 0 ? blocks[curIdx - 1] : null;
  if (prev?.from_promise) {
    const prevRange = getBlockTimelineRange(prev, curIdx - 1);
    if (prevRange && prevRange[1] <= nowMin && nowMin - prevRange[1] <= 30) {
      endedPromiseTitle = prev.title;
    }
  }

  // Or check if `cur` started after the encounter began (last_encounter_at)
  const encRow = db
    .prepare("SELECT last_encounter_at FROM people WHERE is_user = 1 LIMIT 1")
    .get() as { last_encounter_at?: string } | undefined;
  const lastEncAt = String(encRow?.last_encounter_at ?? "");
  let startedAfterEncounter = false;
  if (lastEncAt && lastEncAt.startsWith(today)) {
    const encMin = parseClockMinutes(lastEncAt.slice(11, 16));
    if (encMin >= 0 && curRange[0] > encMin) {
      startedAfterEncounter = true;
    }
  } else if (lastEncAt && lastEncAt < today) {
    startedAfterEncounter = true;
  }

  if (!endedPromiseTitle && !startedAfterEncounter) return null;

  // End encounter atomically & record blockKey so this fires at most once per schedule block
  db.prepare("UPDATE people SET in_encounter = 0 WHERE is_user = 1").run();
  db.prepare(
    "INSERT OR REPLACE INTO settings(name, value) VALUES('encounter_high_tension', '0')",
  ).run();
  db.prepare(
    "INSERT OR REPLACE INTO settings(name, value) VALUES('last_farewell_block_key', ?)",
  ).run(blockKey);

  // Mark any finished promises on today as done
  const activePromises = db
    .prepare(
      `SELECT id, start_time, end_time, title FROM promises
       WHERE target_day = ? AND status IN ('scheduled', 'applied')`,
    )
    .all(today) as Array<{
    id: number;
    start_time: string;
    end_time: string;
    title: string;
  }>;
  for (const p of activePromises) {
    const s = parseClockMinutes(p.start_time);
    const e = parseClockMinutes(p.end_time);
    const resolvedEnd =
      s >= 0 && e >= 0 && e < s && e + 24 * 60 - s <= 12 * 60
        ? e + 24 * 60
        : e;
    if (resolvedEnd >= 0 && resolvedEnd <= nowMin) {
      db.prepare("UPDATE promises SET status = 'done' WHERE id = ?").run(p.id);
      if (!endedPromiseTitle) endedPromiseTitle = p.title;
    }
  }

  return {
    nextBlock: cur,
    endedPromiseTitle,
    rigidity: classifyScheduleRigidity(cur),
    highTension,
  };
}

/**
 * Reverts promises, their timetable mutations, daily life logs, and chat-extracted
 * memories/details created at or after `cutoffMinute` ("YYYY-MM-DD HH:MM") when a chat message is rolled back.
 */
export function rollbackLifeSince(
  db: DatabaseSync,
  cutoffMinute: string,
): { rolledBackPromises: number; rolledBackLogs: number } {
  if (!cutoffMinute) return { rolledBackPromises: 0, rolledBackLogs: 0 };

  // 1. Revert promises in reverse chronological order so stacked plan_before_json snapshots unwind cleanly
  const affectedPromises = db
    .prepare(
      `SELECT id, target_day, title, plan_before_json
       FROM promises
       WHERE created_at >= ?
       ORDER BY id DESC`,
    )
    .all(cutoffMinute) as Array<{
    id: number;
    target_day: string;
    title: string;
    plan_before_json: string;
  }>;

  for (const p of affectedPromises) {
    if (p.plan_before_json) {
      db.prepare("UPDATE daily_plan SET plan_json = ? WHERE day = ?").run(
        p.plan_before_json,
        p.target_day,
      );
    } else {
      const plan = getDailyPlan(db, p.target_day);
      if (plan && plan.blocks.length > 0) {
        const filtered = indexAndSortTimetable(
          plan.blocks.filter(
            (b) => !(b.from_promise && b.title === p.title),
          ),
        );
        db.prepare("UPDATE daily_plan SET plan_json = ? WHERE day = ?").run(
          JSON.stringify(filtered),
          p.target_day,
        );
      }
    }
  }
  const delPromises = db
    .prepare("DELETE FROM promises WHERE created_at >= ?")
    .run(cutoffMinute);

  // 2. Revert daily life logs generated at/after the rolled-back chat message
  const delLogs = db
    .prepare("DELETE FROM life_log WHERE occurred_at >= ?")
    .run(cutoffMinute);

  // 3. Revert chat-originated backstory, chat memories, and chat details created at/after cutoff
  db.prepare("DELETE FROM persona_backstory WHERE created_at >= ?").run(
    cutoffMinute,
  );
  db.prepare(
    "DELETE FROM memories WHERE source IN ('chat', 'mixed') AND created_at >= ?",
  ).run(cutoffMinute);
  db.prepare(
    "DELETE FROM persona_details WHERE source = 'chat' AND updated_at >= ?",
  ).run(cutoffMinute);

  return {
    rolledBackPromises: Number(delPromises.changes),
    rolledBackLogs: Number(delLogs.changes),
  };
}

function parseClockMinutes(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return -1;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 24 || min < 0 || min > 59) return -1;
  return h * 60 + min;
}

function normalizeClock(value: unknown, fallback: string): string {
  const raw = String(value ?? "").trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw);
  if (!m) return fallback;
  const h = Math.max(0, Math.min(24, Number(m[1])));
  const min = h === 24 ? 0 : Math.max(0, Math.min(59, Number(m[2])));
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

export function getCurrentBlock(
  plan: DailyPlan | null,
  now = new Date(),
): ScheduleBlock | null {
  if (!plan || plan.blocks.length === 0) return null;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  for (let idx = 0; idx < plan.blocks.length; idx++) {
    const b = plan.blocks[idx];
    const range = getBlockTimelineRange(b, idx);
    if (!range) continue;
    const [absStart, absEnd] = range;
    if (nowMin >= absStart && nowMin < absEnd) return b;
  }
  return null;
}

export function getNextBlock(
  plan: DailyPlan | null,
  now = new Date(),
): ScheduleBlock | null {
  if (!plan || plan.blocks.length === 0) return null;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  for (let idx = 0; idx < plan.blocks.length; idx++) {
    const b = plan.blocks[idx];
    const range = getBlockTimelineRange(b, idx);
    if (!range) continue;
    if (range[0] > nowMin) return b;
  }
  return null;
}

export function getCurrentSubBlock(
  block: ScheduleBlock | null,
  now = new Date(),
): SubScheduleBlock | null {
  if (!block?.sub_blocks?.length) return null;
  const nowMin = now.getHours() * 60 + now.getMinutes();
  for (const sub of block.sub_blocks) {
    const s = parseClockMinutes(sub.start);
    const e = parseClockMinutes(sub.end);
    if (s >= 0 && e > s && nowMin >= s && nowMin < e) return sub;
  }
  return null;
}

export function applyAcademicBlocks(blocks: ScheduleBlock[], academic: ScheduleBlock[]): ScheduleBlock[] {
  if (!academic.length) return blocks;
  for (const block of academic) blocks = mergeBlockIntoTimetable(blocks, block);
  return blocks.map(b => {
    if (!b.sub_blocks?.length) return b;
    const subs = b.sub_blocks.map(sub => ({
      ...sub, start: sub.start < b.start ? b.start : sub.start,
      end: b.start < b.end && sub.end > b.end ? b.end : sub.end,
    })).filter(sub => sub.start < sub.end);
    return {...b, sub_blocks: subs.length ? subs : undefined};
  });
}

function groupSchoolBlocks(blocks: ScheduleBlock[]): ScheduleBlock[] {
  const grouped: ScheduleBlock[] = [];
  for (const block of blocks) {
    const previous = grouped.at(-1);
    if (block.is_academic && previous?.is_academic && previous.end === block.start &&
        previous.day_offset === block.day_offset && previous.location === block.location) {
      const parts = [...(previous.sub_blocks ?? [previous]), ...(block.sub_blocks ?? [block])];
      const exams = parts.some(part => part.title.endsWith(" 시험"));
      grouped[grouped.length - 1] = {
        ...previous, end: block.end, title: exams ? "학교 시험 일정" : "학교 수업",
        detail: exams ? "시험 및 교내 휴식" : "교시·쉬는 시간·점심",
        can_reply: parts.some(part => part.can_reply), is_routine: undefined, sub_blocks: parts,
      };
    } else grouped.push(block);
  }
  return indexAndSortTimetable(grouped);
}

function validPlanClock(value: unknown): boolean {
  return typeof value === "string" && /^(?:(?:[01]?\d|2[0-3]):[0-5]\d|24:00)$/.test(value);
}

const planActivityProperties = {
  kind: { enum: ["activity", "preparation", "travel"] },
  start: { type: "string", pattern: "^(?:[01][0-9]|2[0-3]):[0-5][0-9]$" },
  end: { type: "string", pattern: "^(?:(?:[01][0-9]|2[0-3]):[0-5][0-9]|24:00)$" },
  title: { type: "string", minLength: 1 },
  detail: { type: "string" },
  can_reply: { type: "boolean" },
  busy_reason: { type: "string" },
  rigidity: { enum: ["hard_fixed", "social", "personal_flex", "free"] },
  location: { type: "string", minLength: 1 },
  destination: { type: "string" },
};
function planObject(properties: Record<string, unknown>) {
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
}
const dailyPlanSchema = planObject({
  theme: { type: "string" },
  next_sleep_after_midnight: { type: "boolean" },
  blocks: { type: "array", maxItems: 24, items: planObject({
    ...planActivityProperties,
    is_sleep: { type: "boolean" },
    sub_blocks: { type: "array", items: planObject(planActivityProperties) },
  }) },
});

function planKind(value: unknown): SubScheduleBlock["kind"] {
  return value === "activity" || value === "preparation" || value === "travel" ? value : undefined;
}

function planObjectLocation(rec: Record<string, unknown>): string | undefined {
  const location = parsePlanPlace(rec.location);
  const destination = parsePlanPlace(rec.destination);
  if (rec.kind === "travel") {
    if (location && /→|->/.test(location)) {
      return location.replace(/\s*->\s*/g, "→");
    }
    if (location && destination && location !== destination) {
      return `${location}→${destination}`;
    }
    return location || destination || undefined;
  }
  return location;
}

function validatePlanTravel(_blocks: ScheduleBlock[]) {
  // Location wording variations (e.g. "학교" vs "OO 고등학교" / "OO 대학교", "집" vs "방")
  // and optional outing preparation are handled by prompt guidance rather than
  // brittle string-equality throws that trigger full 90s regeneration loops.
}

function parsePlanPlace(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const place = value.trim();
  if (/^[01]$/.test(place)) throw new Error("장소 칸에 0 또는 1이 들어갔습니다. 실제 장소명을 쓰거나 장소 칸을 비워 두세요.");
  return place || undefined;
}

function addMissingOutingPreparation(blocks: ScheduleBlock[]): void {
  let previous: { activity: SubScheduleBlock; parent: ScheduleBlock } | undefined;
  for (const [index, parent] of blocks.entries()) {
    const activities = parent.sub_blocks?.length ? parent.sub_blocks : [parent];
    for (const activity of activities) {
      if (activity.kind === "preparation" || /외출 준비|출근 준비|등교 준비|외출 채비|가방 챙기기/.test(activity.title)) {
        activity.kind = "preparation";
        return;
      }
      const [origin, destination] = (activity.location || "").split(/\s*(?:→|->)\s*/);
      if (origin && destination && origin !== destination) {
        if (!previous || previous.parent.is_sleep || previous.parent.is_fixed ||
            previous.parent.from_promise || previous.parent.rigidity === "hard_fixed" ||
            previous.activity.rigidity === "hard_fixed" || previous.activity.location !== origin) return;
        const departure = parseClockMinutes(activity.start);
        const prepStart = departure - 10;
        const previousEnd = parseClockMinutes(previous.activity.end);
        if (previousEnd > departure || prepStart - parseClockMinutes(previous.activity.start) < 5) return;
        const preparation: SubScheduleBlock = {
          start: formatClockMinutes(prepStart), end: activity.start, title: "외출 준비",
          detail: "소지품을 확인하고 나갈 채비를 한다.", can_reply: true,
          busy_reason: "", location: origin, kind: "preparation",
        };
        if (previousEnd > prepStart) previous.activity.end = preparation.start;
        if (previous.parent.sub_blocks?.length && (previous.parent === parent || previousEnd >= prepStart)) {
          const siblings = previous.parent.sub_blocks;
          siblings.splice(siblings.indexOf(previous.activity) + 1, 0, preparation);
          if (previous.parent !== parent) previous.parent.end = preparation.end;
        } else {
          blocks.splice(index, 0, preparation);
        }
        return;
      }
      previous = { activity, parent };
    }
  }
}

export function parseGeneratedPlan(raw: string, repairPreparation = false): {
  theme: string; blocks: ScheduleBlock[]; nextSleepAfterMidnight: boolean;
} {
  const plan = extractJsonObject(raw);
  const rawBlocks = plan?.blocks;
  if (!Array.isArray(rawBlocks) || !rawBlocks.length) throw new Error("완전한 JSON 객체와 비어 있지 않은 blocks 배열이 필요합니다.");
  const parsePipeBlock = (
    str: string,
    rawSubBlocks?: unknown,
  ): ScheduleBlock | null => {
    const parts = str.split("|").map((s) => s.trim());
    const timeMatch = /^(\d{1,2}:\d{2})\s*[-~–]\s*(\d{1,2}:\d{2})$/.exec(
      parts[0] ?? "",
    );
    if (!timeMatch || !parts[1] || !timeMatch.slice(1).every(validPlanClock)) return null;
    const start = normalizeClock(timeMatch[1], "");
    const end = normalizeClock(timeMatch[2], "");
    const isSleep = parts[6] === "1" || parts[6]?.toLowerCase() === "true";
    const canReply = !isSleep && parts[3] !== "0" && parts[3]?.toLowerCase() !== "false";
    if (parts.length !== 8) throw new Error("큰 일정은 구분자로 나눈 8칸이어야 합니다.");
    const loc = parsePlanPlace(parts[7]);
    return {
      start,
      end,
      title: parts[1],
      detail: parts[2] ?? "",
      can_reply: canReply,
      busy_reason: canReply ? "" : parts[4] || parts[1],
      rigidity: normalizeBlockRigidity(parts[5], false, canReply),
      is_sleep: isSleep,
      location: loc,
      sub_blocks: normalizeSubBlocks(rawSubBlocks, start, end, loc, true),
    };
  };

  let blocks: ScheduleBlock[] = [];
  for (const item of rawBlocks) {
    if (typeof item === "string") {
      const parsedBlock = parsePipeBlock(item);
      if (parsedBlock) blocks.push(parsedBlock);
    } else if (item && typeof item === "object") {
      const rec = item as Record<string, unknown>;
      const encoded = rec.block ?? rec.time;
      if (typeof encoded === "string" && encoded.includes("|")) {
        const parsedBlock = parsePipeBlock(encoded, rec.sub_blocks);
        if (parsedBlock) blocks.push(parsedBlock);
        continue;
      }
      const canReply = rec.is_sleep !== true && rec.can_reply !== false;
      const range = typeof rec.time === "string" ? rec.time.split(/\s*[-~–]\s*/) : [];
      const from = rec.start ?? range[0], to = rec.end ?? range[1];
      if (!validPlanClock(from) || !validPlanClock(to) || typeof rec.title !== "string" || !rec.title.trim())
        throw new Error("큰 일정의 시작(start), 종료(end), 제목(title)을 확인하세요.");
      const start = normalizeClock(from, ""), end = normalizeClock(to, "");
      const loc = planObjectLocation(rec);
      blocks.push({
        kind: planKind(rec.kind),
        start,
        end,
        title: rec.title.trim(),
        detail: String(rec.detail ?? "").trim(),
        can_reply: canReply,
        busy_reason: canReply
          ? ""
          : String(rec.busy_reason ?? rec.title ?? "바쁨").trim(),
        rigidity: normalizeBlockRigidity(rec.rigidity, false, canReply),
        is_sleep: rec.is_sleep === true,
        location: loc,
        sub_blocks: normalizeSubBlocks(rec.sub_blocks, start, end, loc, true),
      });
    }
  }
  blocks = indexAndSortTimetable(blocks);
  if (!blocks.length || blocks.length !== rawBlocks.length) throw new Error("해석할 수 없는 일정 블록이 있습니다.");
  for (let i = 1; i < blocks.length; i++) {
    const earlier = blocks[i - 1];
    const later = blocks[i];
    const earlierRange = getBlockTimelineRange(earlier)!;
    const laterRange = getBlockTimelineRange(later)!;
    if (earlierRange[1] > laterRange[0]) {
      if (earlier.is_sleep && later.is_sleep) {
        if (laterRange[1] > earlierRange[1]) earlier.end = later.end;
        blocks.splice(i, 1);
        i--;
        continue;
      }
      // Gracefully trim minor boundary overlap instead of discarding a valid 90s plan
      if (laterRange[0] > earlierRange[0] && laterRange[1] > earlierRange[1]) {
        earlier.end = later.start;
        continue;
      }
      if (laterRange[1] <= earlierRange[1]) {
        blocks.splice(i, 1);
        i--;
        continue;
      }
      throw new Error(`큰 일정 시간이 겹칩니다: ${earlier.title} ${earlier.start}~${earlier.end}, ${later.title} ${later.start}~${later.end}. 전날 수면부터 시간순으로 작성하세요.`);
    }
  }
  blocks = indexAndSortTimetable(blocks);
  validatePlanTravel(blocks);
  return {
    theme: typeof plan?.theme === "string" ? plan.theme.trim() : "",
    blocks, nextSleepAfterMidnight: plan?.next_sleep_after_midnight === true,
  };
}

function normalizeSubBlocks(
  rawList: unknown,
  parentStart: string,
  parentEnd: string,
  parentLocation?: string,
  generated = false,
): SubScheduleBlock[] | undefined {
  if (!Array.isArray(rawList) || rawList.length === 0) return undefined;
  const pStart = parseClockMinutes(parentStart);
  const pEnd = parseClockMinutes(parentEnd);
  const parsed: SubScheduleBlock[] = [];
  for (const item of rawList) {
    if (typeof item === "string") {
      const parts = item.split("|").map((s) => s.trim());
      const tm = /^(\d{1,2}:\d{2})\s*[-~–]\s*(\d{1,2}:\d{2})$/.exec(parts[0] ?? "");
      if (!tm || !parts[1]) continue;
      const hasSleepFlag = parts.length === 8 && /^(?:[01]|true|false)$/i.test(parts[6]);
      if (generated && parts.length !== 7 && !hasSleepFlag)
        throw new Error("세부 일정은 장소를 마지막에 둔 7칸이어야 합니다.");
      const location = parts[hasSleepFlag ? 7 : 6];
      const start = normalizeClock(tm[1], parentStart);
      const end = normalizeClock(tm[2], parentEnd);
      const canReply = parts[3] !== "0" && parts[3]?.toLowerCase() !== "false";
      parsed.push({
        start,
        end,
        title: parts[1],
        detail: parts[2] ?? "",
        can_reply: canReply,
        busy_reason: canReply ? "" : parts[4] || parts[1],
        rigidity: normalizeBlockRigidity(parts[5], false, canReply),
        location: (generated ? parsePlanPlace(location) : location) || parentLocation,
      });
    } else if (item && typeof item === "object") {
      const rec = item as Record<string, unknown>;
      const title = String(rec.title ?? "").trim();
      if (!title) continue;
      const start = normalizeClock(rec.start, parentStart);
      const end = normalizeClock(rec.end, parentEnd);
      const canReply = rec.can_reply !== false;
      parsed.push({
        kind: planKind(rec.kind),
        start,
        end,
        title,
        detail: String(rec.detail ?? "").trim(),
        can_reply: canReply,
        busy_reason: canReply
          ? ""
          : String(rec.busy_reason ?? title).trim(),
        rigidity: normalizeBlockRigidity(rec.rigidity, false, canReply),
        location: (generated ? planObjectLocation(rec) : typeof rec.location === "string" ? rec.location.trim() : "") || parentLocation,
      });
    }
  }
  const filtered = parsed
    .filter((b) => {
      const s = parseClockMinutes(b.start);
      const e = parseClockMinutes(b.end);
      if (s < 0 || e <= s) return false;
      if (pStart >= 0 && pEnd > pStart) {
        return s >= pStart && e <= pEnd;
      }
      return true;
    })
    .sort((a, b) => parseClockMinutes(a.start) - parseClockMinutes(b.start));
  return filtered.length > 0 ? filtered : undefined;
}

export function getAvailability(
  db: DatabaseSync,
  now = new Date(),
): AvailabilityState {
  const plan = getDailyPlan(db, formatDay(now));
  const currentBlock = getCurrentBlock(plan, now);
  const currentSubBlock = getCurrentSubBlock(currentBlock, now);
  const nextBlock = getNextBlock(plan, now);
  if (!currentBlock) {
    return { canReply: true, reason: "", currentBlock: null, currentSubBlock: null, nextBlock };
  }
  const active = currentSubBlock ?? currentBlock;
  return {
    canReply: active.can_reply,
    reason: active.can_reply ? "" : active.busy_reason || active.title,
    currentBlock,
    currentSubBlock,
    nextBlock,
  };
}

export function getSleepFatigueState(db: DatabaseSync): SleepFatigueState | null {
  try {
    const raw = String(
      db
        .prepare("SELECT value FROM settings WHERE name='sleep_fatigue_state'")
        .get()?.value ?? "",
    );
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SleepFatigueState>;
    if (!parsed || !parsed.active) return null;
    return {
      active: true,
      day: String(parsed.day ?? ""),
      sleep_hours: Number(parsed.sleep_hours ?? 0) || 0,
      sleep_start: String(parsed.sleep_start ?? ""),
      wake_time: String(parsed.wake_time ?? ""),
      target_early_bedtime: String(parsed.target_early_bedtime ?? "22:30"),
      reason: String(parsed.reason ?? "전날 수면 부족으로 인한 하루 피로"),
    };
  } catch {
    return null;
  }
}

export function saveSleepFatigueState(
  db: DatabaseSync,
  state: SleepFatigueState | null,
): void {
  if (!state || !state.active) {
    db.prepare("DELETE FROM settings WHERE name='sleep_fatigue_state'").run();
    return;
  }
  db.prepare(
    "INSERT OR REPLACE INTO settings(name, value) VALUES('sleep_fatigue_state', ?)",
  ).run(JSON.stringify(state));
}

export function computeSleepDurationMinutes(
  startHHMM: string,
  endHHMM: string,
): number {
  const s = parseClockMinutes(startHHMM);
  const e = parseClockMinutes(endHHMM);
  if (s < 0 || e < 0) return 0;
  if (e > s) return e - s;
  if (s > e) return 24 * 60 - s + e;
  return 0;
}

function addMinutesClock(hhmm: string, deltaMin: number): string {
  const base = parseClockMinutes(hhmm);
  if (base < 0) return hhmm;
  const wrapped = ((base + deltaMin) % (24 * 60) + 24 * 60) % (24 * 60);
  return formatClockMinutes(wrapped);
}

export function formatSleepFatigueBlock(
  fatigue: SleepFatigueState | null,
): string {
  if (!fatigue || !fatigue.active) return "";
  return `[★ 피로 디버프 활성 (${fatigue.day})]: ${fatigue.reason} — 하루 종일 피곤하고 나른하며 집중력이 떨어지는 상태가 유지된다. 오늘 밤 평소보다 조금 더 일찍(${fatigue.target_early_bedtime} 무렵) 수면에 들어가는 것으로 피로가 해소된다.`;
}

function awakeningKey(db: DatabaseSync, now: Date): string {
  const plan = getDailyPlan(db, formatDay(now));
  if (!plan || isSleepBlock(getCurrentBlock(plan, now))) return "";
  const minute = now.getHours() * 60 + now.getMinutes();
  const lastWake = plan.blocks.reduce((latest, block) => {
    if (!isSleepBlock(block)) return latest;
    const end = getBlockTimelineRange(block)?.[1] ?? -1;
    return end <= minute ? Math.max(latest, end) : latest;
  }, -1);
  return lastWake >= 0 && minute - lastWake < 30 ? `${plan.day}/${lastWake}` : "";
}

export function sleepGrogginessPrompt(db: DatabaseSync, now: Date): string {
  const key = awakeningKey(db, now);
  const cleared = db.prepare("SELECT value FROM settings WHERE name='grogginess_cleared'").get()?.value;
  return key && cleared !== key
    ? "잠에서 깬 직후라 몽롱하다. 반응과 상태에 자연스럽게 반영한다. 강한 감정·긴장·흥분·기대·놀람·다급함 등으로 실제로 잠이 깨면 몽롱함이 풀린다."
    : "";
}

function clearGrogginessOnArousal(db: DatabaseSync, now: Date, reason: unknown) {
  const text = typeof reason === "string" ? reason.trim().toLowerCase() : "";
  if (!text || text === "none" || text === "false" || text === "null") return;
  const key = awakeningKey(db, now);
  if (key) db.prepare("INSERT OR REPLACE INTO settings VALUES('grogginess_cleared',?)").run(key);
}

function overnightSleep(blocks: ScheduleBlock[]): ScheduleBlock | undefined {
  return blocks.findLast(block => {
    const end = parseClockMinutes(block.end);
    return block.day_offset !== -1 && parseClockMinutes(block.start) > end &&
      end >= 0 && (block.is_sleep === true ||
        (block.is_sleep !== false && /^(?:수면|취침|잠자기|숙면)$/u.test(block.title)));
  });
}

function withPreviousSleep(blocks: ScheduleBlock[], previous?: ScheduleBlock): ScheduleBlock[] {
  if (!previous || !blocks.length) return blocks;
  const first = blocks[0];
  // Keep any splits from brief waking or commitments in today's edited plan.
  if (first.day_offset === -1) {
    if (!isSleepBlock(first) || first.start === previous.start) return blocks;
    return indexAndSortTimetable([{ ...first, start: previous.start }, ...blocks.slice(1)]);
  }
  const midnightSleep = parseClockMinutes(first.start) === 0 && isSleepBlock(first);
  const rest = midnightSleep ? blocks.slice(1) : blocks;
  const end = midnightSleep ? first.end : parseClockMinutes(previous.end) === 0
    ? rest[0]?.start || previous.end : previous.end;
  const nextStart = rest[0]?.start;
  const carry = { ...previous, day_offset: -1 as const, end:
    nextStart && parseClockMinutes(nextStart) < parseClockMinutes(end) ? nextStart : end };
  return indexAndSortTimetable([carry, ...rest]);
}

/** Reserve a confirmed overnight sleep before validating the generated daytime plan. */
export function reservePreviousSleep(blocks: ScheduleBlock[], previous?: ScheduleBlock, wakeLimit?: number): ScheduleBlock[] {
  if (!previous) return blocks;
  if (parseClockMinutes(previous.end) === 0) return withPreviousSleep(blocks, { ...previous, is_sleep: true });
  const wake = Math.min(parseClockMinutes(previous.end), wakeLimit ?? Infinity);
  const carry: ScheduleBlock = { ...previous, end: formatClockMinutes(wake), day_offset: -1, is_sleep: true, sleep_start_unrecorded: false };
  const remaining = blocks.filter(block => {
    const [start, end] = getBlockTimelineRange(block)!;
    if (start >= wake || end <= 0) return true;
    if (block.is_sleep) return false;
    throw new Error(`'${block.title}'이 전날부터 이어진 ${carry.start}~${carry.end} 수면과 겹칩니다. 기상 이후로 옮기세요.`);
  });
  return indexAndSortTimetable([carry, ...remaining]);
}

export function shouldDeferNightSleep(bedtime: number, appointmentStart: number): boolean {
  return appointmentStart >= bedtime && appointmentStart - bedtime < 120;
}

export function getDailyPlan(db: DatabaseSync, day: string): DailyPlan | null {
  const plan = readStoredPlan(db, day);
  if (!plan?.blocks.length) return plan;
  const yesterday = new Date(day + "T12:00:00");
  yesterday.setDate(yesterday.getDate() - 1);
  const previous = readStoredPlan(db, formatDay(yesterday));
  const recordedSleep = overnightSleep(previous?.blocks ?? []);
  plan.blocks = withPreviousSleep(plan.blocks, recordedSleep);
  const first = plan.blocks[0];
  if (first?.is_sleep && (first.day_offset === -1 || first.start === "00:00")) {
    first.sleep_start_unrecorded = !recordedSleep;
    if (!recordedSleep) first.detail = "전날 취침 시작 기록 없음 · 기상 예정 시각 기준";
  }
  if (readEducation(db)?.role === "school") plan.blocks = groupSchoolBlocks(plan.blocks);
  return plan;
}

export function pruneOlderDailyPlans(db: DatabaseSync, today: Date): void {
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  db.prepare("DELETE FROM daily_plan WHERE day < ?").run(formatDay(yesterday));
}

function readStoredPlan(db: DatabaseSync, day: string): DailyPlan | null {
  const row = db
    .prepare(
      "SELECT day, created_at, theme, plan_json FROM daily_plan WHERE day = ?",
    )
    .get(day) as
    | { day: string; created_at: string; theme: string; plan_json: string }
    | undefined;
  if (!row) return null;
  let blocks: ScheduleBlock[] = [];
  let slots: PlanSlot[] = [];
  try {
    const parsed = JSON.parse(row.plan_json);
    if (Array.isArray(parsed)) {
      // Distinguish new ScheduleBlock[] from legacy PlanSlot[]
      if (parsed.length > 0 && "start" in parsed[0] && "title" in parsed[0]) {
        blocks = indexAndSortTimetable(
          parsed
            .filter(
              (item) =>
                item &&
                typeof item.start === "string" &&
                typeof item.end === "string" &&
                typeof item.title === "string",
            )
            .map((item) => ({
              order:
                typeof item.order === "number" ? item.order : undefined,
              day_offset:
                item.day_offset === -1
                  ? (-1 as const)
                  : item.day_offset === 0
                    ? (0 as const)
                    : undefined,
              start: normalizeClock(item.start, "09:00"),
              end: normalizeClock(item.end, "10:00"),
              title: String(item.title).replace(/\s*\(고정 루틴 포함\)\s*$/u, "").trim(),
              detail: String(item.detail ?? "").trim(),
              can_reply: item.can_reply !== false,
              busy_reason: String(item.busy_reason ?? "").trim(),
              promise_id: Number(item.promise_id) || undefined,
              from_promise: item.from_promise === true ? true : undefined,
              mid_sleep_wake: item.mid_sleep_wake === true ? true : undefined,
              is_fixed: item.is_fixed === true && (item.is_academic === true || item.is_routine !== true) ? true : undefined,
              is_routine: item.is_academic !== true && (item.is_routine === true || /\(고정 루틴 포함\)\s*$/u.test(String(item.title))) || undefined,
              routine_importance: item.routine_importance ? routineImportance(item.routine_importance) : undefined,
              is_academic: item.is_academic === true ? true : undefined,
              rigidity:
                item.is_routine === true && item.is_academic !== true
                  ? item.routine_importance === "high" ? "social" : "personal_flex"
                  : typeof item.rigidity === "string"
                  ? normalizeBlockRigidity(
                      item.rigidity,
                      item.is_fixed === true && (item.is_academic === true || item.is_routine !== true),
                      item.can_reply !== false,
                    )
                  : undefined,
              is_sleep: typeof item.is_sleep === "boolean" ? item.is_sleep : undefined,
              sleep_start_unrecorded: item.sleep_start_unrecorded === true ? true : undefined,
              location:
                typeof item.location === "string" && item.location.trim()
                  ? item.location.trim()
                  : undefined,
              sub_blocks: normalizeSubBlocks(
                item.sub_blocks,
                normalizeClock(item.start, "09:00"),
                normalizeClock(item.end, "10:00"),
                typeof item.location === "string" ? item.location.trim() : undefined,
              ),
            })),
        );
      } else {
        slots = parsed
          .filter(
            (item): item is PlanSlot =>
              item &&
              typeof item.period === "string" &&
              item.period in PERIOD_LABELS &&
              typeof item.summary === "string",
          )
          .map((item) => ({
            period: item.period,
            summary: item.summary.trim(),
          }));
      }
    }
  } catch {
    blocks = [];
    slots = [];
  }
  return {
    day: row.day,
    created_at: row.created_at,
    theme: row.theme,
    blocks,
    slots: slots.length > 0 ? slots : undefined,
  };
}

export function getRecentLifeLogs(
  db: DatabaseSync,
  limit = 20,
): LifeLogEntry[] {
  const rows = db
    .prepare(
      `SELECT id, day, period, occurred_at, activity, detail, scene, scene_stage, next_delay_minutes, people_json, mood, intensity, keywords, archived
       FROM life_log
       ORDER BY id DESC
       LIMIT ?`,
    )
    .all(limit) as Array<{
    id: number;
    day: string;
    period: string;
    occurred_at: string;
    activity: string;
    detail: string;
    scene: string;
    scene_stage: string;
    next_delay_minutes: number;
    people_json: string;
    mood: string;
    intensity: number;
    keywords: string;
    archived: number;
  }>;
  return rows.map((r) => {
    let keywords: string[] = [];
    try {
      const parsed = JSON.parse(r.keywords);
      if (Array.isArray(parsed)) keywords = normalizeKeywords(parsed);
    } catch {
      keywords = [];
    }
    let people: ScenePerson[] = [];
    try {
      const parsed = JSON.parse(r.people_json || "[]");
      if (Array.isArray(parsed)) {
        people = parsed
          .filter((item) => item && typeof item.name === "string")
          .map((item) => ({
            name: String(item.name),
            role: String(item.role ?? "주변 사람"),
            relation: normalizeRelation(item.relation),
          }));
      }
    } catch {
      people = [];
    }
    return {
      id: Number(r.id),
      day: String(r.day),
      period: (r.period in PERIOD_LABELS ? r.period : "afternoon") as PeriodId,
      occurred_at: String(r.occurred_at),
      activity: String(r.activity),
      detail: String(r.detail),
      scene: String(r.scene || ""),
      scene_stage: String(r.scene_stage || ""),
      next_delay_minutes: clampDelayMinutes(r.next_delay_minutes, 720, 1),
      people,
      mood: String(r.mood),
      intensity: clampIntensity(r.intensity),
      keywords,
      archived: Number(r.archived),
    };
  });
}

export function getTodayLifeLogs(db: DatabaseSync, day: string): LifeLogEntry[] {
  return getRecentLifeLogs(db, 30)
    .filter((entry) => entry.day === day)
    .reverse();
}

function formatProfileBlock(profile: HaruProfile): string {
  return [
    `- 신분/배경: ${profile.identity}`,
    `- 성격/말투: ${profile.personality}`,
    `- 대인 태도: ${profile.attitude}`,
  ].join("\n");
}

function formatPeopleBlock(people: PersonRecord[], charName = "캐릭터"): string {
  if (people.length === 0) {
    return `주변 인물 목록: 아직 기록된 인물 없음 (${charName}의 신분과 상황에 맞는 주변 인물을 자연스럽게 등장시켜도 됨)`;
  }
  return (
    "주변 인물 목록 (등장 시 각 인물의 성별·성격·말투와 관계에 맞는 자연스러운 호칭·별명을 일관되게 반영할 것):\n" +
    people
      .slice(0, 12)
      .map((p) => {
        const callTag =
          p.call_name && p.call_name !== p.name
            ? ` [평소 호칭: ${p.call_name}]`
            : "";
        const metaParts = [
          p.role,
          p.gender || "",
          p.relation === "family"
            ? "가족"
            : `${RELATION_LABELS[p.relation]} · 만남 ${p.meet_count}회`,
          p.personality ? `성격: ${p.personality}` : "",
          p.speech_style ? `말투: ${p.speech_style}` : "",
        ].filter(Boolean);
        return `- ${p.name}${callTag} (${metaParts.join(" / ")})${p.note ? `: ${p.note}` : ""}`;
      })
      .join("\n")
  );
}

export class LifeSimulator {
  constructor(
    private readonly db: DatabaseSync,
    private readonly generate: GenerateFn,
    private readonly agentGuidePath?: string,
    private readonly personaPath?: string,
    private readonly userProfilePath?: string,
  ) {
    initLifeTables(db);
  }

  private readAgentGuide(): string {
    return readMarkdownFile(this.agentGuidePath).content;
  }

  private readAgentGuideSection(section: "plan" | "scene"): string {
    const full = this.readAgentGuide();
    if (!full) return "";
    const tag = section === "plan" ? "[PLAN]" : "[SCENE]";
    const idx = full.indexOf(tag);
    if (idx < 0) return full;
    const start = full.lastIndexOf("\n", idx);
    const slice = full.slice(start < 0 ? 0 : start + 1);
    const nextHeader = slice.slice(tag.length).search(/\n##\s+\[/);
    return (nextHeader >= 0 ? slice.slice(0, tag.length + nextHeader) : slice).trim();
  }

  async academicCalendar(now: Date, onRetry?: () => void) {
    const persona = getEffectivePersona(this.db, this.personaPath);
    const day = formatDay(now);
    return ensureEducation(this.db, this.generate, this.readPersonaBlock(), persona.hash, day, getActiveFixedRoutines(this.db, day), onRetry);
  }

  academicSummary(now = new Date()) {
    const education = readEducation(this.db);
    return education ? educationSummary(education, formatDay(now)) : "";
  }

  private getCharacterName(): string {
    const meta = getPersonaMeta(this.db);
    if (meta?.character_name) return meta.character_name;
    return readPersonaFile(this.personaPath).content ? "캐릭터" : "하루";
  }

  private getCharacterLocation(): string {
    const meta = getPersonaMeta(this.db);
    return meta?.character_location || "";
  }

  private readPersonaBlock(ordinaryPublicScene = false): string {
    const { content } = getEffectivePersona(this.db, this.personaPath);
    if (!content) return "";
    // Daily life simulation only needs character identity/personality/background,
    // not chat-only roleplay examples or strict chat formatting rules (handled by agent_talk.md).
    let stripped = content
      .replace(/^#\s*Example Dialogues[\s\S]*?(?=^#\s|(?![\s\S]))/gim, "")
      .replace(/^#\s*Strict Rules[\s\S]*?(?=^#\s|(?![\s\S]))/gim, "")
      .trim();
    if (ordinaryPublicScene) {
      // During ordinary public/school/study/family/friend scenes, omit private/secret background & user-only relationship lines
      // so the daily simulator stays 100% focused on realistic everyday life without forcing off-topic private traits into normal conversations.
      stripped = stripped
        .replace(/^\\?#\s*Role\s*\\?&\s*Identity[\s\S]*?(?=^\\?-\s*기본\s*정보|^\\?#\s*Personality)/gim, "")
        .replace(/^\\?-\s*배경\s*:[^\n]*(?:\n(?!\\?-|\\?#)[^\n]*)*/gim, "")
        .replace(/^\\?-\s*사용자와의\s*관계\s*:[^\n]*(?:\n(?!\\?-|\\?#)[^\n]*)*/gim, "")
        .replace(/^\\?-\s*행동\s*성향\s*:[^\n]*(?:\n(?!\\?-|\\?#)[^\n]*)*/gim, "")
        .replace(/^\\?-\s*호불호\s*:[^\n]*(?:\n(?!\\?-|\\?#)[^\n]*)*/gim, "")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
    }
    return stripped
      ? `=== 캐릭터 기본 설정 (${ordinaryPublicScene ? "일반 일상 모드 — 현재 눈앞의 일상·공부·주변 인물에만 집중" : "일상 생성 참고용"}) ===\n${stripped}\n=== 기본 설정 끝 ===`
      : "";
  }

  nextSceneTime(): number | null {
    const latest = getRecentLifeLogs(this.db, 1)[0];
    if (!latest) return null;
    const start = parseMinuteMs(latest.occurred_at);
    const { remaining } = sceneWindow(getDailyPlan(this.db, latest.day), new Date(start));
    return start + Math.min(latest.next_delay_minutes, remaining || Infinity) * 60_000;
  }

  getDueAction(now = new Date()): "plan" | "event" | null {
    const day = formatDay(now);
    const plan = getDailyPlan(this.db, day);
    if (!plan || plan.blocks.length === 0) return "plan";

    const due = this.nextSceneTime();
    return due === null || +now >= due ? "event" : null;
  }

  async step(
    profile: HaruProfile,
    chatContext: ActiveChatContext,
    now = new Date(),
  ): Promise<LifeStepResult | null> {
    const action = this.getDueAction(now);
    if (!action) return null;
    if (action === "plan") {
      await this.createDailyPlan(profile, chatContext.messages, now);
      return { kind: "plan" };
    }
    const raw = await this.generatePeriodEvent(this.periodEventPrompt(profile, chatContext, now));
    return this.publishPeriodEvent(raw, chatContext, now);
  }

  async createDailyPlan(
    profile: HaruProfile,
    recentChatSummary: string[],
    now: Date,
    onRetry?: () => void,
  ): Promise<DailyPlan> {
    const day = formatDay(now);
    const weekday = WEEKDAYS[now.getDay()];
    const education = await this.academicCalendar(now, onRetry);
    const freeSleep = education.role === "other" && /무직|백수|미취업|구직|unemployed|job seeker/i.test(education.status);
    const isTodayWeekend = now.getDay() === 0 || now.getDay() === 6;
    const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const yesterdayDay = formatDay(yesterday);
    const prevPlan = getDailyPlan(this.db, yesterdayDay);
    const prevBlocks = prevPlan?.blocks ?? [];
    const prevWakeBlock = prevBlocks.find((b) => parseClockMinutes(b.start) >= 4 * 60 && parseClockMinutes(b.start) <= 12 * 60 && b.can_reply);
    const academic = academicDay(education, day);
    const todayFixed = getFixedRoutinesForDate(this.db, now);
    const dayPromises = getPromisesForDay(this.db, day);
    const yesterdayPromises = getPromisesForDay(this.db, yesterdayDay);
    const priorOvernightPromises = yesterdayPromises
      .filter(p => p.occupies_schedule && p.start_time && p.end_time && p.end_time < p.start_time);
    const dawnCommitments = [
      ...academic.blocks,
      ...todayFixed.map(r => ({ start: r.start_time, end: r.end_time })),
      ...dayPromises.filter(p => p.occupies_schedule && p.start_time && p.end_time)
        .map(p => ({ start: p.start_time, end: p.end_time })),
    ].filter(item => parseClockMinutes(item.start) >= 0 && parseClockMinutes(item.start) < 420)
      .map(item => [parseClockMinutes(item.start), parseClockMinutes(item.end)] as const);
    dawnCommitments.push(...priorOvernightPromises.map(p =>
      [parseClockMinutes(p.start_time) - 1440, parseClockMinutes(p.end_time)] as const));
    dawnCommitments.sort((a, b) => a[0] - b[0]);
    const firstDawn = dawnCommitments[0];
    const dawnCommitmentEnd = Math.max(0, ...dawnCommitments.map(([, end]) => end));
    const recordedSleep = overnightSleep(prevBlocks);
    const recordedBedtime = recordedSleep ? parseClockMinutes(recordedSleep.start) - 1440 : 0;
    const deferPreviousSleep = Boolean(recordedSleep && firstDawn && dawnCommitments.some(([start,end]) =>
      shouldDeferNightSleep(recordedBedtime, start) || (start < recordedBedtime && recordedBedtime < end)));
    const prevSleepBlock = deferPreviousSleep ? undefined : recordedSleep;

    // Evaluate sleep duration & fatigue debuff state for today
    let activeFatigue = getSleepFatigueState(this.db);
    if (prevSleepBlock) {
      const sleepMin = computeSleepDurationMinutes(
        prevSleepBlock.start,
        prevSleepBlock.end,
      );
      if (sleepMin > 0 && sleepMin < 360) {
        if (isTodayWeekend && !freeSleep) {
          // Weekend / free morning: guarantee at least 6 hours (360 min) of sleep from sleep start
          // Getting >= 6h recovery sleep clears prior fatigue debuff
          if (activeFatigue?.active) {
            saveSleepFatigueState(this.db, null);
            activeFatigue = null;
          }
        } else if (!freeSleep) {
          // Weekday late bedtime -> short sleep until normal wake-up time + all-day fatigue debuff
          const sleepHours = Math.round((sleepMin / 60) * 10) / 10;
          const nextFatigue: SleepFatigueState = {
            active: true,
            day,
            sleep_hours: sleepHours,
            sleep_start: prevSleepBlock.start,
            wake_time: prevSleepBlock.end,
            target_early_bedtime: "22:30",
            reason: `전날 늦은 취침(${prevSleepBlock.start}~${prevSleepBlock.end}, 약 ${sleepHours}시간 수면)으로 인한 수면 부족 피로`,
          };
          saveSleepFatigueState(this.db, nextFatigue);
          activeFatigue = nextFatigue;
        }
      } else if (sleepMin >= 360 && activeFatigue?.active && activeFatigue.day !== day) {
        // Sufficient sleep (>= 6h) clears yesterday's fatigue debuff
        saveSleepFatigueState(this.db, null);
        activeFatigue = null;
      }
    }

    const prevWakeTime =
      prevSleepBlock &&
      parseClockMinutes(prevSleepBlock.end) > 0 &&
      parseClockMinutes(prevSleepBlock.end) <= 12 * 60
        ? prevSleepBlock.end
        : prevWakeBlock?.start || "";
    const prevRhythmText = prevWakeTime
      ? `전날(${formatDay(yesterday)}) 수면·기상 기록: 기상 예정 ${prevWakeTime}${prevSleepBlock ? ` (전날 취침 ${prevSleepBlock.start}~${prevSleepBlock.end})` : ""}`
      : "";
    const fatigueText = formatSleepFatigueBlock(activeFatigue);
    const recentLogs = getRecentLifeLogs(this.db, 4).reverse();
    const knownPeople = getPeople(this.db, 30);
    const planGuide = this.readAgentGuideSection("plan");
    const personaBlock = this.readPersonaBlock(false);
    const charName = this.getCharacterName();
    const charLocation = this.getCharacterLocation();
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    const tomorrowWeekday = WEEKDAYS[tomorrow.getDay()];
    const yesterdayRoutines = getFixedRoutinesForDate(this.db, yesterday);
    const tomorrowDay = formatDay(tomorrow);
    const tomorrowAcademic = academicDay(education, tomorrowDay).blocks;
    const scheduled = [
      ...academic.blocks,
      ...dayPromises.filter(p => p.occupies_schedule && p.start_time && p.end_time)
        .map(p => ({ start: p.start_time, end: p.end_time, title: p.title })),
    ];
    const nextMorning = [
      ...tomorrowAcademic,
      ...getFixedRoutinesForDate(this.db, tomorrow).map(r => ({ start: r.start_time, end: r.end_time, title: r.name })),
      ...getPromisesForDay(this.db, tomorrowDay).filter(p => p.occupies_schedule && p.start_time && p.end_time)
        .map(p => ({ start: p.start_time, end: p.end_time, title: p.title })),
    ];
    const tomorrowDawn = nextMorning.filter(item =>
      parseClockMinutes(item.start) >= 0 && parseClockMinutes(item.start) < 420);
    const range = (item: { start: string; end: string }, offset = 0): [number, number] => {
      const start = parseClockMinutes(item.start);
      const end = parseClockMinutes(item.end);
      return [start + offset, end + offset + (end < start ? 1440 : 0)];
    };
    const previousOvernightPromises = yesterdayPromises.filter(p => p.occupies_schedule && p.start_time && p.end_time)
      .map(p => range({ start: p.start_time, end: p.end_time }, -1440)).filter(([,end]) => end > 0);
    const protectedTimes = [
      ...scheduled.map(item => range(item)),
      ...nextMorning.map(item => range(item, 1440)),
      ...previousOvernightPromises,
    ];
    const wakeLimit = Math.min(Infinity, ...protectedTimes.filter(([,end]) => end > 0).map(([start]) => Math.max(0, start)),
      ...todayFixed.map(r => parseClockMinutes(r.start_time)));

    const systemContent = [
      `JSON만 정확하게 출력하는 '${charName}' 일일 타임테이블 생성기다. 모든 값은 간결한 한국어로 작성한다.`,
      personaBlock || `${charName} 프로필:\n${formatProfileBlock(profile)}`,
      planGuide ? `=== 타임테이블 지침 ===\n${planGuide}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const prompt = [
      `오늘: ${day} (${weekday}요일, 내일 ${tomorrowWeekday}요일)${charLocation ? ` · 위치: ${charLocation}` : ""}`,
      `현재 학적·진로(초기 설정보다 우선): ${educationSummary(education, day)}`,
      `오늘 확정된 정규수업·시험·교내 휴식: ${JSON.stringify(academic.blocks.map(b=>[b.start,b.end,b.title]))}. 이 시간에 맞춰 다른 생활 일정을 계획한다. 이 목록에 없는 정규수업이나 시험은 추가하지 않는다. 방학·공강·시험 주에는 평소 수업을 복원하지 않는다.`,
      prevRhythmText,
      prevSleepBlock
        ? `확정된 첫 수면: 전날 ${prevSleepBlock.start}부터 오늘 ${formatClockMinutes(Math.min(parseClockMinutes(prevSleepBlock.end), wakeLimit))}까지. 서버가 이월한다. 이 구간의 중복 수면이나 다른 활동을 생성하지 말고 기상 이후부터 작성한다. 전날 수면 기록이 자정까지만 있다면 자정 이후 수면 지속과 기상을 계획한다.`
        : `전날 취침은 미기록이다. 자정에 잠들었다고 가정하지 않는다. 전날 마지막 일정·루틴·약속과 오늘의 일정 제약을 보고, 새벽에 잠든다면 잠들기 전 활동과 실제 예정 취침 시각을 각각 작성한다. 자정에 이미 자는 상태로 계획할 때만 날짜 경계 00:00을 사용한다. 전날 마지막 일정: ${prevBlocks.at(-1)?.title ?? "미기록"}. 전날 루틴: ${yesterdayRoutines.map(r => `${r.start_time}~${r.end_time} ${r.name}`).join(", ")}. 전날 약속: ${yesterdayPromises.map(p => `${p.start_time}~${p.end_time} ${p.title}`).join(", ")}.`,
      "저녁 활동과 밤 수면을 같은 블록에 묶지 않는다. 오늘 자정을 넘겨 자는 수면은 마지막에 취침 시각부터 다음 날 기상까지 별도 블록으로 입력하고 is_sleep=true로 둔다. 실제로 다음 날 새벽에 잠들 예정일 때만 next_sleep_after_midnight=true로 두고 오늘 마지막 깨어 있는 활동을 00:00에 끝낸다.",
      "심야 고정 일정·루틴·약속을 먼저 반영한다. 예정 취침부터 심야 일정 시작까지 2시간 이상 남으면 먼저 자고 일정 전에 일어난다. 2시간 미만이거나 취침 시각이 일정 중이라면 일정이 끝난 뒤 취침한다. 이 기준을 오늘 밤부터 내일 새벽까지도 적용한다.",
      deferPreviousSleep ? `전날 취침과 새벽 일정 간격이 짧다. 오늘 새벽 일정이 끝나는 ${formatClockMinutes(dawnCommitmentEnd)} 이후에 취침한다.` : "",
      nextMorning.length ? `내일 확정 일정·루틴·약속의 시간: ${nextMorning.map(item => `${item.start}~${item.end} ${item.title}`).join(", ")}.` : "",
      freeSleep ? "무직 페르소나의 취침과 기상 시각은 자율이다. 새벽·낮 등 본인이 고른 시간에 하루 수면 6~8시간을 확보한다. 학교·근무에 맞춘 기상 시각이나 평일·주말 고정 시각을 적용하지 않는다. 실제 약속과 루틴은 함께 고려한다." : "",
      fatigueText,
      formatPersonaBodyBlock(getPersonaBody(this.db)),
      formatWorldMapBlock(getWorldMap(this.db)),
      formatPeopleBlock(knownPeople, charName),
      todayFixed.length
        ? `[루틴 — 표시 시각은 평소 기준이다. 일정에 포함하고 이름을 그대로 쓴다. 중요도를 보고 충돌 시 실행 가능한 시각으로 옮긴다]:\n${todayFixed
            .map(
              (r) =>
                `- ${r.start_time}-${r.end_time} ${r.name}(${r.category}, 중요도 ${r.importance}): ${r.detail} [답장:${r.can_reply ? "1" : "0"}]`,
            )
            .join("\n")}`
        : "",
      dayPromises.filter((p) => p.occupies_schedule).length
        ? `[타임테이블 포함 약속]:\n${dayPromises
            .filter((p) => p.occupies_schedule)
            .map(
              (p) =>
                `- ${p.start_time ? `${p.start_time}~${p.end_time || "미정"}` : "유동"} ${p.title}: ${p.detail}`,
            )
            .join("\n")}`
        : "",
      dayPromises.filter((p) => !p.occupies_schedule).length
        ? `[단순 연락 예약 — 별도 블록 금지, 본래 일과 유지]:\n${dayPromises
            .filter((p) => !p.occupies_schedule)
            .map((p) => `- ${p.start_time || "적절 시각"} ${p.title}`)
            .join("\n")}`
        : "",
      recentLogs.length
        ? `최근 일상:\n${recentLogs
            .map((e) => `- [${e.occurred_at}] ${e.activity}: ${e.detail}`)
            .join("\n")}`
        : "",
      recentChatSummary.length
        ? `최근 대화:\n${recentChatSummary.join("\n")}`
        : "",
      "출력은 스키마의 theme과 blocks를 사용한다. 각 일정은 start와 end에 HH:MM, title에 활동명, location에 현재 활동 장소를 쓴다. 큰 일정의 sub_blocks는 단일 활동이면 빈 배열로 두고, 복합 활동이면 부모 시간 안에서 서로 겹치지 않게 이어지는 구간 목록으로 쓴다.",
      "시간·장소 일관성: 모든 인접 블록은 반드시 시간순이며 이전 블록의 end와 다음 블록의 start가 겹치지 않게(이전 end <= 다음 start) 작성한다. 같은 장소는 줄임말이나 다른 표현으로 바꾸지 말고 생활 지도·루틴에 있는 구체적이고 디테일한 장소명을 기본값으로 일관되게 사용한다.",
      "계획 순서: 먼저 학교·근무·약속 등 시각과 장소가 확정된 활동을 배치한다. 장소가 달라지는 인접 활동마다 시작 시각에서 이동에 걸리는 시간을 역산해 별도의 travel 구간을 넣는다. 외출 준비가 필요한 경우 첫 travel 앞에 preparation 구간을 둔다.",
      "kind=travel의 location은 출발지, destination은 도착지다. 이동 다음 구간의 location은 그 도착지(동일한 디테일 장소명)다. activity와 preparation의 destination은 빈 문자열이다.",
    ]
      .filter(Boolean)
      .join("\n");

    const planStarted = Date.now();
    const timeoutMs = 10 * 60_000;
    const signal = AbortSignal.timeout(timeoutMs);
    let feedback = "";
    let lastError: unknown;
    let parsed;
    const maxPlanAttempts = 3;
    for (let attempt = 1; attempt <= maxPlanAttempts && !signal.aborted; attempt++) {
      let raw = "";
      try {
        raw = await this.generate(
          [
            { role: "system", content: systemContent },
            { role: "user", content: [prompt, feedback].filter(Boolean).join("\n") },
          ],
          { json: true, jsonSchema: dailyPlanSchema, maxTokens: 8192, thinking: true, timeoutMs, signal, dailyPlanDay: day },
        );
        const candidate = parseGeneratedPlan(raw, true);
        candidate.blocks = reservePreviousSleep(candidate.blocks, prevSleepBlock, wakeLimit);
        // Auto-infer sleep flag if a midnight-crossing final block is clearly sleep
        const lastBlock = candidate.blocks.at(-1);
        if (lastBlock && !lastBlock.is_sleep && parseClockMinutes(lastBlock.start) > parseClockMinutes(lastBlock.end) && /취침|수면|잠|숙면/.test(lastBlock.title)) {
          lastBlock.is_sleep = true;
          lastBlock.can_reply = false;
        }
        // Auto-infer nextSleepAfterMidnight if the day ends cleanly at 00:00/24:00 without an overnight sleep block
        if (lastBlock && !lastBlock.is_sleep && ["00:00", "24:00", "23:55", "23:59"].includes(lastBlock.end)) {
          candidate.nextSleepAfterMidnight = true;
        }
        if (prevSleepBlock && candidate.blocks[0]) {
          const carried = candidate.blocks[0];
          if (carried.is_sleep && carried.start !== prevSleepBlock.start) {
            carried.start = prevSleepBlock.start;
            carried.day_offset = parseClockMinutes(prevSleepBlock.start) > parseClockMinutes(carried.end) ? -1 : 0;
          }
        }
        const sleepBlocks = candidate.blocks.filter(block => block.is_sleep);
        if (!sleepBlocks.length && !candidate.nextSleepAfterMidnight) {
          throw new Error("오늘 또는 전날부터 이어지는 수면 계획이 필요합니다.");
        }
        candidate.blocks = await this.repairTravelGapsLocally(
          candidate.blocks,
          formatWorldMapBlock(getWorldMap(this.db)),
          signal,
        );
        parsed = candidate;
        break;
      } catch (error) {
        lastError = error;
        if (signal.aborted) break;
        const reason = error instanceof Error ? error.message : String(error);
        console.warn(`[Daily plan ${day}] ${reason}`);
        onRetry?.();
        feedback = raw
          ? `직전 계획을 수정하세요. ${reason} 고정 일정을 기준으로 필요한 구간과 인접 시각을 조정하고 전체 JSON을 다시 출력하세요.\n직전 계획:\n${raw}`
          : "";
        if (!raw) await delay(2000, undefined, { signal }).catch(() => {});
      }
    }
    if (!parsed) {
      const seconds = Math.round((Date.now() - planStarted) / 1000);
      throw new DailyPlanGenerationError(`일정 계획 생성 실패 (${seconds}초 경과)`, { cause: lastError });
    }
    const theme = parsed.theme || "평온한 일상";
    let blocks = parsed.blocks;

    if (!prevBlocks.length && !prevSleepBlock && blocks[0]?.is_sleep && blocks[0].start === "00:00") {
      blocks[0].sleep_start_unrecorded = true;
      blocks[0].detail = "전날 취침 시작 기록 없음 · 기상 예정 시각 기준";
    }
    for (const routine of todayFixed) {
      const matched = blocks.find(block => !block.is_sleep &&
        block.title.replace(/\s*\(고정 루틴 포함\)\s*$/u, "").trim() === routine.name);
      if (matched) {
        matched.is_routine = true;
        matched.routine_importance = routine.importance;
        matched.is_fixed = undefined;
        matched.rigidity = routine.importance === "high" ? "social" : "personal_flex";
        continue;
      }
      const addition: ScheduleBlock = {
        start: routine.start_time, end: routine.end_time, title: routine.name,
        detail: routine.detail || routine.name, can_reply: routine.can_reply, busy_reason: routine.busy_reason,
        is_routine: true, routine_importance: routine.importance,
        rigidity: routine.importance === "high" ? "social" : "personal_flex",
      };
      blocks = mergeFlexibleAdjustment(blocks, addition);
    }

    blocks = applyAcademicBlocks(blocks, academic.blocks);
    if (education.role === "school") blocks = groupSchoolBlocks(blocks);
    blocks = blocks.map(block => {
      const title = block.title.replace(/\s*\(고정 루틴 포함\)\s*$/u, "").trim();
      return title !== block.title ? { ...block, title, is_routine: true } : block;
    });

    const plan: DailyPlan = {
      day,
      created_at: formatMinute(now),
      theme,
      blocks,
    };

    this.db.exec("SAVEPOINT daily_plan_update");
    try {
      if (deferPreviousSleep) {
        const previous = readStoredPlan(this.db, yesterdayDay);
        const nighttime = overnightSleep(previous?.blocks ?? []);
        if (previous && nighttime) {
          const revised = previous.blocks.map(block => block === nighttime ? {
            ...block, end: "00:00", title: "심야 일정 전 준비", detail: "새벽 일정이 끝난 뒤 취침할 예정",
            is_sleep: false, sub_blocks: undefined, can_reply: true, busy_reason: "",
          } : block);
          this.db.prepare("UPDATE daily_plan SET plan_json=? WHERE day=?")
            .run(JSON.stringify(indexAndSortTimetable(revised)), yesterdayDay);
        }
      }
      this.db.prepare("INSERT OR REPLACE INTO daily_plan(day, created_at, theme, plan_json) VALUES(?, ?, ?, ?)")
        .run(plan.day, plan.created_at, plan.theme, JSON.stringify(plan.blocks));
      for (const promise of dayPromises) applyPromiseToPlan(this.db, promise);
      this.db.prepare("INSERT OR REPLACE INTO settings(name,value) VALUES('academic_plan_applied',?)")
        .run(academicPlanKey(education, day));
      pruneOlderDailyPlans(this.db, now);
      this.db.exec("RELEASE daily_plan_update");
    } catch (error) {
      this.db.exec("ROLLBACK TO daily_plan_update; RELEASE daily_plan_update");
      throw error;
    }

    return getDailyPlan(this.db, day) ?? plan;
  }

  /**
   * Targeted local AI repair for missing travel blocks or inconsistent place names.
   * Instead of discarding an entire 90s daily plan and regenerating from scratch,
   * inspects only the 2 adjacent blocks around each location jump and asks the LLM
   * to either unify their detailed location name or insert/adjust a travel block between them.
   */
  private async repairTravelGapsLocally(
    blocks: ScheduleBlock[],
    worldMapBlock: string,
    signal?: AbortSignal,
  ): Promise<ScheduleBlock[]> {
    const endLocOf = (b: ScheduleBlock): string => {
      const loc = (b.location || "").trim();
      if (!loc) return "";
      const parts = loc.split(/\s*(?:→|->)\s*/);
      return (parts.length >= 2 ? parts[parts.length - 1] : loc).trim();
    };
    const isTravel = (b: ScheduleBlock): boolean =>
      b.kind === "travel" || Boolean(b.location && /→|->/.test(b.location));

    let current = [...blocks];
    let repairs = 0;

    for (let i = 1; i < current.length && repairs < 3; i++) {
      if (signal?.aborted) break;
      const prev = current[i - 1];
      const next = current[i];
      if (isTravel(next)) continue;

      const prevLoc = endLocOf(prev);
      const nextLoc = (next.location || "").trim();
      if (!prevLoc || !nextLoc || prevLoc === nextLoc) continue;
      if (prevLoc.includes(nextLoc) || nextLoc.includes(prevLoc)) continue;

      repairs++;
      const windowStart = prev.start;
      const windowEnd = next.end;
      const prompt = [
        worldMapBlock || "",
        `아래 인접한 두 일정 블록 사이에서 장소가 '${prevLoc}' → '${nextLoc}'로 이동 구간 없이 바뀌었다.`,
        `블록 1: ${JSON.stringify({ start: prev.start, end: prev.end, title: prev.title, detail: prev.detail, location: prev.location, can_reply: prev.can_reply, rigidity: prev.rigidity, is_sleep: prev.is_sleep, is_fixed: prev.is_fixed })}`,
        `블록 2: ${JSON.stringify({ start: next.start, end: next.end, title: next.title, detail: next.detail, location: next.location, can_reply: next.can_reply, rigidity: next.rigidity, is_sleep: next.is_sleep, is_fixed: next.is_fixed })}`,
        ``,
        `수정 원칙:`,
        `- 두 장소가 실제로는 같은 곳의 다른 표현(예: '학교' vs 'OO 고등학교' 또는 'OO 대학교')이라면, 생활 지도에 있는 더 디테일한 장소명으로 두 블록의 location을 통일하라.`,
        `- 실제로 다른 장소라면, 두 블록 사이에 이동 블록(kind:"travel", location:"출발지→도착지")을 넣고 전체 범위(${windowStart}~${windowEnd}) 안에서 인접 시간이 겹치지 않게(이전 end === 다음 start) 자연스럽게 조정하라.`,
        `- is_fixed 또는 is_sleep 블록의 시각은 가능하면 유지하고, 유연한 쪽의 경계 시각을 조절하라.`,
        `- 반드시 JSON만 출력: {"blocks": [{"kind":"activity|travel|preparation","start":"HH:MM","end":"HH:MM","title":"...","detail":"...","location":"...","can_reply":true,"busy_reason":"","rigidity":"free|personal_flex|social|hard_fixed","is_sleep":false}]}`,
      ]
        .filter(Boolean)
        .join("\n");

      try {
        const raw = await this.generate(
          [
            {
              role: "system",
              content:
                "일일 타임테이블에서 장소 불일치·이동 누락 구간 2~3개 블록만 국소 보정하는 스케줄 정비기다. JSON만 출력한다.",
            },
            { role: "user", content: prompt },
          ],
          { json: true, maxTokens: 700, signal },
        );
        const parsed = extractJsonObject(raw);
        if (!parsed || !Array.isArray(parsed.blocks) || parsed.blocks.length < 2 || parsed.blocks.length > 4) {
          continue;
        }
        const fixedSlice: ScheduleBlock[] = [];
        for (const item of parsed.blocks as Array<Record<string, unknown>>) {
          const start = normalizeClock(item?.start, "");
          const end = normalizeClock(item?.end, "");
          const title = String(item?.title ?? "").trim();
          if (!start || !end || !title) continue;
          const isSleep = item?.is_sleep === true;
          const canReply = !isSleep && item?.can_reply !== false;
          const loc = String(item?.location ?? "").trim().replace(/\s*->\s*/g, "→") || undefined;
          const origMatch =
            title === prev.title ? prev : title === next.title ? next : undefined;
          fixedSlice.push({
            ...(origMatch ?? {}),
            kind: planKind(item?.kind) ?? origMatch?.kind,
            start,
            end,
            title,
            detail: String(item?.detail ?? origMatch?.detail ?? title).trim(),
            location: loc,
            can_reply: canReply,
            busy_reason: canReply ? "" : String(item?.busy_reason ?? origMatch?.busy_reason ?? title).trim(),
            rigidity: normalizeBlockRigidity(item?.rigidity, false, canReply),
            is_sleep: isSleep,
          });
        }
        if (
          fixedSlice.length >= 2 &&
          fixedSlice[0].start === windowStart &&
          fixedSlice[fixedSlice.length - 1].end === windowEnd
        ) {
          current.splice(i - 1, 2, ...fixedSlice);
          i += fixedSlice.length - 2;
        }
      } catch {
        // Non-fatal: keep original slice on local repair error
      }
    }

    return indexAndSortTimetable(current);
  }

  /**
   * Analyzes recent chat exchange to detect new promises, schedule changes, or cancellations
   * (immediate, later today, tomorrow, or future days) and applies them to `promises` & today's timetable.
   */
  async extractAndApplyPromises(
    recentExchange: string[],
    now = new Date(),
  ): Promise<number> {
    if (recentExchange.length === 0) return 0;
    const today = formatDay(now);
    const weekday = WEEKDAYS[now.getDay()];
    const currentPlan = getDailyPlan(this.db, today);
    const existingPromises = getUpcomingPromises(this.db, today, 100);
    const activeRoutines = getActiveFixedRoutines(this.db, today);
    const worldMapBlock = formatWorldMapBlock(getWorldMap(this.db));
    const lastLog = getRecentLifeLogs(this.db, 1)[0];
    const userPerson = getUserPerson(this.db);

    const prompt = [
      `현재 시각: ${formatMinute(now)} (${weekday}요일, 오늘 날짜: ${today})`,
      buildUpcomingCalendarBlock(now),
      `현재 사용자와 직접 만나 함께 있는 중(조우 상태): ${userPerson.in_encounter ? "예 (지금 당장 같은 공간에서 함께 있음)" : "아니오 (서로 떨어져 채팅 중)"}`,
      lastLog
        ? `현재 캐릭터의 실제 위치·상태 (최근 일상 기록 [${lastLog.occurred_at}]): ${lastLog.activity} — ${lastLog.detail}${lastLog.scene_stage ? ` (진행 상태: ${lastLog.scene_stage})` : ""}`
        : "",
      currentPlan && currentPlan.blocks.length
        ? `오늘의 현재 타임테이블:\n${currentPlan.blocks
            .map((b) => {
              const tags = [
                b.is_fixed || b.is_routine ? "고정" : "",
                b.from_promise ? "약속" : "",
                b.location?.includes("→") || /이동|등교|하교|귀가|출근|퇴근/.test(b.title) ? "이동" : "",
                !b.is_fixed && !b.is_routine && !b.from_promise ? "유연" : "",
              ].filter(Boolean).join(",");
              const loc = b.location ? ` | 장소: ${b.location}` : "";
              const brief = b.detail && b.detail !== b.title ? ` (${b.detail.slice(0, 60)})` : "";
              return `- [${tags}] ${b.start}-${b.end} ${b.title}${loc}${brief}`;
            })
            .join("\n")}`
        : "",
      activeRoutines.length
        ? `루틴(평소 요일과 시각):\n${activeRoutines
            .map(
              (r) =>
                `- [${r.days.join(",")}] ${r.start_time}-${r.end_time} ${r.name}`,
            )
            .join("\n")}`
        : "",
      worldMapBlock ? `${worldMapBlock}` : "",
      existingPromises.length
        ? `기존 예정 약속:\n${existingPromises
            .map(
              (p) => `- [ID ${p.id} · ${p.target_day} ${p.start_time || "시간미정"}${p.end_time ? `-${p.end_time}` : ""}] ${p.title}${p.detail ? ` (${p.detail})` : ""}`,
            )
            .join("\n")}`
        : "",
      `방금 나눈 대화:\n${recentExchange.join("\n")}`,
      ``,
      `규칙:`,
      `- **문맥 기반 약속 감지 (핵심)**: 오직 실제 시간표에 넣어야 하는 스케줄성 약속(직접 만나기·외출·식사·카페·영화·통화·게임 같이하기·특정 시점에 다시 연락하기·기존 일정 변경/취소)만 추출하라.`,
      `시각이 없어도 양측이 합의한 약속은 기록한다. 기존 약속을 취소하거나 바꾸면 목록의 기존 ID를 promise_id로 지정한다. 제목이나 날짜가 바뀌어도 같은 ID를 사용한다. 단순 확인은 변경이 아니다.`,
      `먼저 각 절의 행동 주체와 참여자를 확인한다. 사용자의 개인 일정이나 제삼자와의 계획을 캐릭터와의 약속으로 등록하지 않는다. 캐릭터가 함께하고 싶다는 뜻을 밝혔더라도 사용자의 참여 의사까지 추정하지 않는다.`,
      `도착이 지연되면 실제 이동·준비에 필요한 시간을 고려해 미래 도착 시각으로 reschedule하고 notify_user를 true로 둔다.`,
      `- **양측 확정 여부 추론 (미확정 제안 선반영 금지)**:`,
      `  - 캐릭터가 새로 제안·질문한 조건(시각·장소·이동/만남 방식 등)에 사용자가 아직 답하지 않았다면 그 미확정 조건은 반영하지 마라. 이미 양측이 합의한 핵심 약속만 있고 부수적 세부 사항을 되묻는 중이라면, 합의된 핵심 부분만 기록하고 미확정 세부 사항은 사실처럼 미리 적지 마라. 합의된 변경 자체가 없다면 \`has_change: false\`다.`,
      `- **약속이 아닌 것(절대 추출 금지 → has_change: false)**:`,
      `  - **이미 직접 만나 함께 있는 중(\`조우 상태: 예\`)의 즉석 자리 이동·소소한 행동**: 이미 같은 공간에서 이어지는 즉석 행동은 진행 중인 조우의 연장선이므로 별도 약속으로 쪼개지 마라. 단, 조우 중이라도 새로운 목적지·시간대로의 일정 확장이나 다음 만남에 대해 구체적으로 합의한 경우에는 반영할 수 있다.`,
      `  - 채팅 안에서 끝나는 일회성 요청, 가벼운 인사, 거절, 그리고 사용자의 동의가 아직 없는 미확정 제안은 약속으로 등록하지 않는다.`,
      `- **미래 날짜 및 시간 미정 약속 규칙 (매우 중요!)**:`,
      `상대 날짜는 날짜 참고표에서 실제 target_day로 변환한다. 시각을 정하지 않았으면 start_time과 end_time은 빈 문자열, duration_minutes는 0이다.`,
      `  - 기존에 \`시간미정\`으로 잡혀 있던 약속에 대해 사용자가 이번에 구체적인 시각을 알려줬다면, 그 약속을 \`action: "reschedule"\`로 업데이트해 \`start_time\`과 \`end_time\`을 채워라.`,
      `- **상황·이동시간 기반 시작 시각(\`start_time\`) 추론 (오늘 당장 만나는 경우에만 적용)**:`,
      `오늘의 구체적인 시각 또는 즉시 만남이 합의된 경우에만 시작 시각을 계산한다.`,
      `  - \`start_time\`이 오늘(${today})이라면 절대로 현재 시각(${formatMinute(now).slice(11)})보다 과거 시각으로 잡지 마라.`,
      `  - **이동 중·준비 중·이전 일 마무리 후 만나는 경우, 절대 메시지 전송 시각(현재 시각)을 그대로 \`start_time\`으로 잡지 마라!** 위 \`현재 캐릭터의 실제 위치·상태\`와 \`생활 지도\`(도보/버스 이동시간), \`오늘의 현재 타임테이블\`을 반드시 대조해 **실제 도착·준비 후 만날 수 있는 예상 시각**을 \`start_time\`으로 계산하라.`,
      `  - 진짜로 이미 같은 공간에 있거나 당장 통화·게임을 지금 이 순간 바로 시작하는 경우에만 \`start_time\`을 현재 시각("${formatMinute(now).slice(11)}")으로 설정하라.`,
      `- **소요 시간·종료 시각 추론**:`,
      `  - 특정 단어에만 기계적으로 반응하지 말고 대화 전체의 의도(실제로 짧게 보고 헤어질 상황인지, 여유 있게 함께할 상황인지, 명시된 종료 시각·제약이 있는지, 기존 일정과 어떤 관계인지)를 종합 추론해 \`duration_reason\`에 근거를 적고 \`duration_minutes\`(5~720분)와 \`end_time\`을 동적으로 결정한다. 합의 없이 다음 고정 일정을 침범하지 않는다.`,
      `- 기존에 연락 불가(can_reply: false)였던 시간대라도 사용자와 대화·게임·통화 등을 하기로 약속하거나 일정이 취소·변경되면 can_reply를 true로 설정하라. 반대로 영화관·시험·운전 등 폰을 못 보는 일정이면 can_reply를 false로 설정하라.`,
      `- **occupies_schedule (일정 점유 여부 — 매우 중요)**:`,
      `  - \`true\`: 직접 만나기, 외출, 식사, 영화, 통화, 게임 같이하기 등 실제로 그 시간 동안 타임테이블의 일정 블록을 차지해야 하는 약속.`,
      `  - \`false\`: 특정 시각에 먼저 톡·문자·안부 연락을 보내기로 한 **단순 연락 예약**. 이 경우 타임테이블에 별도 30분 블록 등을 할당해 기상·식사·준비 같은 본래 일과를 덮어쓰지 않고 예약 시각에 알림으로만 연락하므로, 반드시 \`occupies_schedule: false\`, \`duration_minutes: 0\`, \`end_time: ""\`로 출력하라.`,
      `- notify_user: 약속 시각이 되었을 때 ${this.getCharacterName()}가 사용자에게 먼저 예약 톡을 보내야 하는 약속(사용자와 함께하는 약속, 도착/종료 후 연락하기로 한 약속 등)이면 true, ${this.getCharacterName()} 혼자만의 일정 변경이면 false.`,
      `time_specified는 양측이 시작 시점을 정했을 때만 true다.`,
      `- is_arrival_delay: 이미 잡힌 만남에 대해 캐릭터가 이동·준비 지연으로 조금만 기다려 달라며 도착 예정 시각을 미루는 상황이면 true, 아니면 false.`,
      `- **기존 계획·이동시간과의 유기적 연동 (상황에 따라 유연하게 판단)**:`,
      `  - 대화에서 사용자가 페르소나의 **기존 예정 일정에 함께 참여·합류하는 방향**으로 자연스럽게 정해진 경우에는, 기존 계획의 시간대와 앞선 이동 흐름을 우선 존중해 약속 시각을 잡는다.`,
      `  - 반대로 대화에서 **구체적인 새 시간이나 날짜**를 지정한 경우에는 그 합의 시각을 따르되, 이동이 필요한 만남이라면 대화 맥락에 따라 판단한다: (a) 이동 후 목적지에서 만나기로 했으면 이동 블록은 유지·조정하고 도착 시각부터 본 활동 약속을 배치하고, (b) 먼저 만나 함께 이동하기로 했으면 \`함께 이동\`(장소: \`출발→도착\`)과 \`목적지 활동\`을 **연속된 2개의 약속 항목**으로 자연스럽게 분리할 수 있다.`,
      `  - \`location\`: 약속 장소(함께 이동하는 약속이면 \`출발지→도착지\`). 대화에서 언급되거나 기존 일정·생활 지도에서 추론 가능하면 채우고, 알 수 없으면 빈 문자열.`,
      `- 반드시 아래 JSON 객체 하나만 출력하라:`,
      `context_analysis에 판단 근거를 간단히 쓰고 has_change에 변경 여부, changes 배열에 해당 변경만 담는다. 각 항목은 action(add/reschedule/cancel), promise_id(기존 정수 ID), target_day(변경 후 날짜), time_specified, end_time_explicit(대화에서 종료 시각이나 소요 시간이 명시됐을 때만 true), occupies_schedule, is_arrival_delay, start_time, duration_reason, duration_minutes, end_time, title, detail, location, can_reply, notify_user, mode(replace/insert)를 담는다.`,
    ]
      .filter(Boolean)
      .join("\n");

    const raw = await this.generate(
      [
        {
          role: "system",
          content:
            "대화에서 약속과 일정 변경만 정확히 추출하는 JSON 추출기다. 과장하거나 없는 약속·정해지지 않은 시각을 절대 지어내지 마라.",
        },
        { role: "user", content: prompt },
      ],
      { json: true, maxTokens: 1024 },
    );

    const parsed = extractJsonObject(raw);
    if (!parsed || parsed.has_change !== true || !Array.isArray(parsed.changes)) {
      return 0;
    }

    let appliedCount = 0;
    const todaySchedulePromises: Array<{ record: PromiseRecord; endTimeExplicit: boolean }> = [];
    const createdAt = formatMinute(now);

    this.db.exec("SAVEPOINT edit_promises");
    try {
      for (const item of parsed.changes) {
        if (!item || typeof item !== "object") continue;
        const rec = item as Record<string, unknown>;
        const action = String(rec.action ?? "add").toLowerCase();
        let targetDay = /^\d{4}-\d{2}-\d{2}$/.test(String(rec.target_day ?? ""))
          ? String(rec.target_day)
          : today;
        const suppliedTitle = String(rec.title ?? "").trim();
        const requestedId = Number(rec.promise_id);
        const active = getUpcomingPromises(this.db, today, 100);
        const matches = active.filter(p => p.target_day === targetDay && p.title === suppliedTitle);
        const original = requestedId > 0 ? active.find(p => p.id === requestedId && existingPromises.some(old => old.id === p.id))
          : matches.length === 1 ? matches[0] : undefined;
        if (!["add","cancel","reschedule"].includes(action) || (action !== "add" && !original)) continue;
        const title = suppliedTitle || original?.title || "";
        if (!title) continue;
        if (action === "cancel" && original) {
          removePromiseFromPlan(this.db, original);
          this.db.prepare("UPDATE promises SET status='cancelled', notify_user=0, plan_before_json='' WHERE id=?").run(original.id);
          appliedCount++;
          continue;
        }

        if (action === "reschedule" && original) {
          if (!rec.target_day) targetDay = original.target_day;
          rec.start_time ??= original.start_time;
          if (rec.start_time === original.start_time && rec.duration_minutes == null) rec.end_time ??= original.end_time;
          rec.detail ??= original.detail;
          rec.location ??= original.location;
          rec.can_reply ??= original.can_reply;
          rec.notify_user ??= original.notify_user;
          rec.mode ??= original.mode;
          rec.occupies_schedule ??= original.occupies_schedule;
        }
        const timeSpecified = rec.time_specified !== false;
        const isDelayReschedule =
          action === "reschedule" && rec.is_arrival_delay === true;

        let startTime =
          timeSpecified && rec.start_time
            ? normalizeClock(rec.start_time, "")
            : "";
        let startMin = parseClockMinutes(startTime);
        let endTime =
          timeSpecified && rec.end_time ? normalizeClock(rec.end_time, "") : "";
        if (targetDay > today && !timeSpecified) {
          startTime = "";
          startMin = -1;
          endTime = "";
        }
        const rawEndMin = endTime ? parseClockMinutes(endTime) : -1;
        const isValidOvernightEnd =
          startMin >= 0 &&
          rawEndMin >= 0 &&
          rawEndMin < startMin &&
          rawEndMin + 24 * 60 - startMin <= 12 * 60;
        const hasValidEnd =
          startMin >= 0 && (rawEndMin > startMin || isValidOvernightEnd);
        const calcDur = Math.round(Number(rec.duration_minutes));
        const hasValidDur =
          Number.isFinite(calcDur) && calcDur >= 5 && calcDur <= 720;

        const nowMin = now.getHours() * 60 + now.getMinutes();

        // Hard guard: if an explicit arrival-delay reschedule accidentally output a past start_time, bump forward 5 min
        if (targetDay === today && startMin >= 0 && startMin <= nowMin && isDelayReschedule) {
          startMin = Math.min(23 * 60 + 50, nowMin + 5);
          startTime = formatClockMinutes(startMin);
          if (!hasValidEnd || (rawEndMin >= 0 && rawEndMin <= startMin)) {
            const bumpedDur = hasValidDur ? calcDur : 15;
            const computedEnd = startMin + bumpedDur;
            endTime =
              computedEnd >= 24 * 60
                ? formatAbsClock(computedEnd).clock
                : formatClockMinutes(computedEnd);
          }
        } else if (startMin >= 0 && !hasValidEnd && hasValidDur) {
          const computedEnd = startMin + calcDur;
          endTime =
            computedEnd >= 24 * 60
              ? formatAbsClock(computedEnd).clock
              : formatClockMinutes(computedEnd);
        }
        const detail = String(rec.detail ?? title).trim() || title;
        const location = String(rec.location ?? "").trim();
        const canReply = rec.can_reply !== false;
        const notifyUser = rec.notify_user !== false;
        const occupiesSchedule = rec.occupies_schedule !== false;
        if (!occupiesSchedule) {
          endTime = "";
        }
        const mode: "replace" | "insert" =
          rec.mode === "replace" ? "replace" : "insert";

        const finalRawEnd = endTime ? parseClockMinutes(endTime) : -1;
        const resolvedEndMin =
          startMin >= 0 &&
          finalRawEnd >= 0 &&
          finalRawEnd < startMin &&
          finalRawEnd + 24 * 60 - startMin <= 12 * 60
            ? finalRawEnd + 24 * 60
            : finalRawEnd;
        if (targetDay === today && resolvedEndMin >= 0 && resolvedEndMin <= nowMin)
          continue;

        // Only suppress notification if start_time is already at/before now (so even a 2~5 min arrival wait fires!)
        const isImmediate =
          targetDay < today ||
          (targetDay === today && startMin >= 0 && startMin <= nowMin);

        // If rescheduling or updating an existing active promise with same title on targetDay, update it in place
        const existingSame = original;
        if (existingSame) {
          if (action === "add") continue;
          removePromiseFromPlan(this.db,existingSame);
          const askAt = !startTime && targetDay > today ? computeRandomDetailAskAt(now,targetDay) : "";
          this.db
            .prepare(
              `UPDATE promises
               SET target_day = ?, detail_ask_at = ?, detail_asked = 0, plan_before_json = '', start_time = ?, end_time = ?, title = ?, detail = ?, location = ?, can_reply = ?, notify_user = ?, notified = ?, occupies_schedule = ?, mode = ?, status = 'scheduled'
               WHERE id = ?`,
            )
            .run(
              targetDay, askAt, startTime,
              endTime,
              title,
              detail,
              location,
              Number(canReply),
              Number(notifyUser),
              Number(isImmediate),
              Number(occupiesSchedule),
              mode,
              existingSame.id,
            );
          const updatedRecord: PromiseRecord = {
            id: existingSame.id,
            target_day: targetDay,
            start_time: startTime,
            end_time: endTime,
            title,
            detail,
            location: location || undefined,
            can_reply: canReply,
            notify_user: notifyUser,
            notified: isImmediate,
            occupies_schedule: occupiesSchedule,
            mode,
            status: "scheduled",
            created_at: createdAt,
          };
          if (targetDay === today && updatedRecord.occupies_schedule && updatedRecord.start_time) {
            todaySchedulePromises.push({
              record: updatedRecord,
              endTimeExplicit: rec.end_time_explicit === true,
            });
          } else {
            applyPromiseToPlan(this.db, updatedRecord);
          }
          appliedCount++;
          continue;
        }

        const detailAskAt =
          !startTime && targetDay > today
            ? computeRandomDetailAskAt(now, targetDay)
            : "";

        const res = this.db
          .prepare(
            `INSERT INTO promises(target_day, start_time, end_time, title, detail, location, can_reply, notify_user, notified, occupies_schedule, mode, status, created_at, detail_ask_at, detail_asked)
             VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?, 0)`,
          )
          .run(
            targetDay,
            startTime,
            endTime,
            title,
            detail,
            location,
            Number(canReply),
            Number(notifyUser),
            Number(isImmediate),
            Number(occupiesSchedule),
            mode,
            createdAt,
            detailAskAt,
          );

        const record: PromiseRecord = {
          id: Number(res.lastInsertRowid),
          target_day: targetDay,
          start_time: startTime,
          end_time: endTime,
          title,
          detail,
          location: location || undefined,
          can_reply: canReply,
          notify_user: notifyUser,
          notified: isImmediate,
          occupies_schedule: occupiesSchedule,
          mode,
          status: "scheduled",
          created_at: createdAt,
        };

        // For today's schedule-occupying promises, integrate organically via AI without mechanical pre-slicing.
        if (targetDay === today && record.occupies_schedule && record.start_time) {
          todaySchedulePromises.push({
            record,
            endTimeExplicit: rec.end_time_explicit === true,
          });
        } else {
          applyPromiseToPlan(this.db, record);
        }
        appliedCount++;
      }

      this.db.exec("RELEASE edit_promises");
    } catch (error) {
      this.db.exec("ROLLBACK TO edit_promises; RELEASE edit_promises");
      throw error;
    }
    if (todaySchedulePromises.length > 0) {
      const integrated = await this.integratePromisesIntoTodayPlan(
        todaySchedulePromises,
        now,
        recentExchange,
      );
      if (!integrated) {
        for (const item of todaySchedulePromises) {
          applyPromiseToPlan(this.db, item.record);
        }
      }
    }
    return appliedCount;
  }

  /**
   * Organically integrates newly agreed today promises into the untouched remaining
   * daily_plan (after `now`) in one AI pass — avoiding mechanical block slicing.
   * Preserves past blocks and fixed/routine anchors while letting the AI dynamically
   * decide whether to replace an existing planned block as a whole, adjust around
   * user time constraints, and maintain coherent travel/location flow.
   */
  private async integratePromisesIntoTodayPlan(
    newPromiseItems: Array<{ record: PromiseRecord; endTimeExplicit: boolean }>,
    now: Date,
    recentExchange: string[],
  ): Promise<boolean> {
    const today = formatDay(now);
    const plan = getDailyPlan(this.db, today);
    if (!plan || plan.blocks.length === 0) return false;

    const nowMin = now.getHours() * 60 + now.getMinutes();
    const sorted = indexAndSortTimetable(plan.blocks);
    const lockedPrefix: ScheduleBlock[] = [];
    const futureBlocks: ScheduleBlock[] = [];

    for (let i = 0; i < sorted.length; i++) {
      const b = sorted[i];
      const range = getBlockTimelineRange(b, i);
      if (!range || range[0] < nowMin) {
        lockedPrefix.push(b);
      } else {
        futureBlocks.push(b);
      }
    }
    if (futureBlocks.length === 0) return false;

    const currentBlock = lockedPrefix[lockedPrefix.length - 1];
    const futureStartClock = futureBlocks[0].start;
    const futureStartMin = parseClockMinutes(futureStartClock);
    const newPromises = newPromiseItems.map((x) => x.record);
    const worldMapBlock = formatWorldMapBlock(getWorldMap(this.db));
    const fixedAnchors = futureBlocks.filter((b) => b.is_fixed || b.is_routine);
    const existingPromiseAnchors = futureBlocks.filter(
      (b) =>
        b.from_promise &&
        !newPromises.some((p) => p.id === b.promise_id),
    );
    const promiseMap = new Map<number, PromiseRecord>(
      newPromises.map((p) => [p.id, p]),
    );

    const charName = this.getCharacterName();
    const prompt = [
      `현재 시각: ${formatMinute(now)}`,
      `타임테이블 주인: ${charName} 본인 (대화 상대는 사용자다. detail에 '${charName}와 함께'처럼 본인을 제3자로 적지 말고 ${charName} 자신의 일정 관점으로 적어라.)`,
      currentBlock
        ? `현재 진행 중인 블록 (이미 확정·유지됨): ${currentBlock.start}-${currentBlock.end} ${currentBlock.title}${currentBlock.location ? ` (장소: ${currentBlock.location})` : ""}`
        : "",
      `★ future_blocks의 첫 블록 시작 시각은 반드시 "${futureStartClock}"부터 시작해야 한다. "${futureStartClock}" 이전 시각의 블록을 중복 생성하지 마라.`,
      worldMapBlock || "",
      `방금 나눈 대화:\n${recentExchange.join("\n")}`,
      `기존 남은 타임테이블 (${futureStartClock} 이후 변경 전 원본):`,
      ...futureBlocks.map((b) => {
        const tag = b.is_fixed || b.is_routine
          ? "고정 - 유지"
          : b.from_promise
            ? `기존약속(ID:${b.promise_id ?? 0})`
            : "유연";
        return `- [${tag}] ${b.start}-${b.end} ${b.title}${b.location ? ` | 장소: ${b.location}` : ""} | ${b.detail}`;
      }),
      ``,
      `새로 반영할 약속:`,
      ...newPromiseItems.map(
        ({ record: p, endTimeExplicit }) =>
          `- [promise_id: ${p.id}] 시작: ${p.start_time} | 종료: ${endTimeExplicit && p.end_time ? `${p.end_time} (대화에서 명시됨)` : "미지정 (대화 맥락과 기존 일정 흐름에 맞춰 자연스럽게 결정)"} | 제목: ${p.title}${p.location ? ` | 장소: ${p.location}` : ""} | 내용: ${p.detail}`,
      ),
      ``,
      `편성 원칙 (대화 맥락과 기존 일정을 종합 추론해 남은 하루를 자연스럽게 재구성하라):`,
      `- [고정 - 유지] 블록은 시간·제목을 그대로 유지한다.`,
      `- **통합과 분리의 동적 판단**: 새 약속이 기존 유연 일정을 사용자와 함께하는 일정으로 대체하는 흐름이라면 하나의 약속 블록으로 자연스럽게 통합하고, 반대로 사용자와 헤어진 뒤 캐릭터가 남은 활동을 이어가거나 시간 제약·단계 구분(예: 함께 이동 후 활동, 짧은 만남 후 개인 일정)이 있다면 맥락에 맞게 분리한다. 다만 맥락상 이유 없이 같은 활동이 앞뒤로 중복 잔존하지 않게 정리한다.`,
      `- 이동이 필요한 경우 생활 지도의 이동시간을 참고해 앞뒤 이동 블록을 자연스럽게 배치하고, 모든 블록은 앞 블록의 end와 다음 블록의 start가 빈틈없이 이어지게 하라.`,
      `- 새로 반영할 약속은 반드시 결과 블록에 포함하고 해당 promise_id를 그대로 적어라. 대화 맥락과 기존 일정 흐름에 자연스럽게 맞물리도록 약속의 시작/종료 시각을 조정할 수 있다(단, 대화에서 명시적으로 합의된 시간 제약은 지킨다).`,
      `- 반드시 아래 JSON만 출력하라:`,
      `{"reason": "편성 판단 한 줄", "future_blocks": [{"start": "HH:MM", "end": "HH:MM", "title": "...", "detail": "...", "location": "...", "can_reply": true, "is_sleep": false, "promise_id": 0}]}`,
    ]
      .filter(Boolean)
      .join("\n");

    try {
      const raw = await this.generate(
        [
          {
            role: "system",
            content:
              "새 약속이 생겼을 때 오늘 남은 타임테이블을 기계적 분할 없이 동선과 맥락에 맞게 자연스럽게 재편하는 스케줄러다. JSON만 출력한다.",
          },
          { role: "user", content: prompt },
        ],
        { json: true, maxTokens: 1400 },
      );
      const parsed = extractJsonObject(raw);
      if (!parsed || !Array.isArray(parsed.future_blocks)) {
        return false;
      }

      const rawBlocks = parsed.future_blocks as Array<Record<string, unknown>>;
      const rebuilt: ScheduleBlock[] = [];
      const integratedPromises = new Map<number, ScheduleBlock>();

      for (const item of rawBlocks) {
        if (!item || typeof item !== "object") continue;
        const start = normalizeClock(item.start, "");
        const end = normalizeClock(item.end, "");
        const title = String(item.title ?? "").trim();
        if (!start || !end || !title) continue;
        // Skip duplicate blocks overlapping the already-locked current/past prefix
        const itemStartMin = parseClockMinutes(start);
        const itemEndMin = parseClockMinutes(end);
        if (
          futureStartMin >= 0 &&
          itemStartMin >= 0 &&
          itemStartMin < futureStartMin &&
          itemEndMin >= 0 &&
          itemEndMin <= futureStartMin &&
          !(Number(item.promise_id ?? 0) > 0)
        ) {
          continue;
        }

        const pid = Number(item.promise_id ?? 0);
        const matchedNewPromise = pid > 0 ? promiseMap.get(pid) : undefined;
        const matchedExistingPromise =
          pid > 0
            ? existingPromiseAnchors.find((a) => a.promise_id === pid)
            : undefined;
        const matchedFixed = fixedAnchors.find(
          (a) => a.start === start && a.end === end,
        );

        if (matchedFixed) {
          rebuilt.push(matchedFixed);
        } else if (matchedNewPromise) {
          const block: ScheduleBlock = {
            start,
            end,
            title: title || matchedNewPromise.title,
            detail: String(item.detail ?? matchedNewPromise.detail).trim() || matchedNewPromise.detail,
            location: String(item.location ?? "").trim() || matchedNewPromise.location || undefined,
            can_reply: matchedNewPromise.can_reply,
            busy_reason: matchedNewPromise.can_reply ? "" : title || matchedNewPromise.title,
            from_promise: true,
            promise_id: matchedNewPromise.id,
          };
          rebuilt.push(block);
          integratedPromises.set(matchedNewPromise.id, block);
        } else if (matchedExistingPromise) {
          rebuilt.push({
            ...matchedExistingPromise,
            start,
            end,
            location: String(item.location ?? "").trim() || matchedExistingPromise.location,
          });
        } else {
          const canReply = item.can_reply !== false;
          rebuilt.push({
            start,
            end,
            title,
            detail: String(item.detail ?? title).trim() || title,
            location: String(item.location ?? "").trim() || undefined,
            can_reply: canReply,
            busy_reason: canReply ? "" : title,
            is_sleep: item.is_sleep === true ? true : undefined,
          });
        }
      }

      if (rebuilt.length === 0) return false;

      // Verify all fixed/routine anchors and all new promises are preserved
      for (const anchor of fixedAnchors) {
        if (
          !rebuilt.some(
            (b) =>
              (b.is_fixed || b.is_routine) &&
              b.start === anchor.start &&
              b.end === anchor.end,
          )
        ) {
          return false;
        }
      }
      for (const p of newPromises) {
        if (!integratedPromises.has(p.id)) return false;
      }

      const beforeSnapshot = JSON.stringify(plan.blocks);
      const combined = indexAndSortTimetable([...lockedPrefix, ...rebuilt]);
      this.db
        .prepare("UPDATE daily_plan SET plan_json = ? WHERE day = ?")
        .run(JSON.stringify(combined), today);

      for (const [pid, block] of integratedPromises) {
        this.db
          .prepare(
            `UPDATE promises
             SET start_time = ?, end_time = ?, location = ?, status = 'applied',
                 plan_before_json = CASE WHEN plan_before_json = '' THEN ? ELSE plan_before_json END
             WHERE id = ?`,
          )
          .run(
            block.start,
            block.end,
            block.location || "",
            beforeSnapshot,
            pid,
          );
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Evaluates a user-character chat exchange to update the user's internal affinity score,
   * relationship tier (can exceed very_close -> trusted -> lover -> soulmate),
   * and in-person encounter count (only increments when meeting face-to-face after being apart).
   */
  async evaluateUserInteraction(
    recentExchange: string[],
    now = new Date(),
    relationshipStillCurrent = () => true,
  ): Promise<PersonRecord> {
    const user = getUserPerson(this.db);
    if (recentExchange.length === 0) return user;

    const charName = this.getCharacterName();
    const personaBlock = this.readPersonaBlock().slice(0, 700);
    const rawRow = this.db
      .prepare("SELECT last_encounter_at FROM people WHERE id = ?")
      .get(user.id) as { last_encounter_at: string } | undefined;
    const lastEncAt = String(rawRow?.last_encounter_at ?? "");

    const avail = getAvailability(this.db, now);
    const activeBlockLine = avail.currentBlock
      ? `현재 진행 중 일정: ${avail.currentBlock.start}-${avail.currentBlock.end} ${avail.currentBlock.title}${avail.currentBlock.from_promise ? " [사용자와의 약속]" : ""}${avail.currentBlock.location ? ` (장소: ${avail.currentBlock.location})` : ""}`
      : "";

    const prompt = [
      `너는 '${charName}'가 방금 대화에서 실제로 느낀 감정과 친밀도 변화, 조우 상태를 평가하는 분석기다.`,
      personaBlock,
      activeBlockLine,
      `현재 사용자 상태: 관계=${RELATION_LABELS[user.relation]}, 친밀도=${user.affinity}/100, 연인 여부=${user.is_dating ? "사귀는 중" : "아직 아님"}, 현재 직접 만나 함께 있는 중=${user.in_encounter ? "예" : "아니오"}`,
      `방금 나눈 대화:\n${recentExchange.join("\n")}`,
      ``,
      `판단 기준:`,
      `- in_person_now: 문자나 전화로 상상하거나 나중에 만나자고 약속하는 게 아니라, 대화 맥락과 현재 일정상 두 사람이 **지금 당장 실제로 같은 공간에서 만나 함께 있는 것**이면 true, 서로 떨어져 원격 채팅 중이면 false.`,
      `- roleplay_only: 서로 연기하거나 상상·가정 속에서만 함께 있는 상황극이면 true, 실제 만남이면 false. (단, 실제로 약속 장소에 도착해 서로를 보거나 만나 대화·동행하기 시작한 경우는 상황극이 아니므로 roleplay_only=false, in_person_now=true다.)`,
      sleepGrogginessPrompt(this.db, now),
      "몽롱한 상태였다면 이번 대화에서 실제로 잠이 깨게 한 강한 감정이나 상황(tension, excitement, anticipation, shock, urgency 등)을 arousal_reason에 짧게 쓴다. 상태 변화가 없으면 빈 문자열이다.",
      `- parted_ways: 직접 만나 있다가 방금 헤어졌으면 true, 아니면 false.`,
      `- 페르소나와 사용자 프로필의 거주·관계 설정을 따르며, 동거 여부와 별개로 지금 실제로 같은 공간에 함께 있는지 대화 맥락으로 판단한다. 사용자가 누구에게 말을 걸었는지와 실제 행동 참여자를 구별하고, 캐릭터가 혼자 추측한 동행을 조우 근거로 사용하지 않는다.`,
      `- high_tension: 지금 두 사람의 대화가 감정이 크게 고조되었거나 깊이 몰입한 순간(고백, 울음·깊은 위로, 진지한 갈등, 친밀한 스킨십·흥분 상태 등 지금 끊으면 분위기가 확 깨지는 순간)이면 true, 평범한 일상 대화이거나 한숨 진정되었으면 false.`,
      `felt_emotion은 캐릭터가 이번 대화에서 실제로 느낀 감정을 짧게 표현한다.`,
      `- affinity_delta: ${charName}가 느낀 감정에 따른 호감도 변화량 (-4.0 ~ +0.8 실수). 대부분의 평범한 대화는 반드시 0이다.`,
      `  - 평범한 일상 대화·단순 인사·질문·가벼운 잡담: 0 (변동 없음)`,
      `  - 특별히 다정하거나 마음이 살짝 움직인 대화: +0.1 ~ +0.2`,
      `  - 진심 어린 사과·화해·깊은 위로·감동: +0.3 ~ +0.7`,
      `  - 약간 서운하거나 어색함: -0.3 ~ -1.0 (사과를 받아들여 풀렸다면 0 또는 +0.2)`,
      `  - 크게 상처받거나 극도로 불쾌함: -2.0 ~ -4.0`,
      `- relationship_event: 두 사람이 이번 대화에서 실제로 고백·수락해 사귀기로 합의했으면 "started_dating", 사귀다가 헤어지기로 했으면 "broke_up", 아니면 "none". (단순한 장난이나 호감 표현만으로는 "none")`,
      `기존 성향 목록: ${JSON.stringify(getPersonaDrifts(this.db, -1).map(d => ({trait:d.trait, category:d.category, current:d.progress, locked:d.locked})))}`,
      `drift_changes는 이번 상호작용이 사용자를 대하는 성격·말투·습관에 준 영향만 평가한 배열이다. 이전 대화는 대상과 반응의 의미를 파악하는 데만 쓰고 재채점하지 않는다. 무관한 기분이나 사용자의 말투 자체를 캐릭터 변화로 간주하지 않는다. 근거가 없으면 빈 배열이다.`,
      `항목마다 trait, category(speech/personality/habit), mode, note(근거)를 쓴다. 같은 성향은 반대 방향의 변화도 기존 trait 이름과 척도를 그대로 사용한다. 새 항목은 지속적으로 사용할 이름과 이번 대화 직전의 baseline(설정과 이전 대화에 근거한 0~100 강도)을 적는다.`,
      `보통 변화는 mode=adjust, direction=increase 또는 decrease, score=1~100 정수다. 대화와 반응을 보고 강도를 스스로 후하게 채점한다. 짧아도 근거가 분명하면 만점을 줄 수 있다. 만점도 한 번에 1%p의 변화다.`,
      `사용자와 캐릭터 양측의 발언에서 지속적인 변화에 대한 합의가 성립했을 때만 합의 모드를 쓴다. 일방 요청, 장난, 일회성 행동은 합의가 아니다. 완료된 옛 합의를 다시 적용하지 않는다.`,
      `특정 수준이나 지속적인 방식 자체를 유지하기로 했다면 mode=agree_fixed, target=0~100으로 의도에 맞는 절대 강도를 정한다. 이미 고정된 항목도 새로운 상호 합의로만 바꿀 수 있다.`,
      `특정 수준을 유지할 약속 없이 방향에만 합의했다면 mode=agree_flexible, direction과 target을 쓴다. target은 현재보다 합의 방향으로 움직인 새 절대 강도다. 즉시 반영한 뒤 이후 대화에서 자연스럽게 변한다. 허용이나 점진적 시도를 전면 전환으로 과장하지 않는다.`,
      `detail_changes는 실제로 바뀐 항목만 담은 배열이다. 추가·수정은 action upsert, category(like/dislike/habit/detail), key와 value를, 철회는 action remove와 기존 key를 적는다.`,
      `backstory_memory는 이번 대화에서 새로 드러난 캐릭터의 강렬한 과거 기억이 있을 때만 period_label, topic, summary, intensity(5~10)로 기록한다. 그 밖에는 null이다.`,
      `- note: 이번 대화에서 기억할 만한 관계 인상 한 줄 (별일 없으면 "").`,
      `- 반드시 아래 JSON 객체 하나만 출력하라:`,
      `위 필드와 관계 메모 note를 JSON 객체로 반환한다.`,
    ]
      .filter(Boolean)
      .join("\n");

    let inPersonNow = false;
    let partedWays = false;
    let highTension = false;
    let feltEmotion = "";
    let rawDelta = 0;
    let relEvent: "none" | "started_dating" | "broke_up" = "none";
    let note = "";

    try {
      const raw = await this.generate(
        [
          {
            role: "system",
            content: "JSON만 정확하게 출력하는 감정·관계·조우 평가기다.",
          },
          { role: "user", content: prompt },
        ],
        { json: true, maxTokens: 1200 },
      );
      const parsed = extractJsonObject(raw);
      inPersonNow = parsed?.in_person_now === true && parsed?.roleplay_only !== true;
      partedWays = parsed?.parted_ways === true && parsed?.roleplay_only !== true;
      clearGrogginessOnArousal(this.db, now, parsed?.arousal_reason);
      highTension = parsed?.high_tension === true;
      if (typeof parsed?.felt_emotion === "string") {
        feltEmotion = parsed.felt_emotion.trim();
      }
      const d = Number(parsed?.affinity_delta);
      if (Number.isFinite(d)) {
        rawDelta = Math.max(-4.0, Math.min(0.8, d));
      }
      const ev = String(parsed?.relationship_event ?? "none").toLowerCase();
      if (ev === "started_dating" || ev === "broke_up") relEvent = ev;
      applyInteractionDrifts(this.db, parsed?.drift_changes, now);
      if (!relationshipStillCurrent()) return getUserPerson(this.db);
      if (Array.isArray(parsed?.detail_changes)) {
        applyPersonaDetailChanges(this.db, parsed.detail_changes, "chat", now);
      }
      if (parsed?.backstory_memory && typeof parsed.backstory_memory === "object") {
        recordBackstoryMemory(
          this.db,
          parsed.backstory_memory as Parameters<typeof recordBackstoryMemory>[1],
          now,
        );
      }
      if (typeof parsed?.note === "string") note = parsed.note.trim();
    } catch {
      rawDelta = 0;
    }

    const nowMin = formatMinute(now);
    const nowMs = now.getTime();
    const lastEncMs = parseMinuteMs(lastEncAt);

    let nextMeetCount = user.meet_count;
    let nextInEncounter = user.in_encounter;
    let nextLastEncAt = lastEncAt;
    let delta = rawDelta;

    if (inPersonNow) {
      if (!user.in_encounter) {
        // Brand new in-person encounter after being apart -> clear but moderate encounter bonus
        nextInEncounter = true;
        nextMeetCount += 1;
        nextLastEncAt = nowMin;
        if (delta >= 0) delta += 1.5;
      } else {
        // Ongoing in-person encounter -> no duplicate meet_count increment
        nextLastEncAt = nowMin;
      }
    } else if (
      partedWays ||
      (user.in_encounter &&
        (lastEncMs <= 0 || nowMs - lastEncMs >= MEET_COOLDOWN_MS))
    ) {
      nextInEncounter = false;
    }

    // Track whether the active encounter is currently at an emotional/intimate peak
    this.db
      .prepare(
        "INSERT OR REPLACE INTO settings(name, value) VALUES('encounter_high_tension', ?)",
      )
      .run(nextInEncounter && highTension ? "1" : "0");

    // Diminishing returns at high affinity (>= 70) so top tiers grow slowly and naturally
    if (delta > 0 && user.affinity >= 70) {
      delta = delta * 0.5;
    }

    let nextIsDating = user.is_dating;
    let nextDatingSince = user.dating_since;
    if (relEvent === "started_dating" && !user.is_dating) {
      nextIsDating = true;
      nextDatingSince = nowMin;
      // Record permanent core memory of becoming lovers
      this.db
        .prepare(
          `INSERT INTO memories(source, occurred_at, time_display, summary, keywords, people, mood, intensity, is_core, decay_stage, last_decayed_at, created_at)
           VALUES('chat', ?, ?, ?, ?, ?, ?, 10, 1, 0, ?, ?)`,
        )
        .run(
          nowMin,
          nowMin,
          `사용자와 마음을 확인하고 정식으로 사귀기로 했다. (${note || "연인이 된 날"})`,
          JSON.stringify(["사귀기로 한 날", "연인", "고백"]),
          JSON.stringify(["사용자"]),
          feltEmotion || "설렘",
          nowMin,
          nowMin,
        );
    } else if (relEvent === "broke_up" && user.is_dating) {
      nextIsDating = false;
      nextDatingSince = "";
      this.db
        .prepare(
          `INSERT INTO memories(source, occurred_at, time_display, summary, keywords, people, mood, intensity, is_core, decay_stage, last_decayed_at, created_at)
           VALUES('chat', ?, ?, ?, ?, ?, ?, 10, 1, 0, ?, ?)`,
        )
        .run(
          nowMin,
          nowMin,
          `사용자와 연인 관계를 정리하고 헤어지기로 했다.`,
          JSON.stringify(["이별", "헤어짐"]),
          JSON.stringify(["사용자"]),
          feltEmotion || "아픔",
          nowMin,
          nowMin,
        );
    }

    const nextAffinity =
      Math.round(Math.max(0, Math.min(100, user.affinity + delta)) * 10) / 10;
    const nextRelation = affinityToUserRelation(nextAffinity, nextIsDating);
    const nextNote = note
      ? feltEmotion
        ? `${note} (${feltEmotion})`
        : note
      : user.note;
    const nextFirstMet = user.first_met_at || nowMin;

    this.db
      .prepare(
        `UPDATE people
         SET relation = ?, note = ?, first_met_at = ?, last_seen_at = ?, meet_count = ?, affinity = ?, in_encounter = ?, last_encounter_at = ?, is_dating = ?, dating_since = ?
         WHERE id = ?`,
      )
      .run(
        nextRelation,
        nextNote,
        nextFirstMet,
        nowMin,
        nextMeetCount,
        nextAffinity,
        Number(nextInEncounter),
        nextLastEncAt,
        Number(nextIsDating),
        nextDatingSince,
        user.id,
      );

    return getUserPerson(this.db);
  }

  /**
   * Estimates the initial user encounter count (`meet_count`), starting `affinity`,
   * and `is_dating` state from `persona.md`'s background & relationship description.
   * Runs once per persona hash so ongoing chat progress is never overwritten.
   */
  async estimateInitialUserRelation(now = new Date()): Promise<PersonRecord | null> {
    const { content, hash } = getEffectivePersona(this.db, this.personaPath);
    if (!content || !hash) return null;

    const savedHash = String(
      this.db
        .prepare("SELECT value FROM settings WHERE name='user_relation_persona_hash'")
        .get()?.value ?? "",
    );
    // Run only once on initial setup; never overwrite accumulated meet_count/affinity on persona edits
    if (savedHash) return null;

    const user = getUserPerson(this.db);
    const charName = this.getCharacterName();
    const personaHead = content.split(/^#\s*Example Dialogues/im)[0].trim().slice(0, 900);

    const prompt = [
      `너는 '${charName}'의 페르소나 설정을 보고 사용자와의 시작 관계 상태를 추정하는 분석기다.`,
      personaHead,
      ``,
      `규칙:`,
      `- 페르소나의 '사용자와의 관계'와 배경을 읽고, 현재 시점 기준 두 사람이 지금까지 실제로 오프라인에서 몇 번 정도 만났을지(meet_count)와 초기 친밀도(affinity, 0~100)를 보수적이고 현실적으로 추정하라.`,
      `- affinity 기준표 (0 = 처음 조우한 사이, 100 = 사귀거나 결혼한 사이):`,
      `  · 0~14: 초면 · 막 처음 만난 사이`,
      `  · 15~29: 얼굴만 알거나 아직 어색하고 거리가 있는 사이`,
      `  · 30~44: 일반 직장 동료·학우·이웃 등 자주 마주치지만 사적으로 아주 가깝지는 않은 아는 사이`,
      `  · 45~59: 사적으로도 편하게 연락하고 어울리는 친한 친구·동료`,
      `  · 60~74: 속마음이나 깊은 고민을 편하게 나누는 매우 친한 사이`,
      `  · 75~89: 특별한 유대·깊은 신뢰·연인 직전 단계`,
      `  · 90~100: 정식 연인·배우자 수준 (is_dating: true)`,
      `- 같은 직장·학교에 다닌다는 이유만으로 친밀도를 60 이상으로 과대평가하지 마라. 명시적 친분 서술이 없다면 낮고 보수적으로 잡는다.`,
      `- is_dating: 페르소나에 이미 정식 연인·배우자로 명시된 경우에만 true, 아니면 false.`,
      `- note: 현재 두 사람의 시작 관계를 한 줄로 요약.`,
      `- 반드시 아래 JSON 객체 하나만 출력하라:`,
      `meet_count는 실제 만남 횟수, affinity는 친밀도, is_dating은 현재 연인 여부, note는 판단 근거다.`,
    ].join("\n");

    const raw = await this.generate(
      [
        {
          role: "system",
          content: "JSON만 정확하게 출력하는 초기 관계 추정기다.",
        },
        { role: "user", content: prompt },
      ],
      { json: true, maxTokens: 160 },
    );

    const parsed = extractJsonObject(raw);
    if (!parsed) return null;

    const meetCount = Math.max(
      0,
      Math.min(500, Math.round(Number(parsed.meet_count ?? 0) || 0)),
    );
    const affinity =
      Math.round(
        Math.max(0, Math.min(100, Number(parsed.affinity ?? 20) || 20)) * 10,
      ) / 10;
    const isDating = parsed.is_dating === true;
    const relation = affinityToUserRelation(affinity, isDating);
    const note =
      typeof parsed.note === "string" && parsed.note.trim()
        ? parsed.note.trim()
        : user.note;
    const nowMin = formatMinute(now);

    this.db
      .prepare(
        `UPDATE people
         SET relation = ?, note = ?, meet_count = ?, affinity = ?, is_dating = ?, dating_since = ?
         WHERE id = ?`,
      )
      .run(
        relation,
        note,
        meetCount,
        affinity,
        Number(isDating),
        isDating ? nowMin : "",
        user.id,
      );

    this.db
      .prepare(
        "INSERT OR REPLACE INTO settings VALUES('user_relation_persona_hash', ?)",
      )
      .run(hash);

    return getUserPerson(this.db);
  }

  /**
   * Initializes character-specific fixed recurring routines (e.g. academies, lectures,
   * part-time shifts, clubs) once based on persona.md's identity, age, and location.
   * May legitimately create 0 routines if the persona has none.
   */
  /**
   * Syncs explicit `비선호` items from persona.md into `persona_details` (and fills 2~3
   * realistic extras if persona.md requests random dislikes). Re-runs when persona.md hash changes.
   */
  async initializePersonaDislikes(now = new Date()): Promise<number> {
    const { content, hash } = getEffectivePersona(this.db, this.personaPath);
    if (!content || !hash) return 0;

    const savedHash = String(
      this.db
        .prepare("SELECT value FROM settings WHERE name='persona_dislikes_hash'")
        .get()?.value ?? "",
    );
    if (savedHash === hash) return 0;

    const charName = this.getCharacterName();
    const personaHead = content.split(/^#\s*Example Dialogues/im)[0].trim().slice(0, 1400);
    const existingDislikes = getPersonaDetails(this.db, 30).filter(
      (d) => d.category === "dislike",
    );

    const prompt = [
      `너는 '${charName}'의 비선호(싫어하는 것) 항목 추출·구성기다.`,
      personaHead,
      existingDislikes.length > 0
        ? `이미 기록된 비선호 항목:\n${existingDislikes.map((d) => `- ${d.key}: ${d.value}`).join("\n")}`
        : "",
      ``,
      `규칙:`,
      `페르소나에 직접 명시된 비선호를 빠짐없이 포함한다. 무작위 보완을 요청한 경우에만 부족한 영역에서 2~3개 추가한다.`,
      `- persona.md의 선호 항목과 모순되는 것은 넣지 마라.`,
      `- 반드시 아래 JSON 객체 하나만 출력하라:`,
      `dislikes 배열의 각 객체에 대상 key와 그 이유 value를 쓴다.`,
    ]
      .filter(Boolean)
      .join("\n");

    const raw = await this.generate(
      [
        {
          role: "system",
          content: "JSON만 정확하게 출력하는 캐릭터 비선호 항목 추출·구성기다.",
        },
        { role: "user", content: prompt },
      ],
      { json: true, maxTokens: 600 },
    );

    const parsed = extractJsonObject(raw);
    const list = Array.isArray(parsed?.dislikes) ? parsed.dislikes : [];
    const changes = list
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
      .slice(0, 6)
      .map((x) => ({
        action: "upsert",
        category: "dislike",
        key: String(x.key ?? "").trim(),
        value: String(x.value ?? "").trim(),
      }))
      .filter((x) => x.key && x.value);

    const applied = applyPersonaDetailChanges(this.db, changes, "life", now);
    if (applied > 0 || existingDislikes.length > 0) {
      this.db
        .prepare("INSERT OR REPLACE INTO settings VALUES('persona_dislikes_hash', ?)")
        .run(hash);
    }
    return applied;
  }

  /**
   * When the user enables `allow_personal_hobbies`, generates 3~4 realistic everyday
   * hobbies & interests tailored to `persona.md` (capped at 4 `hobby_auto` entries)
   * and stores them in `persona_details` so daily plans, scenes, and chat naturally
   * reflect a richer personal life.
   */
  async initializePersonalHobbies(now = new Date()): Promise<number> {
    if (!isPersonalHobbiesEnabled(this.db)) return 0;
    const { content, hash } = getEffectivePersona(this.db, this.personaPath);
    if (!content || !hash) return 0;

    const savedHash = String(
      this.db
        .prepare("SELECT value FROM settings WHERE name='persona_hobbies_hash'")
        .get()?.value ?? "",
    );
    const existingAuto = this.db
      .prepare("SELECT COUNT(*) AS n FROM persona_details WHERE source = 'hobby_auto'")
      .get() as { n: number };
    if (savedHash === hash && Number(existingAuto?.n ?? 0) > 0) return 0;

    const charName = this.getCharacterName();
    const personaHead = content.split(/^#\s*Example Dialogues/im)[0].trim().slice(0, 1400);
    const existingDetails = getPersonaDetails(this.db, 30);

    const prompt = [
      `너는 '${charName}'의 개인적인 일상 취미·관심사 구성기다.`,
      personaHead,
      existingDetails.length > 0
        ? `이미 기록된 취향·비선호·디테일:\n${existingDetails.map((d) => `- [${d.category}] ${d.key}: ${d.value}`).join("\n")}`
        : "",
      ``,
      `규칙:`,
      `- 보통 사람이 일상에서 자연스럽게 가지는 수준으로, persona.md에 직접 적히지 않은 개인적인 취미·관심사를 정확히 3~4개만 설계하라.`,
      `- 페르소나의 나이·성격·생활 환경·거주 지역에 자연스럽게 어울리는 현실적인 취미·관심사(음악·영상·독서·요리/디저트·산책·운동·게임·수집·창작·관심 분야 등)로 다양하게 고르되, 이미 persona.md나 기존 항목에 적힌 것과 중복되지 않게 하라.`,
      `- [dislike] 비선호 항목이나 페르소나 성격과 모순되는 취미는 절대 넣지 마라.`,
      `- 반드시 아래 JSON 객체 하나만 출력하라:`,
      `{"hobbies": [{"key": "취미 또는 관심사 이름", "value": "어떻게 즐기는지·왜 좋아하는지 한 줄 설명"}]}`,
    ]
      .filter(Boolean)
      .join("\n");

    const raw = await this.generate(
      [
        {
          role: "system",
          content: "JSON만 정확하게 출력하는 캐릭터 개인 취미·관심사 설계기다.",
        },
        { role: "user", content: prompt },
      ],
      { json: true, maxTokens: 700 },
    );

    const parsed = extractJsonObject(raw);
    const list = Array.isArray(parsed?.hobbies) ? parsed.hobbies : [];
    const changes = list
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
      .slice(0, 4)
      .map((x) => ({
        action: "upsert",
        category: "like",
        key: String(x.key ?? "").trim(),
        value: String(x.value ?? "").trim(),
      }))
      .filter((x) => x.key && x.value);

    if (changes.length > 0) {
      this.db.prepare("DELETE FROM persona_details WHERE source = 'hobby_auto'").run();
      const applied = applyPersonaDetailChanges(this.db, changes, "hobby_auto", now);
      if (applied > 0) {
        this.db
          .prepare("INSERT OR REPLACE INTO settings VALUES('persona_hobbies_hash', ?)")
          .run(hash);
      }
      return applied;
    }
    return 0;
  }

  /**
   * Extracts or realistically infers the character's physical profile (height_cm, weight_kg, build)
   * from persona.md, computes stride_cm & walk_speed_kmh, and updates all route walk_min values.
   * Re-runs automatically whenever persona.md's hash changes.
   */
  /**
   * Delegates extraction of character name, full name, living location, gender, emoji rule,
   * and user name from `persona.md` + `user.md` to the AI and persists a single unified
   * `PersonaMetaRecord` in `settings.persona_meta`.
   */
  async syncPersonaMeta(): Promise<PersonaMetaRecord | null> {
    const persona = readPersonaFile(this.personaPath);
    const userDoc = readMarkdownFile(this.userProfilePath);
    const combinedHash = persona.hash
      ? `${persona.hash}:${userDoc.hash}`
      : `empty:${userDoc.hash}`;
    const existing = getPersonaMeta(this.db);
    if (existing && existing.hash === combinedHash && existing.character_name) {
      syncUserPersonName(this.db, existing.user_name);
      return existing;
    }

    // When persona.md is completely empty, delegate full random persona generation to AI
    // (only the name is hardcoded to "하루").
    if (!persona.content) {
      let randomPersona = getRandomPersonaContent(this.db);
      let randomGender: "female" | "male" | "other" = "other";
      let randomLocation = "";
      if (!randomPersona) {
        const userText = readUserProfile(this.userProfilePath).slice(0, 600);
        const genPrompt = [
          `페르소나 문서(persona.md)가 완전히 비어 있다. 이름은 반드시 '하루'로 고정하고, 나머지 모든 설정(나이, 성별, 직업/신분, 거주 국가·도시, 성격, 말투, 대인 태도, 취미/선호/비선호, 사용자와의 시작 관계)은 AI가 자유롭고 매력적으로 랜덤 생성하라.`,
          userText ? `참고할 사용자 정보(user.md):\n${userText}` : "",
          ``,
          `반드시 아래 JSON 객체 하나만 출력하라:`,
          `persona_markdown에는 인적 사항·성격·행동·말투를 설명하는 마크다운을 작성한다. 대사 견본은 쓰지 않는다. identity, personality, attitude, character_location, character_gender(female/male/other), user_name도 반환한다. 사용자 이름은 작성된 경우만 채운다.`,
        ]
          .filter(Boolean)
          .join("\n");
        try {
          const genRaw = await this.generate(
            [
              {
                role: "system",
                content: "JSON만 정확하게 출력하는 랜덤 페르소나 생성기다.",
              },
              { role: "user", content: genPrompt },
            ],
            { json: true, maxTokens: 900 },
          );
          const genParsed = extractJsonObject(genRaw);
          if (genParsed) {
            randomPersona = String(genParsed.persona_markdown ?? "").trim();
            if (randomPersona) {
              saveRandomPersonaContent(this.db, randomPersona);
            }
            const idStr = String(genParsed.identity ?? "").trim();
            const persStr = String(genParsed.personality ?? "").trim();
            const attStr = String(genParsed.attitude ?? "").trim();
            if (idStr) {
              this.db.prepare("INSERT OR REPLACE INTO settings VALUES('identity', ?)").run(idStr);
            }
            if (persStr) {
              this.db.prepare("INSERT OR REPLACE INTO settings VALUES('personality', ?)").run(persStr);
            }
            if (attStr) {
              this.db.prepare("INSERT OR REPLACE INTO settings VALUES('attitude', ?)").run(attStr);
            }
            randomLocation = String(genParsed.character_location ?? "").trim();
            const gVal = String(genParsed.character_gender ?? "").toLowerCase();
            if (gVal === "female" || gVal === "male") randomGender = gVal;
            const uName = String(genParsed.user_name ?? "").trim();
            const rec: PersonaMetaRecord = {
              character_name: "하루",
              character_full_name: "하루",
              character_location: randomLocation,
              character_gender: randomGender,
              forbid_emoji: false,
              user_name: uName,
              hash: combinedHash,
            };
            savePersonaMeta(this.db, rec);
            syncUserPersonName(this.db, uName);
            return rec;
          }
        } catch {
          // fall through to minimal record with "하루"
        }
      }
      const fallbackRec: PersonaMetaRecord = {
        character_name: "하루",
        character_full_name: "하루",
        character_location: existing?.character_location ?? "",
        character_gender: existing?.character_gender ?? "other",
        forbid_emoji: false,
        user_name: existing?.user_name ?? "",
        hash: combinedHash,
      };
      savePersonaMeta(this.db, fallbackRec);
      return fallbackRec;
    }

    const personaHead = persona.content
      .split(/^#\s*Example Dialogues/im)[0]
      .trim()
      .slice(0, 1600);
    const userText = readUserProfile(this.userProfilePath).slice(0, 800);

    const prompt = [
      `아래 persona.md와 user.md 문서에서 핵심 식별 정보를 정확히 추출해 단일 JSON 객체로 반환하라.`,
      `=== persona.md ===\n${personaHead}`,
      userText ? `=== user.md ===\n${userText}` : `=== user.md ===\n(미입력)`,
      ``,
      `엄격 추출 규칙:`,
      `- character_full_name: persona.md에 기재된 캐릭터의 원래 전체 이름.`,
      `- character_name: 앱 화면과 일상에서 캐릭터를 자연스럽게 부를 이름(호칭용 이름).`,
      `  - 이름에 띄어쓰기가 있거나 성+이름 구조인 경우, 해당 언어·문화권의 성명 순서(예: 한국·동아시아는 '성 이름', 영어권·서구권은 '이름 성')를 스스로 판단해 성(family name/surname)은 떼고 그 문화권에서 실제로 부르는 이름(given name/first name)만 남겨라.`,
      `  - 성 없이 단일 이름·예명·닉네임만 적혀 있는 경우에만 전체 표기를 그대로 유지하라.`,
      `- character_location: 캐릭터가 거주·생활하는 국가·도시·지역 (없으면 user.md 참고, 둘 다 없으면 "").`,
      `- character_gender: "female" | "male" | "other"`,
      `- forbid_emoji: persona.md의 금지 표현·규칙에서 이모티콘/이모지 사용을 금지했으면 true, 아니면 false.`,
      `user_name은 사용자가 작성한 전체 이름이며 미기재 시 빈 문자열이다.`,
      `- 반드시 아래 JSON 객체 하나만 출력하라:`,
      `character_full_name, character_name, character_location, character_gender, forbid_emoji, user_name을 위 기준에 따라 반환한다.`,
    ].join("\n");

    const raw = await this.generate(
      [
        {
          role: "system",
          content: "문서에서 이름·지역·메타데이터만 정확히 추출하는 JSON 분석기다.",
        },
        { role: "user", content: prompt },
      ],
      { json: true, maxTokens: 320 },
    );

    const parsed = extractJsonObject(raw);
    if (!parsed) return existing;

    const explicitName = /^- 표시 이름:[ \t]*(.+)$/m.exec(persona.content)?.[1].trim();
    const givenName = /^- 이름:[ \t]*\{([^}\n]+)\}[ \t]*$/m.exec(persona.content)?.[1].trim();
    const fullName = explicitName || givenName || String(parsed.character_full_name ?? "").trim();
    const dispName =
      explicitName || String(parsed.character_name ?? "").trim() || fullName || "캐릭터";
    const loc = String(parsed.character_location ?? "").trim();
    const gRaw = String(parsed.character_gender ?? "").toLowerCase();
    const gender: "female" | "male" | "other" =
      gRaw === "female" || gRaw === "male" ? gRaw : "other";
    const forbidEmoji = parsed.forbid_emoji === true;
    const userName = String(parsed.user_name ?? "").trim();

    const record: PersonaMetaRecord = {
      character_name: dispName,
      character_full_name: fullName || dispName,
      character_location: loc,
      character_gender: gender,
      forbid_emoji: forbidEmoji,
      user_name: userName,
      hash: combinedHash,
    };
    savePersonaMeta(this.db, record);
    syncUserPersonName(this.db, userName);
    return record;
  }

  /**
   * Delegates initial family member generation to the AI once based on `persona.md`
   * and the demographic/cultural characteristics of the character's country:
   * - Unless `persona.md` specifies otherwise (orphan, single parent, estranged, living alone without family contact, etc.),
   *   both parents are assumed present, plus AI-judged presence & count of siblings (not excessive, culturally realistic).
   * - Initial family affinity is decided per member by AI around baseline 60 (capped at 80, never hardcoded).
   */
  async initializeFamilyMembers(now = new Date()): Promise<PersonRecord[]> {
    const done = String(
      this.db
        .prepare("SELECT value FROM settings WHERE name='family_initialized'")
        .get()?.value ?? "",
    );
    if (done === "1") return getPeople(this.db, 30);

    const { content } = getEffectivePersona(this.db, this.personaPath);
    if (!content) return getPeople(this.db, 30);

    const charName = this.getCharacterName();
    const charLocation = this.getCharacterLocation();
    const personaHead = content
      .split(/^#\s*Example Dialogues/im)[0]
      .trim()
      .slice(0, 1400);

    const prompt = [
      `너는 '${charName}'의 초기 가족 구성원 설계기다.`,
      personaHead,
      charLocation ? `거주 국가·지역: ${charLocation}` : "",
      ``,
      `엄격 설계 규칙:`,
      `- persona.md에 가족에 대한 특별한 설정(한부모, 사별, 절연, 고아, 기혼 배우자 등)이 명시되어 있으면 그 설정을 최우선으로 따른다.`,
      `- persona.md에 가족에 대한 특별한 언급이 없다면 **기본적으로 부모님(어머니, 아버지)은 모두 계신 것으로 처리**하고, 이에 더해 **형제자매 유무와 몇 명인지**까지 캐릭터의 나이·배경 및 **사는 국가의 가구·출산 특성**을 반영해 과하지 않고 현실적으로 판단해 구성하라 (외동일 수도 있고 형제자매가 있을 수도 있음).`,
      `- 각 가족 구성원마다 식별용 이름(name, 문화권에 어울리는 실명 또는 가족 호칭), 캐릭터가 평소 부르는 호칭(call_name), 가족 내 역할(role), 성별(gender), 성격(personality), 말투(speech_style), 관계 메모(note), 그리고 **초기 친밀도(initial_affinity: 기본 시작 기준 60, 평소 사이가 각별하거나 서먹한 정도에 따라 20~80 사이에서 AI가 판단)**를 설정하라.`,
      `- 반드시 아래 JSON 객체 하나만 출력하라:`,
      `family 배열에 위 필드들을 담는다. 각 인물은 문화권의 작명 관습과 가족 관계에 맞는 고유한 이름을 짓고, 근거 없이 기존 이름의 한 음절만 바꿔 복제하지 않는다. call_name은 이 사람을 직접 부를 때 쓰는 호칭이다.`,
    ]
      .filter(Boolean)
      .join("\n");

    const raw = await this.generate(
      [
        {
          role: "system",
          content: "JSON만 정확하게 출력하는 캐릭터 가족 구성 설계기다.",
        },
        { role: "user", content: prompt },
      ],
      { json: true, maxTokens: 1024 },
    );

    const parsed = extractJsonObject(raw);
    const arr = Array.isArray(parsed?.family) ? parsed.family : [];
    const occurredAt = formatMinute(now);
    const normalized = arr
      .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"))
      .slice(0, 8)
      .map((rec) => {
        const initAff = Number(rec.initial_affinity);
        return {
          name: String(rec.name ?? "").trim(),
          call_name: String(rec.call_name ?? "").trim(),
          role: String(rec.role ?? "가족").trim() || "가족",
          gender: String(rec.gender ?? "").trim(),
          personality: String(rec.personality ?? "").trim(),
          speech_style: String(rec.speech_style ?? "").trim(),
          relation: "family" as RelationType,
          note: String(rec.note ?? "").trim(),
          initial_affinity: Number.isFinite(initAff) ? initAff : 60,
          is_recurring_named_person: true,
          is_user: false,
        };
      })
      .filter((m) => m.name.length > 0);

    if (normalized.length > 0 || parsed?.family !== undefined) {
      upsertPeople(this.db, normalized, occurredAt);
      this.db
        .prepare(
          "INSERT OR REPLACE INTO settings(name, value) VALUES('family_initialized', '1')",
        )
        .run();
    }
    return getPeople(this.db, 30);
  }

  async syncPersonaBody(now = new Date()): Promise<PersonaBodyRecord | null> {
    const { content, hash } = getEffectivePersona(this.db, this.personaPath);
    if (!content || !hash) return getPersonaBody(this.db);

    const existing = getPersonaBody(this.db);
    if (existing && existing.persona_hash === hash) return existing;

    const charName = this.getCharacterName();
    const meta = getPersonaMeta(this.db);
    const personaHead = content.split(/^#\s*Example Dialogues/im)[0].trim().slice(0, 1200);

    const prompt = [
      `너는 '${charName}'의 신체·체형 정보 분석 및 추론기다.`,
      personaHead,
      ``,
      `규칙:`,
      `- 위 persona.md에서 키(height_cm), 몸무게(weight_kg), 체형(build), 성별(gender: "female" | "male" | "other") 정보를 찾아 추출하라.`,
      `- 만약 일부(또는 전부)가 명시되어 있지 않다면, 명시된 정보(나이, 성별, 생활 지역, 키, 체형 묘사 등)를 바탕으로 의학·현실적으로 가장 자연스러운 수치를 추론해 채워라.`,
      `- stride_factor: 체형·활동성에 따른 보폭 계수 (0.95 ~ 1.05 사이 실수, 평균 체형은 1.0).`,
      `- build는 체형 특징을 자연스러운 한국어 한 구절로 정리하라.`,
      `inferred_fields에는 직접 기재되지 않아 추론한 항목의 한국어 필드명만 담는다.`,
      `- 반드시 아래 JSON 객체 하나만 출력하라:`,
      `gender, height_cm, weight_kg, build, stride_factor, inferred_fields를 위 기준에 따라 반환한다.`,
    ].join("\n");

    const raw = await this.generate(
      [
        {
          role: "system",
          content: "JSON만 정확하게 출력하는 캐릭터 신체·체형 추론기다.",
        },
        { role: "user", content: prompt },
      ],
      { json: true, maxTokens: 320 },
    );

    const parsed = extractJsonObject(raw);
    const hRaw = Number(parsed?.height_cm);
    const wRaw = Number(parsed?.weight_kg);
    const sfRaw = Number(parsed?.stride_factor);
    const gParsed = String(parsed?.gender ?? "").toLowerCase();
    const gender: "female" | "male" | "other" =
      gParsed === "female" || gParsed === "male"
        ? gParsed
        : meta?.character_gender ?? "other";
    const height_cm =
      Number.isFinite(hRaw) && hRaw >= 120 && hRaw <= 220
        ? Math.round(hRaw * 10) / 10
        : 162;
    const weight_kg =
      Number.isFinite(wRaw) && wRaw >= 30 && wRaw <= 160
        ? Math.round(wRaw * 10) / 10
        : Math.round(((height_cm / 100) ** 2) * 19.5 * 10) / 10;
    const build =
      typeof parsed?.build === "string" && parsed.build.trim()
        ? parsed.build.trim()
        : "보통 체형";
    const strideFactor =
      Number.isFinite(sfRaw) && sfRaw >= 0.9 && sfRaw <= 1.1 ? sfRaw : 1.0;
    const inferred_fields = Array.isArray(parsed?.inferred_fields)
      ? parsed.inferred_fields.map((v) => String(v ?? "").trim()).filter(Boolean)
      : [];

    const { stride_cm, walk_speed_kmh } = computeStrideAndWalkSpeed(
      height_cm,
      strideFactor,
      gender,
    );

    return savePersonaBody(
      this.db,
      {
        persona_hash: hash,
        height_cm,
        weight_kg,
        build,
        stride_cm,
        walk_speed_kmh,
        inferred_fields,
      },
      now,
    );
  }

  /**
   * Initializes the character's virtual living map (`places` + `place_routes`) once
   * based on persona.md, living location, and active fixed routines.
   */
  async initializeWorldMap(now = new Date()): Promise<WorldMapState> {
    const done = String(
      this.db
        .prepare("SELECT value FROM settings WHERE name='world_map_initialized'")
        .get()?.value ?? "",
    );
    if (done === "1") return getWorldMap(this.db);

    const { content } = getEffectivePersona(this.db, this.personaPath);
    if (!content) return getWorldMap(this.db);

    const charName = this.getCharacterName();
    const charLocation = this.getCharacterLocation();
    const routines = getActiveFixedRoutines(this.db, formatDay(now));
    const personaHead = content.split(/^#\s*Example Dialogues/im)[0].trim().slice(0, 900);

    const prompt = [
      `너는 '${charName}'의 생활권 가상 지도(장소·거리·이동수단) 초기 설계기다.`,
      personaHead,
      charLocation ? `생활 지역: ${charLocation}` : "",
      routines.length
        ? `현재 루틴 장소:\n${routines.map((r) => `- ${r.name} (${r.category}): ${r.detail}`).join("\n")}`
        : "",
      ``,
      `규칙:`,
      `- ${charName}의 페르소나·직업·생활권·루틴에 어울리는 핵심 장소 5~8곳(거주지, 주요 활동지, 루틴 장소, 자주 들르는 일상 공간 등)과 주요 구간별 이동 정보(routes)를 설계하라.`,
      `- 장소명은 해당 지역·동네에 실제로 있을 법한 평범하고 자연스러운 이름(예: 자취방/집, 동네 카페, 인근 공원, 역/정류장, 편의점, 서점 등)으로 지어라. 캐릭터의 직업·취미·이름을 억지로 끼워 맞춘 작위적·테마파크식 작명(예: '기획자의 숨결', '아케이드 존', '○○의 자취방' 등)은 절대 쓰지 마라.`,
      `- 가상의 공간이므로 절대적인 실제 지도 좌표를 맞출 필요는 없으나, 실제 존재하는 건물·랜드마크(is_real_landmark: true)를 선택할 때는 실제 거리를 어느 정도 현실적으로 지켜라.`,
      `각 경로에 distance_km(소수점 한 자리), walk_min(1km당 약 13~15분), transit_min(도보 전용이면 0), transit_detail(지역에 맞는 이동 방식)을 작성한다.`,
      `- 도보 30분 이상 걸리는 구간이나 교통수단 이용이 자연스러운 구간에는 반드시 현실적인 transit_min과 transit_detail(대중교통 노선/환승, 자가용, 자전거 등)을 채워라.`,
      `- 반드시 아래 JSON 객체 하나만 출력하라:`,
      `places 배열은 name, category, is_real_landmark, note로 구성한다. routes 배열은 from_place, to_place와 위 경로 필드를 담고 두 지점은 등록된 장소명과 일치해야 한다.`,
    ]
      .filter(Boolean)
      .join("\n");

    const raw = await this.generate(
      [
        {
          role: "system",
          content: "JSON만 정확하게 출력하는 생활권 가상 지도 설계기다.",
        },
        { role: "user", content: prompt },
      ],
      { json: true, maxTokens: 2048 },
    );

    const parsed = extractJsonObject(raw);
    let applied = 0;
    if (parsed) {
      applied = applyWorldMapUpdates(
        this.db,
        {
          places: Array.isArray(parsed.places)
            ? (parsed.places as Parameters<typeof applyWorldMapUpdates>[1]["places"])
            : [],
          routes: Array.isArray(parsed.routes)
            ? (parsed.routes as Parameters<typeof applyWorldMapUpdates>[1]["routes"])
            : [],
        },
        now,
      );
    }

    if (applied > 0) {
      this.db
        .prepare("INSERT OR REPLACE INTO settings VALUES('world_map_initialized', '1')")
        .run();
    }
    return getWorldMap(this.db);
  }

  async initializeFixedRoutines(now = new Date()): Promise<FixedRoutineRecord[]> {
    const done = String(
      this.db
        .prepare("SELECT value FROM settings WHERE name='fixed_routines_initialized'")
        .get()?.value ?? "",
    );
    if (done === "1") return getActiveFixedRoutines(this.db, formatDay(now));

    const { content } = getEffectivePersona(this.db, this.personaPath);
    if (!content) return [];

    const charName = this.getCharacterName();
    const charLocation = this.getCharacterLocation();
    const today = formatDay(now);
    const personaHead = content.split(/^#\s*Example Dialogues/im)[0].trim().slice(0, 900);

    const prompt = [
      `너는 '${charName}'의 현재 진행 중인 루틴(fixed_routines) 초기 구성기다.`,
      personaHead,
      charLocation ? `생활 위치 참고: ${charLocation}` : "",
      `기준 날짜: ${today}`,
      ``,
      `규칙:`,
      `나이·신분·지역과 생활환경상 정기적으로 반복될 활동이 있다면 0~4개 정한다. 학교 정규수업·대학 강의와 시험은 별도 학사 시간표가 관리하므로 여기에 생성하지 않는다.`,
      `- **persona.md 조건 엄수 (왜곡 절대 금지)**: persona.md에 특정 요일·시간대·장소·행동 조건이 명시되어 있다면, 그 시간대와 조건을 임의로 바꾸거나 정반대로 왜곡하지 말고 반드시 원문 그대로 정확히 지켜라.`,
      `- 반드시 루틴이 있어야 하는 것은 아니며, 설정상 자유로운 생활이면 빈 배열 []을 반환해도 된다.`,
      `각 항목에 name, category, detail, days(한국어 요일 한 글자의 배열), start_time과 end_time(HH:MM), duration_weeks(장기·무기한이면 0), can_reply, busy_reason, note, importance(high 꼭 할 루틴 / normal 일반 루틴 / low 사유가 있으면 건너뛸 수 있는 루틴)를 적는다.`,
      `- 여러 루틴이 있을 때 같은 요일에 시간이 절대 겹치지 않도록 구성하라.`,
      `- 반드시 아래 JSON 객체 하나만 출력하라:`,
      `최상위 routines 배열에 결정한 항목만 담는다.`,
    ]
      .filter(Boolean)
      .join("\n");

    const raw = await this.generate(
      [
        {
          role: "system",
          content: "JSON만 정확하게 출력하는 루틴 구성기다.",
        },
        { role: "user", content: prompt },
      ],
      { json: true, maxTokens: 1600 },
    );

    const parsed = extractJsonObject(raw);
    const list = Array.isArray(parsed?.routines) ? parsed.routines : [];
    const created: FixedRoutineRecord[] = [];

    for (const item of list.slice(0, 5)) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const durWeeks = Number(rec.duration_weeks ?? 0);
      let endDay = "";
      if (Number.isFinite(durWeeks) && durWeeks >= 1 && durWeeks <= 104) {
        const endDate = new Date(
          now.getTime() + durWeeks * 7 * 24 * 60 * 60 * 1000,
        );
        endDay = formatDay(endDate);
      }
      const added = addFixedRoutine(
        this.db,
        {
          name: String(rec.name ?? ""),
          category: String(rec.category ?? "일과"),
          detail: String(rec.detail ?? ""),
          days: Array.isArray(rec.days) ? rec.days.map(String) : [],
          start_time: String(rec.start_time ?? ""),
          end_time: String(rec.end_time ?? ""),
          can_reply: rec.can_reply === true,
          busy_reason: String(rec.busy_reason ?? ""),
          start_day: today,
          end_day: endDay,
          note: String(rec.note ?? ""),
          importance: routineImportance(rec.importance),
        },
        now,
      );
      if (added) created.push(added);
    }

    this.db
      .prepare(
        "INSERT OR REPLACE INTO settings VALUES('fixed_routines_initialized', '1')",
      )
      .run();

    // If today's plan already exists, splice any newly created routine that applies today
    const todayPlan = getDailyPlan(this.db, today);
    const todayWeekday = WEEKDAYS[now.getDay()];
    if (todayPlan && todayPlan.blocks.length > 0 && created.length > 0) {
      let updatedBlocks = todayPlan.blocks;
      let changed = false;
      for (const r of created) {
        if (!r.days.includes(todayWeekday)) continue;
        updatedBlocks = mergeFlexibleAdjustment(updatedBlocks, {
          start: r.start_time,
          end: r.end_time,
          title: r.name,
          detail: r.detail || r.name,
          can_reply: r.can_reply,
          busy_reason: r.busy_reason,
          is_routine: true,
          routine_importance: r.importance,
          rigidity: r.importance === "high" ? "social" : "personal_flex",
        });
        changed = true;
      }
      if (changed) {
        this.db
          .prepare("UPDATE daily_plan SET plan_json = ? WHERE day = ?")
          .run(JSON.stringify(updatedBlocks), today);
      }
    }

    return created;
  }

  /**
   * Summarizes a completed user-character chat session into a concise `life_log` entry
   * once the chat becomes idle, tracking `settings.last_logged_chat_rowid` to avoid duplicates.
   */
  async summarizeChatSessionToLifeLog(
    _now = new Date(),
  ): Promise<LifeLogEntry | null> {
    const lastLoggedRowId = Number(
      this.db
        .prepare("SELECT value FROM settings WHERE name='last_logged_chat_rowid'")
        .get()?.value ?? 0,
    );
    const rows = this.db
      .prepare(
        `SELECT rowid AS id, t, role, body, in_encounter
         FROM chat
         WHERE rowid > ?
         ORDER BY rowid ASC
         LIMIT 40`,
      )
      .all(lastLoggedRowId) as Array<{
      id: number;
      t: number;
      role: string;
      body: string;
      in_encounter?: number;
    }>;

    if (rows.length < 2) return null;
    const hasUser = rows.some((r) => r.role === "user");
    const lastRow = rows[rows.length - 1];
    if (!hasUser || lastRow.role !== "assistant") return null;

    const charName = this.getCharacterName();
    const userPerson = getUserPerson(this.db);
    const anyInEncounter = rows.some((r) => Number(r.in_encounter) === 1);
    const endedAtDate = new Date(Number(lastRow.t) * 1000);
    const occurredAt = formatMinute(endedAtDate);
    const day = formatDay(endedAtDate);
    const period = getPeriod(endedAtDate);

    const transcript = rows
      .map((r) => {
        const who = r.role === "user" ? userPerson.name : charName;
        const stamp = formatMinute(new Date(Number(r.t) * 1000)).slice(11);
        return `- [${stamp}] ${who}: ${r.body}`;
      })
      .join("\n");

    const prompt = [
      `너는 '${charName}'의 일상 기록 요약기다.`,
      `방금 끝난 ${userPerson.name}와의 ${anyInEncounter ? "직접 대면 대화" : "스마트폰 채팅 대화"}를 일상 기록(life_log) 한 건으로 간결하게 요약하라.`,
      `대화 시각: ${occurredAt} (${PERIOD_LABELS[period]})`,
      `대화 내용:\n${transcript}`,
      ``,
      `규칙:`,
      `activity는 이번 상호작용의 고유한 내용을 담은 15자 내외 제목이다.`,
      `- scene: 대화를 끝낸 뒤 ${charName}의 시점에서 어떤 얘기를 나눴고 어떤 기분이 남았는지 2~4문장으로 자연스럽게 요약하라.`,
      `- detail: 핵심 대화 내용 1~2문장 요약.`,
      `- mood: 대화를 마친 뒤의 기분 한 단어 또는 짧은 표현.`,
      `- intensity: 1~10 정수 (보수적 판정: 평범한 잡담 1~3, 꽤 인상적인 대화 4~5, 매우 특별한 사건만 6+).`,
      `- keywords: 핵심 단어 2~3개.`,
      `- 반드시 아래 JSON 객체 하나만 출력하라:`,
      `activity, scene, detail, mood, intensity, keywords를 반환한다.`,
    ].join("\n");

    let activity = anyInEncounter
      ? `${userPerson.name}와 나눈 대화`
      : `${userPerson.name}와 나눈 톡`;
    let scene = "";
    let detail = "";
    let mood = "평온함";
    let intensity = 2;
    let keywords: string[] = [userPerson.name];

    try {
      const raw = await this.generate(
        [
          {
            role: "system",
            content: "JSON만 정확하게 출력하는 채팅 세션 일상 기록 요약기다.",
          },
          { role: "user", content: prompt },
        ],
        { json: true, maxTokens: 520 },
      );
      const parsed = extractJsonObject(raw);
      if (typeof parsed?.activity === "string" && parsed.activity.trim()) {
        activity = parsed.activity.trim();
      }
      if (typeof parsed?.scene === "string" && parsed.scene.trim()) {
        scene = parsed.scene.trim();
      }
      if (typeof parsed?.detail === "string" && parsed.detail.trim()) {
        detail = parsed.detail.trim();
      }
      if (typeof parsed?.mood === "string" && parsed.mood.trim()) {
        mood = parsed.mood.trim();
      }
      if (parsed?.intensity !== undefined) {
        intensity = clampIntensity(parsed.intensity);
      }
      const kws = normalizeKeywords(parsed?.keywords);
      if (kws.length > 0) keywords = kws;
    } catch {
      detail = `${userPerson.name}와 ${rows.length}턴에 걸쳐 대화를 나눴다.`;
      scene = detail;
    }

    if (!detail) detail = scene.slice(0, 140) || `${userPerson.name}와 대화를 나눴다.`;
    if (!scene) scene = detail;

    const peopleSnapshot: ScenePerson[] = [
      {
        name: userPerson.name,
        role: anyInEncounter ? "직접 만남" : "채팅",
        relation: userPerson.relation,
      },
    ];

    const res = this.db
      .prepare(
        `INSERT INTO life_log(day, period, occurred_at, activity, detail, scene, scene_stage, next_delay_minutes, people_json, mood, intensity, keywords, archived)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`,
      )
      .run(
        day,
        period,
        occurredAt,
        activity,
        detail,
        scene,
        "대화 마무리 후 일상으로 복귀",
        12,
        JSON.stringify(peopleSnapshot),
        mood,
        intensity,
        JSON.stringify(keywords),
      );

    this.db
      .prepare(
        "INSERT OR REPLACE INTO settings VALUES('last_logged_chat_rowid', ?)",
      )
      .run(String(lastRow.id));

    return {
      id: Number(res.lastInsertRowid),
      day,
      period,
      occurred_at: occurredAt,
      activity,
      detail,
      scene,
      scene_stage: "대화 마무리 후 일상으로 복귀",
      next_delay_minutes: 12,
      people: peopleSnapshot,
      mood,
      intensity,
      keywords,
      archived: 0,
    };
  }

  periodEventPrompt(
    profile: HaruProfile,
    chatContext: ActiveChatContext,
    now: Date,
  ): { system: string; user: string } {
    const day = formatDay(now);
    const period = getPeriod(now);
    const occurredAt = formatMinute(now);
    const plan = getDailyPlan(this.db, day);
    const currentBlock = getCurrentBlock(plan, now);
    const nextBlock = getNextBlock(plan, now);
    const todayLogs = getTodayLifeLogs(this.db, day).slice(-4);
    const knownPeople = getPeople(this.db, 30);

    const currentSubBlock = getCurrentSubBlock(currentBlock, now);
    const activeBlock = currentSubBlock ?? currentBlock;
    const canReplyNow = activeBlock ? activeBlock.can_reply : true;
    const sleepingNow = isSleepBlock(currentBlock);
    // If fatigue debuff is active and character enters tonight's sleep earlier to recover (>= 20:00), clear debuff
    let currentFatigue = getSleepFatigueState(this.db);
    if (currentFatigue?.active && sleepingNow && now.getHours() >= 20) {
      const targetMin = parseClockMinutes(currentFatigue.target_early_bedtime);
      const nowMin = now.getHours() * 60 + now.getMinutes();
      if (targetMin < 0 || nowMin <= targetMin + 45) {
        currentFatigue = null;
      }
    }
    const { remaining: remainingMin, maxDelay: maxDelayMinutes } = sceneWindow(plan, now);
    const remainingMinText =
      remainingMin > 0 ? ` (이 일정 종료까지 약 ${remainingMin}분 남음)` : "";

    // When sleeping/napping or just waking up, provide memory snippets so dreams can weave daily events + memories
    let memorySnippetsText = "";
    if (sleepingNow || (nextBlock && isSleepBlock(nextBlock)) || remainingMin <= 25) {
      try {
        const memRows = this.db
          .prepare(
            "SELECT source, time_display, summary, keywords, mood, decay_stage, is_core FROM memories ORDER BY RANDOM() LIMIT 4",
          )
          .all() as Array<{
          source: string;
          time_display: string;
          summary: string;
          keywords: string;
          mood: string;
          decay_stage: number;
          is_core: number;
        }>;
        if (memRows.length > 0) {
          memorySnippetsText =
            "기억 저장소의 기억 조각들 (꿈을 꿀 경우 일과와 뒤얽혀 등장할 수 있음 · 풍화된 기억은 남은 단편 수준으로만 반영):\n" +
            memRows
              .map((m) => {
                const st = Number(m.is_core) === 1 ? 0 : Math.max(0, Math.min(4, Number(m.decay_stage ?? 0)));
                let kws: string[] = [];
                try {
                  const p = JSON.parse(m.keywords || "[]");
                  if (Array.isArray(p)) kws = p.map((v) => String(v)).filter(Boolean);
                } catch {
                  kws = [];
                }
                const text =
                  st === 0
                    ? m.summary
                    : st === 1
                      ? scrubBackstoryFineDetails(m.summary)
                      : st === 2
                        ? (splitBackstorySentences(scrubBackstoryFineDetails(m.summary))[0] ?? m.summary).slice(0, 85)
                        : st === 3
                          ? (splitBackstorySentences(scrubBackstoryFineDetails(m.summary))[0] ?? m.summary).slice(0, 42) + "…"
                          : kws.length > 0
                            ? `단편 잔상 (${kws.slice(0, 2).join(" · ")})`
                            : "희미한 잔상";
                return `- [${m.time_display}] ${text}${m.mood ? ` (감정: ${m.mood})` : ""}`;
              })
              .join("\n");
        }
      } catch {
        // memories table may not exist yet in standalone tests
      }
    }

    const scheduleBlockText = currentBlock
      ? [
          `현재 타임테이블 일정: [${currentBlock.start}~${currentBlock.end}] ${currentBlock.title} — ${currentBlock.detail}`,
          currentSubBlock
            ? `현재 세부 일정: [${currentSubBlock.start}~${currentSubBlock.end}] ${currentSubBlock.title}${currentSubBlock.detail ? ` — ${currentSubBlock.detail}` : ""}`
            : "",
          `장면 기준: ${activeBlock?.title}${remainingMinText}. 현재 장소: ${currentSubBlock?.location || currentBlock.location || "미기재"}. 다음 일정의 활동·장소를 미리 서술하지 않는다.`,
          `답장 가능 여부: ${canReplyNow ? "가능" : `불가 (${activeBlock?.busy_reason || activeBlock?.title || "바쁨"})`}`,
          nextBlock
            ? `다음 예정 일정: [${nextBlock.start}~${nextBlock.end}] ${nextBlock.title} — ${nextBlock.detail}`
            : "다음 예정 일정: 오늘의 마지막 일정",
        ]
          .filter(Boolean)
          .join("\n")
      : plan
        ? `오늘의 테마: ${plan.theme}`
        : "오늘의 계획: 자유롭게 보내기";

    const charName = this.getCharacterName();
    // Only inject chat context when the user is actively chatting RIGHT NOW.
    // Feeding hours-old chat messages into every solo/school/work scene causes unrealistic user obsession.
    const chatBlock =
      chatContext.active && canReplyNow
        ? [
            `[중요: 지금 사용자와 실시간으로 채팅 대화 중!]`,
            `${charName}은(는) 현재 일상을 보내는 와중에 스마트폰으로 사용자와 방금 아래 대화를 나누고 있다:`,
            chatContext.messages.join("\n"),
            `현재 활동에 실제 대화가 준 영향만 장면에 반영하라.`, 
          ].join("\n")
        : "";

    // During independent daily scenes (not actively chatting, not in encounter, not in a promise block),
    // keep the people list focused on non-user daily contacts (family, classmates, coworkers, friends).
    const scenePeopleList =
      chatContext.active || currentBlock?.from_promise
        ? knownPeople
        : knownPeople.filter((p) => !p.is_user || p.in_encounter);

    const sceneGuide = this.readAgentGuideSection("scene");
    const isObligatoryActivity =
      currentBlock?.rigidity === "hard_fixed" ||
      currentBlock?.rigidity === "social" ||
      Boolean(currentBlock?.is_fixed);
    const userInEncounter = knownPeople.some((p) => p.is_user && p.in_encounter);
    const isOrdinaryPublicScene =
      !chatContext.active &&
      !userInEncounter &&
      !currentBlock?.from_promise &&
      (isObligatoryActivity || period === "morning" || period === "afternoon");
    const personaBlock = [this.readPersonaBlock(isOrdinaryPublicScene), this.academicSummary(now)].filter(Boolean).join("\n");
    const charLocation = this.getCharacterLocation();
    const lastLog = todayLogs[todayLogs.length - 1];
    const elapsedMin = lastLog
      ? Math.max(
          0,
          Math.round(
            (now.getTime() - parseMinuteMs(lastLog.occurred_at)) / 60000,
          ),
        )
      : 0;

    const activeRoutines = getActiveFixedRoutines(this.db, day);
    const routinesSummary = activeRoutines.length
      ? "현재 진행 중인 루틴:\n" +
        activeRoutines
          .map(
            (r) =>
              `- ${r.name} (${r.category}, ${r.days.join("·")} ${r.start_time}~${r.end_time}${r.end_day ? `, ~${r.end_day}` : ""}): ${r.detail}`,
          )
          .join("\n")
      : "";

    const upcomingTodayBlocks =
      plan && plan.blocks.length > 0
        ? "오늘 남은 타임테이블 ([고정]은 변경·삭제 불가, [유동]은 사건에 따라 분 단위 조절/추가/취소 가능):\n" +
          plan.blocks
            .filter((b) => {
              const e = parseClockMinutes(b.end);
              const s = parseClockMinutes(b.start);
              const nowMin = now.getHours() * 60 + now.getMinutes();
              return s > e || e > nowMin;
            })
            .slice(0, 8)
            .map(
              (b) =>
                `- ${b.start}-${b.end} ${b.title} [${b.is_fixed ? "고정" : "유동"}]`,
            )
            .join("\n")
        : "";

    const systemContent = [
      `JSON만 정확하게 출력하는 '${charName}' 1인칭 일기형 일상 시뮬레이터다. 모든 값은 자연스러운 한국어로 작성한다.`,
      personaBlock || `${charName} 프로필:\n${formatProfileBlock(profile)}`,
      sceneGuide ? `=== 일상 장면 지침 ===\n${sceneGuide}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    const prompt = [
      `현재 시각: ${occurredAt} (${PERIOD_LABELS[period]})${lastLog ? ` · 직전 후 ${elapsedMin}분 경과` : ""}${charLocation ? ` · 위치: ${charLocation}` : ""}`,
      formatPersonaDriftBlock(getPersonaDrifts(this.db, -1)),
      formatPersonaDetailsBlock(getPersonaDetails(this.db, 12)),
      formatPersonaBodyBlock(getPersonaBody(this.db)),
      formatWorldMapBlock(getWorldMap(this.db)),
      formatPeopleBlock(scenePeopleList, charName),
      "이미 등장한 인물은 같은 이름과 이력으로 이어간다. 새 인물이 필요한 경우 기존 이름과 발음이 구별되도록 짓는다. 별도 호칭이 확립되지 않은 친구의 call_name은 비워 둔다.",
      formatSleepFatigueBlock(currentFatigue),
      sleepGrogginessPrompt(this.db, now),
      "몽롱한 상태에서 실제로 잠이 깼다면 arousal_reason에 그 계기(긴장·흥분·기대·놀람·다급함 등)를 짧게 쓴다. 해당하지 않으면 빈 문자열로 둔다.",
      scheduleBlockText,
      upcomingTodayBlocks,
      routinesSummary,
      todayLogs.length
        ? `오늘 직전 흐름 (${todayLogs.length}건):\n${todayLogs
            .map((e) => `- [${e.occurred_at}] ${e.activity}: ${e.detail} (${e.mood})`)
            .join("\n")}`
        : "오늘 앞선 기록: 없음",
      lastLog
        ? `이전 기록의 종료 상태: ${lastLog.scene_stage || lastLog.activity}. ${elapsedMin}분 뒤인 현재 일정과 양립하는 내용만 이어간다.`
        : "",
      memorySnippetsText,
      (() => {
        const u = knownPeople.find((p) => p.is_user);
        return u
          ? `사용자와의 현재 관계: ${RELATION_LABELS[u.relation]} (친밀도 ${u.affinity}/100${u.is_dating ? ", 연인" : ""}) — 선톡(wants_to_contact_user)은 이 관계와 친밀도에 정말 어울리는 용건·계기가 있을 때만 true로 둔다.`
          : "";
      })(),
      chatBlock,
      `next_delay_minutes는 ${Math.min(5,maxDelayMinutes)}~${maxDelayMinutes}분 정수다. 장면의 묘사도 이 시간 범위 안에 둔다.`,
      sleepingNow ? "통잠은 이 구간 끝까지 가능하다. 중간 기상 시 남은 수면 시간 안에서 wake_duration_minutes, wake_can_reply, wake_wants_reply를 기재한다." : "",
      `출력: 마크다운 없이 아래 JSON 객체 하나만 출력(변경 없으면 배열 [], map_updates null):`,
      `activity는 15자 이내 제목, scene은 1인칭 일기, detail은 1~2문장 요약, scene_stage는 진행 상태와 다음 전환이다. next_delay_minutes와 wake_duration_minutes는 분 단위 정수다. mid_sleep_wake, wake_can_reply, wake_wants_reply, is_dream, dream_remembered, wants_to_contact_user는 상황에 맞는 불리언이다. contact_hint는 연락할 내용이며, 최근 채팅에서 이미 꺼낸 같은 화제·같은 예정 일정 얘기는 중복으로 다시 꺼내지 않는다.`,
      `plan_adjustments, routine_changes, detail_changes는 변경 배열이며 map_updates는 지도 변경이다. people_involved는 실제 등장한 지속적 인물만 담는다. name, call_name, role, gender, personality, speech_style, relation(family/first_met/awkward/acquaintance/close), initial_affinity, affinity_delta, is_recurring_named_person, is_user, note를 작성한다. mood는 기분, intensity는 사건 강도, keywords는 실제 장면의 핵심어 배열이다.`,
    ]
      .filter(Boolean)
      .join("\n");

    return { system: systemContent, user: prompt };
  }

  generatePeriodEvent(
    prompt: string | { system: string; user: string },
  ): Promise<string> {
    const messages: LlmMessage[] =
      typeof prompt === "string"
        ? [
            {
              role: "system",
              content:
                "JSON만 정확하게 출력하는 1인칭 일기형 일상 시뮬레이터다. 모든 값은 자연스러운 한국어로 작성한다.",
            },
            { role: "user", content: prompt },
          ]
        : [
            { role: "system", content: prompt.system },
            { role: "user", content: prompt.user },
          ];
    return this.generate(messages, { json: true, maxTokens: 4096 });
  }

  publishPeriodEvent(raw: string, chatContext: ActiveChatContext, now: Date): LifeStepResult {
    const day = formatDay(now);
    const period = getPeriod(now);
    const occurredAt = formatMinute(now);
    const plan = getDailyPlan(this.db, day);
    const currentBlock = getCurrentBlock(plan, now);
    const currentSubBlock = getCurrentSubBlock(currentBlock, now);
    const canReplyNow = (currentSubBlock ?? currentBlock)?.can_reply ?? true;
    const sleepingNow = isSleepBlock(currentBlock);
    const { maxDelay: maxDelayMinutes } = sceneWindow(plan, now);
    const fatigue = getSleepFatigueState(this.db);
    if (fatigue?.active && sleepingNow && now.getHours() >= 20) {
      const target = parseClockMinutes(fatigue.target_early_bedtime);
      if (target < 0 || now.getHours() * 60 + now.getMinutes() <= target + 45) {
        saveSleepFatigueState(this.db, null);
      }
    }
    const parsed = extractJsonObject(raw);
    const activity =
      typeof parsed?.activity === "string" && parsed.activity.trim()
        ? parsed.activity.trim()
        : currentSubBlock?.title || currentBlock?.title || `${PERIOD_LABELS[period]}의 일상`;
    const scene =
      typeof parsed?.scene === "string" && parsed.scene.trim()
        ? parsed.scene.trim()
        : "";
    const sceneStage =
      typeof parsed?.scene_stage === "string" && parsed.scene_stage.trim()
        ? parsed.scene_stage.trim()
        : "";
    const nextDelayMinutes = clampDelayMinutes(
      parsed?.next_delay_minutes,
      maxDelayMinutes,
    );
    const midSleepWake = sleepingNow && parsed?.mid_sleep_wake === true;
    const wakeCanReply = midSleepWake && parsed?.wake_can_reply === true;
    const wakeWantsReply = wakeCanReply && parsed?.wake_wants_reply === true;

    // If character briefly woke up mid-sleep, splice a wake block into today's timetable
    if (midSleepWake && plan && plan.blocks.length > 0) {
      const wakeDur = clampDelayMinutes(parsed?.wake_duration_minutes || 12, Math.min(35, maxDelayMinutes));
      const startMin = now.getHours() * 60 + now.getMinutes();
      const endMin = Math.min(24 * 60, startMin + wakeDur);
      if (endMin > startMin) {
        const wakeBlock: ScheduleBlock = {
          start: formatClockMinutes(startMin),
          end: formatClockMinutes(endMin),
          title: activity || "수면 중 잠깐 깸",
          detail:
            typeof parsed?.detail === "string" && parsed.detail.trim()
              ? parsed.detail.trim()
              : "수면 도중 잠시 깨어남",
          can_reply: wakeCanReply,
          busy_reason: wakeCanReply ? "" : "비몽사몽 잠깐 깸",
          mid_sleep_wake: true,
        };
        const merged = mergeBlockIntoTimetable(plan.blocks, wakeBlock);
        this.db
          .prepare("UPDATE daily_plan SET plan_json = ? WHERE day = ?")
          .run(JSON.stringify(merged), day);
      }
    }

    // Apply any flexible (non-fixed) today timetable adjustments triggered by this scene
    if (Array.isArray(parsed?.plan_adjustments) && parsed.plan_adjustments.length > 0) {
      const latestPlan = getDailyPlan(this.db, day);
      if (latestPlan && latestPlan.blocks.length > 0) {
        let updatedBlocks = latestPlan.blocks;
        let changed = false;
        for (const adj of parsed.plan_adjustments.slice(0, 4)) {
          if (!adj || typeof adj !== "object") continue;
          const rec = adj as Record<string, unknown>;
          const action = String(rec.action ?? "upsert").toLowerCase();
          const title = String(rec.title ?? "").trim();
          if (action === "remove" && title) {
            const before = updatedBlocks.length;
            updatedBlocks = updatedBlocks.filter(
              (b) => b.is_fixed || (b.is_routine && (b.routine_importance !== "low" || !String(rec.reason ?? "").trim())) || !b.title.includes(title),
            );
            if (updatedBlocks.length !== before) changed = true;
          } else if (title && rec.start && rec.end) {
            const s = normalizeClock(rec.start, "");
            const e = normalizeClock(rec.end, "");
            if (s && e && parseClockMinutes(e) > parseClockMinutes(s)) {
              const canReply = rec.can_reply !== false;
              if (action === "move") {
                const routine = updatedBlocks.find(b => b.title === title && b.is_routine && !b.is_fixed);
                if (!routine || !String(rec.reason ?? "").trim()) continue;
                const oldStart = parseClockMinutes(routine.start);
                const shift = parseClockMinutes(s) - oldStart;
                if (parseClockMinutes(e) - parseClockMinutes(s) !== parseClockMinutes(routine.end) - oldStart) continue;
                const remainder = updatedBlocks.filter(block => block !== routine);
                const moved = mergeFlexibleAdjustment(remainder, {
                  ...routine, start: s, end: e,
                  sub_blocks: routine.sub_blocks?.map(sub => ({
                    ...sub, start: addMinutesClock(sub.start, shift), end: addMinutesClock(sub.end, shift),
                  })),
                });
                if (moved !== remainder) {
                  updatedBlocks = moved;
                  changed = true;
                }
                continue;
              }
              const nextBlocks = mergeFlexibleAdjustment(updatedBlocks, {
                start: s,
                end: e,
                title,
                detail: String(rec.detail ?? title).trim(),
                can_reply: canReply,
                busy_reason: canReply
                  ? ""
                  : String(rec.busy_reason ?? title).trim(),
              });
              if (nextBlocks !== updatedBlocks) {
                updatedBlocks = nextBlocks;
                changed = true;
              }
            }
          }
        }
        if (changed) {
          this.db
            .prepare("UPDATE daily_plan SET plan_json = ? WHERE day = ?")
            .run(JSON.stringify(updatedBlocks), day);
        }
      }
    }

    // Apply any fixed routine additions or endings triggered by this scene
    if (Array.isArray(parsed?.routine_changes) && parsed.routine_changes.length > 0) {
      for (const rc of parsed.routine_changes.slice(0, 3)) {
        if (!rc || typeof rc !== "object") continue;
        const rec = rc as Record<string, unknown>;
        const action = String(rec.action ?? "").toLowerCase();
        const name = String(rec.name ?? "").trim();
        if (!name) continue;
        if (action === "end" && String(rec.reason ?? "").trim()) {
          endFixedRoutine(this.db, name);
        } else if (action === "add") {
          const durWeeks = Number(rec.duration_weeks ?? 0);
          const endDay =
            Number.isFinite(durWeeks) && durWeeks >= 1 && durWeeks <= 104
              ? formatDay(new Date(now.getTime() + durWeeks * 7 * 24 * 60 * 60 * 1000))
              : "";
          addFixedRoutine(
            this.db,
            {
              name,
              category: String(rec.category ?? "일과"),
              detail: String(rec.detail ?? ""),
              days: Array.isArray(rec.days) ? rec.days.map(String) : [],
              start_time: String(rec.start_time ?? ""),
              end_time: String(rec.end_time ?? ""),
              can_reply: rec.can_reply === true,
              busy_reason: String(rec.busy_reason ?? ""),
              start_day: day,
              end_day: endDay,
              note: String(rec.note ?? ""),
              importance: routineImportance(rec.importance),
            },
            now,
          );
        }
      }
    }

    if (Array.isArray(parsed?.detail_changes) && parsed.detail_changes.length > 0) {
      applyPersonaDetailChanges(this.db, parsed.detail_changes, "life", now);
    }

    if (parsed?.map_updates && typeof parsed.map_updates === "object") {
      applyWorldMapUpdates(
        this.db,
        parsed.map_updates as Parameters<typeof applyWorldMapUpdates>[1],
        now,
      );
    }

    const isDream = parsed?.is_dream === true;
    if (!isDream && !sleepingNow) clearGrogginessOnArousal(this.db, now, parsed?.arousal_reason);
    const dreamRemembered = isDream ? parsed?.dream_remembered === true : true;
    // Forgotten dreams are marked archived=1 immediately so they vanish without entering long-term memories
    const initialArchived = isDream && !dreamRemembered ? 1 : 0;
    // Never trigger a spontaneous proactive ping while the user is actively chatting
    const wantsToContactUser =
      !chatContext.active &&
      canReplyNow &&
      parsed?.wants_to_contact_user === true;
    const contactHint =
      wantsToContactUser && typeof parsed?.contact_hint === "string"
        ? parsed.contact_hint.trim()
        : "";
    const detail =
      typeof parsed?.detail === "string" && parsed.detail.trim()
        ? parsed.detail.trim()
        : scene.slice(0, 160) ||
          raw.trim().slice(0, 180) ||
          `${PERIOD_LABELS[period]} 시간을 조용히 보냈다.`;
    const mood =
      typeof parsed?.mood === "string" && parsed.mood.trim()
        ? parsed.mood.trim()
        : "평온함";
    const intensity = clampIntensity(parsed?.intensity);
    const keywords = normalizeKeywords(parsed?.keywords);
    const involved = normalizeScenePeople(parsed?.people_involved);
    const peopleSnapshot = isDream
      ? involved.map((p) => ({ name: p.name, role: p.role, relation: p.relation }))
      : upsertPeople(this.db, involved, occurredAt);

    this.db
      .prepare(
        `INSERT INTO life_log(day, period, occurred_at, activity, detail, scene, scene_stage, next_delay_minutes, people_json, mood, intensity, keywords, archived)
         VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        day,
        period,
        occurredAt,
        activity,
        detail,
        scene || detail,
        sceneStage,
        nextDelayMinutes,
        JSON.stringify(peopleSnapshot),
        mood,
        intensity,
        JSON.stringify(keywords),
        initialArchived,
      );

    return {
      kind: "event",
      wantsToContactUser,
      contactHint,
      wakeWantsReply,
    };
  }

  /**
   * During a brief mid-sleep wake window where `can_reply` is temporarily true,
   * lets the AI organically decide whether the character actually checks the phone and replies now,
   * or ignores it and goes back to sleep.
   */
  async decideMidSleepReply(
    userMessage: string,
    block: ScheduleBlock,
    now = new Date(),
  ): Promise<boolean> {
    const charName = this.getCharacterName();
    const personaHint = this.readPersonaBlock().slice(0, 500);
    try {
      const raw = await this.generate(
        [
          {
            role: "system",
            content: "JSON만 출력하는 수면 중 답장 여부 판단기다.",
          },
          {
            role: "user",
            content: [
              `현재 시각: ${formatMinute(now)}`,
              personaHint,
              `상황: ${charName}은(는) 취침 도중 잠시 깨어 있는 상태다 (${block.title} — ${block.detail}).`,
              `사용자가 보낸 메시지: "${userMessage}"`,
              `일찍 깼더라도 꼭 즉시 답장할 필요는 없다. ${charName}의 성격, 현재 시각, 컨디션을 고려해 지금 바로 폰을 보고 답장할지(true), 아니면 넘기고 나중에 답장/다시 잘지(false) 판단하라.`,
              `reply_now에 지금 답할지 여부를 불리언으로 반환한다.`,
            ]
              .filter(Boolean)
              .join("\n"),
          },
        ],
        { json: true, maxTokens: 40 },
      );
      const parsed = extractJsonObject(raw);
      return parsed?.reply_now === true;
    } catch {
      return false;
    }
  }
}
