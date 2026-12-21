import { academicPlanKey } from "./education.js";
import { createHash } from 'node:crypto';
import { DatabaseSync } from "node:sqlite";
import {
  getEffectivePersona,
  getPersonaMeta,
  readMarkdownFile,
  readPersonaFile,
  readUserProfile,
  syncPersona,
} from "./persona.js";
import {
  MemoryStore,
  migrateMemoryUser,
  getMemories,
  getMemoryCount,
  type MemoryRecord,
} from "./memory.js";
import { broadcastWebPush } from "../server/push.js";
import {
  LifeSimulator,
  archiveExpiredRoutines,
  archivePastPromises,
  closeStaleEncounterIfNeeded,
  decayBackstoryMemories,
  deferScheduleForHighTension,
  endActivePromiseEarly,
  endEncounterForNextSchedule,
  formatBackstoryBlock,
  formatDay,
  formatMinute,
  formatPersonaBodyBlock,
  formatPersonaDetailsBlock,
  formatPersonaDriftBlock,
  formatWorldMapBlock,
  getActiveFixedRoutines,
  getAvailability,
  getDailyPlan,
  pruneOlderDailyPlans,
  getDuePromiseDetailInquiry,
  getDuePromiseNotification,
  getEncounterPreFarewell,
  getPeople,
  getPeriod,
  getPersonaBackstories,
  getPersonaBody,
  getPersonaDetails,
  getPersonaDrifts,
  getRecentLifeLogs,
  getUpcomingObligatorySchedule,
  getSleepFatigueState,
  sleepGrogginessPrompt,
  getUpcomingPromises,
  getUserPerson,
  getWorldMap,
  isEncounterHighTension,
  isPersonalHobbiesEnabled,
  markPromiseNotified,
  periodLabel,
  relationLabel,
  rollbackLifeSince,
  setPersonalHobbiesEnabled,
  syncUserPersonName,
  type ActiveChatContext,
  type AvailabilityState,
  type DailyPlan,
  type FixedRoutineRecord,
  type GenerateFn,
  type HaruProfile,
  type LifeLogEntry,
  type LifeStepResult,
  type LlmMessage,
  type PeriodId,
  type PersonRecord,
  type PersonaBackstoryRecord,
  type PersonaBodyRecord,
  type PersonaDetailRecord,
  type PersonaDriftRecord,
  type PromiseRecord,
  type ScheduleBlock,
  type ScheduleRigidity,
  type SleepFatigueState,
  type WorldMapState,
} from "./life.js";

export const defaultIdentity = "";
export const defaultPersonality = "";
export const defaultAttitude = "";

function getProactivePolicy(
  affinity: number,
  isDating: boolean,
): { maxDaily: number; minGapSec: number; fallbackGapSec: number | null } {
  if (isDating || affinity >= 75) {
    return { maxDaily: 9, minGapSec: 20 * 60, fallbackGapSec: 90 * 60 };
  }
  if (affinity >= 60) {
    return { maxDaily: 6, minGapSec: 40 * 60, fallbackGapSec: 2 * 3600 };
  }
  if (affinity >= 45) {
    return { maxDaily: 4, minGapSec: 90 * 60, fallbackGapSec: 4 * 3600 };
  }
  if (affinity >= 30) {
    // 일반 직장 동료·학우·아는 사이: 뚜렷한 장면 계기가 있을 때만 드물게, 강제 백업 타이머 없음
    return { maxDaily: 2, minGapSec: 3 * 3600, fallbackGapSec: null };
  }
  if (affinity >= 15) {
    return { maxDaily: 1, minGapSec: 4 * 3600, fallbackGapSec: null };
  }
  return { maxDaily: 1, minGapSec: 6 * 3600, fallbackGapSec: null };
}
const RECENT_VERBATIM_KEEP = 8; // keep latest 8 messages verbatim; older blocks compressed into factual digests
const DIGEST_CHUNK_SIZE = 8; // fixed chunk size so prefix KV cache only shifts every 8 messages

const QUESTION_LOCK_DIRECTIONS = [
  "표현 변주(참고): 직전 답장들이 연속으로 물음으로 끝났다. 흐름상 꼭 확인해야 할 질문이 없다면 이번에는 네 인상이나 생각으로 자연스럽게 맺어보라.",
  "표현 변주(참고): 직전과 같은 '[반응 → 되묻기]' 패턴이 반복됐다. 꼭 물어볼 게 없다면 핵심 반응만 담백하게 건네며 호흡을 바꿔보라.",
  "표현 변주(참고): 매번 질문으로 넘기기보다, 방금 화제와 이어지는 네 정황이나 떠오른 생각을 자연스럽게 덧붙여 마무리해보라.",
  "표현 변주(참고): 필요할 때만 묻고, 그렇지 않다면 상대 말에서 눈에 띈 대목에 초점을 맞춰 평서문으로 답해보라.",
];

const STATEMENT_LOCK_DIRECTIONS = [
  "표현 변주(참고): 직전 답장들이 비슷한 서술형 구조로만 이어졌다. 대화 흐름상 자연스럽다면 상대 이야기에서 궁금한 점 하나를 가볍게 짚어보라.",
  "표현 변주(참고): 비슷한 호흡의 평서문 나열이 이어졌다. 흐름에 어울린다면 짧은 반응 뒤에 상대 생각이나 디테일을 물어 분위기를 환기해보라.",
  "표현 변주(참고): 직전 턴들과 문장 길이·구성을 살짝 달리해 대화 리듬에 변화를 줘보라.",
];

const TEMPLATE_LOCK_DIRECTIONS = [
  "표현 변주(참고): 직전 답장들과 첫머리 시작 방식이 계속 겹친다. 페르소나 고유 말투는 유지하되, 도입 방식을 조금 바꿔 본론부터 꺼내보라.",
  "표현 변주(참고): 직전 답장들의 문장 개수·파트 나열 순서가 반복된다. 이번에는 호흡을 줄이거나 문장 순서를 바꿔 표현해보라.",
  "표현 변주(참고): 고정된 파트 나열을 벗어나 지금 가장 전하고 싶은 말 위주로 자연스럽게 써보라.",
  "표현 변주(참고): 문장 리듬이 굳어지지 않도록 상대 말의 구체적인 지점을 바로 받아 다른 호흡으로 시작해보라.",
];

function countSentences(text: string): number {
  const parts = text
    .split(/(?:[.!?~]+|\r?\n)+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return Math.max(1, parts.length);
}

function openingToken(text: string): string {
  const first = text.trim().split(/[\s,.!?~]+/)[0] ?? "";
  return first.replace(/[^가-힣a-zA-Z0-9]/g, "").toLowerCase().slice(0, 4);
}

function buildStructureVariationHint(
  recentAssistant: Array<{ id: number; body: string }>,
): string {
  if (recentAssistant.length < 3) return "";
  const last3 = recentAssistant.slice(-3);
  const seed = Number(last3[last3.length - 1]?.id ?? 0);

  const endsWithQuestion = (s: string) => /\?\s*["'”’)]*\s*$/.test(s.trim());
  if (last3.every((m) => endsWithQuestion(m.body))) {
    return QUESTION_LOCK_DIRECTIONS[seed % QUESTION_LOCK_DIRECTIONS.length];
  }

  const o1 = openingToken(last3[0].body);
  const o2 = openingToken(last3[1].body);
  const o3 = openingToken(last3[2].body);
  if (o1.length >= 2 && o1 === o2 && o2 === o3) {
    return TEMPLATE_LOCK_DIRECTIONS[seed % TEMPLATE_LOCK_DIRECTIONS.length];
  }

  const counts = last3.map((m) => countSentences(m.body));
  if (counts[0] >= 2 && counts[0] === counts[1] && counts[1] === counts[2]) {
    return TEMPLATE_LOCK_DIRECTIONS[(seed + 1) % TEMPLATE_LOCK_DIRECTIONS.length];
  }
  const anyQuestion = last3.some((m) => m.body.includes("?"));
  if (!anyQuestion && counts.every((c) => c >= 2)) {
    return STATEMENT_LOCK_DIRECTIONS[seed % STATEMENT_LOCK_DIRECTIONS.length];
  }
  return "";
}

function charNgrams(text: string, n = 3): Set<string> {
  const clean = text.replace(/[^가-힣a-zA-Z0-9]/g, "").toLowerCase();
  const grams = new Set<string>();
  for (let i = 0; i <= clean.length - n; i++) {
    grams.add(clean.slice(i, i + n));
  }
  return grams;
}

function isRedundantProactiveReply(
  candidate: string,
  recentAssistantMessages: string[],
): boolean {
  const candGrams = charNgrams(candidate, 3);
  if (candGrams.size < 4) return false;
  for (const prev of recentAssistantMessages) {
    const prevGrams = charNgrams(prev, 3);
    if (prevGrams.size < 4) continue;
    let overlap = 0;
    for (const g of candGrams) {
      if (prevGrams.has(g)) overlap++;
    }
    // Drop if >= 42% of the new proactive text overlaps a recent assistant message,
    // OR if >= 55% of a recent assistant message is copied/re-emitted inside the new proactive text.
    if (
      overlap / candGrams.size >= 0.42 ||
      overlap / prevGrams.size >= 0.55
    ) {
      return true;
    }
  }
  return false;
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted || ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export class Friend {
  db: DatabaseSync;
  life: LifeSimulator;
  memory: MemoryStore;
  chatBusy = false;
  chatTyping = false;
  private userMessageVersion = 0;
  lifeBusy = false;
  memoryBusy = false;
  planUpdating = false;
  planUpdatingLabel = "";
  error = "";
  retryAfter = 0;
  onChange?: () => void;
  private lastUnavailableReason = "";
  private lastDecayCheckMs = 0;
  private lastArchivedDay = "";
  private lastScheduleFarewellMs = 0;
  private chatAbort: AbortController | null = null;
  private bgQueue: Array<{ key?: string; run: () => Promise<void> }> = [];
  private bgKeys = new Set<string>();
  private bgRunning = false;
  private paused = false;
  private readonly bgGenerate: GenerateFn;

  async pauseForSave(): Promise<void> {
    this.paused = true;
    clearTimeout(this.sceneTimer);
    clearTimeout(this.prepTimer);
    this.sceneTimerAt = this.prepTimerAt = 0;
    while (this.chatBusy || this.bgRunning || this.lifeBusy || this.memoryBusy)
      await new Promise(resolve => setTimeout(resolve, 100));
    clearTimeout(this.sceneTimer);
    clearTimeout(this.prepTimer);
    this.sceneTimerAt = this.prepTimerAt = 0;
  }

  resumeAfterSave() { this.paused = false; }

  async initializeDay(stage: (text: string) => void) {
    const now = new Date();
    const meta = getPersonaMeta(this.db);
    // A prior plan is written after environment setup. Metadata alone may
    // already exist when a first launch was interrupted partway through.
    const savedLife = meta?.character_name && meta.hash === this.getCombinedMetaHash()
      && this.db.prepare("SELECT 1 FROM daily_plan LIMIT 1").get();
    if (!savedLife) {
      stage("페르소나와 생활 환경을 준비하고 있어요.");
      if (!await this.life.syncPersonaMeta()) throw new Error("페르소나 정보를 읽지 못했어요.");
      this.syncUserProfile();
      await this.life.initializeFamilyMembers(now);
      await this.life.estimateInitialUserRelation(now);
      await this.life.initializeFixedRoutines(now);
      await this.life.initializeWorldMap(now);
      await this.life.syncPersonaBody(now);
      await this.life.initializePersonaDislikes(now);
    }
    stage("학적과 이번 학기 시간표를 확인하고 있어요.");
    const onRetry = () => stage("문제를 조정하여 다시 만드는 중이에요.");
    const education = await this.life.academicCalendar(now, onRetry);
    const today = formatDay(now);
    const existingPlan = getDailyPlan(this.db, today);
    const applied = this.db.prepare("SELECT value FROM settings WHERE name='academic_plan_applied'").get()?.value;
    const usesAcademicCalendar = education.term || existingPlan?.blocks.some(block => block.is_academic);
    if (!existingPlan?.blocks.length || (usesAcademicCalendar && applied !== academicPlanKey(education, today))) {
      stage("오늘의 일정 계획을 만들고 있어요.");
      await this.life.createDailyPlan(this.profile, this.getActiveChatContext(now).messages, now, onRetry);
    }
    if (!getRecentLifeLogs(this.db, 1).length) {
      stage("첫 일상 기록을 준비하고 있어요.");
      await this.life.step(this.profile, this.getActiveChatContext(now), now);
    }
    if (!this.isDailyReady()) throw new Error("오늘의 일정 준비를 다시 시도해 주세요.");
    pruneOlderDailyPlans(this.db, now);
  }
  private sceneTimer?: NodeJS.Timeout;
  private sceneTimerAt = 0;
  private prepTimer?: NodeJS.Timeout;
  private prepTimerAt = 0;

  private sceneContext(at: Date): string {
    const day = formatDay(at);
    return createHash("sha256").update(JSON.stringify([
      "scene-schedule-v2", this.profile, this.getCombinedMetaHash(), this.getActiveChatContext(at),
      getRecentLifeLogs(this.db, 1)[0]?.id, getDailyPlan(this.db, day),
      getUserPerson(this.db).in_encounter, getSleepFatigueState(this.db),
    ])).digest("hex");
  }

  private armSceneTimer(due: number): void {
    if (this.paused) return;
    if (this.sceneTimerAt === due) return;
    clearTimeout(this.sceneTimer);
    this.sceneTimerAt = due;
    this.sceneTimer = setTimeout(() => {
      this.sceneTimerAt = 0;
      try { this.checkPreparedScene(new Date()); }
      catch (err) { this.error = String(err); this.notify(); }
    }, Math.max(0, due - Date.now()));
    this.sceneTimer.unref();
  }

  private checkPreparedScene(now: Date): boolean {
    const draft = this.db.prepare("SELECT due_ms, context, raw FROM scene_queue ORDER BY due_ms LIMIT 1").get();
    if (!draft) return false;
    const due = Number(draft.due_ms);
    const at = new Date(due);
    if (this.life.nextSceneTime() !== due || this.sceneContext(at) !== draft.context ||
        +now - due >= 5 * 60_000) {
      this.db.exec("DELETE FROM scene_queue");
      return false;
    }
    if (+now < due) {
      this.armSceneTimer(due);
      return true;
    }
    this.db.exec("BEGIN IMMEDIATE");
    let result: LifeStepResult;
    try {
      const claimed = this.db.prepare("DELETE FROM scene_queue WHERE context=? AND due_ms=?")
        .run(draft.context, due);
      if (!claimed.changes) { this.db.exec("ROLLBACK"); return false; }
      result = this.life.publishPeriodEvent(String(draft.raw), this.getActiveChatContext(at), at);
      this.db.exec("COMMIT");
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
    this.notify();
    this.handleLifeResult(result);
    const next = this.db.prepare("SELECT MIN(due_ms) AS due FROM scene_queue").get()?.due;
    if (next) this.armSceneTimer(Number(next));
    return true;
  }

  // Replay unpublished predecessors only while constructing the next prompt. No
  // asynchronous work, UI notification or model call occurs inside the savepoint.
  private nextSceneRequest(buildPrompt: boolean) {
    const drafts = this.db.prepare("SELECT * FROM scene_queue ORDER BY due_ms").all();
    this.db.exec("SAVEPOINT preview_scenes");
    try {
      for (const draft of drafts) {
        const at = new Date(Number(draft.due_ms));
        if (this.life.nextSceneTime() !== +at || this.sceneContext(at) !== draft.context) {
          return { invalid: +at };
        }
        this.life.publishPeriodEvent(String(draft.raw), this.getActiveChatContext(at), at);
      }
      const due = this.life.nextSceneTime();
      if (due === null) return {};
      const at = new Date(due);
      if (!getDailyPlan(this.db, formatDay(at))?.blocks.length) return {};
      const start = due - 10 * 60_000;
      if (start > Date.now()) return { start };
      return {
        due, context: this.sceneContext(at),
        prompt: buildPrompt ? this.life.periodEventPrompt(this.profile, this.getActiveChatContext(at), at) : undefined,
      };
    } finally {
      this.db.exec("ROLLBACK TO preview_scenes; RELEASE preview_scenes");
    }
  }

  private async fillSceneQueue(): Promise<void> {
    while (!this.paused) {
      const request = this.nextSceneRequest(true);
      if (request.invalid !== undefined) {
        this.db.prepare("DELETE FROM scene_queue WHERE due_ms >= ?").run(request.invalid);
        continue;
      }
      if (request.start !== undefined) {
        if (this.prepTimerAt !== request.start) {
          clearTimeout(this.prepTimer);
          this.prepTimerAt = request.start;
          this.prepTimer = setTimeout(() => {
            this.prepTimerAt = 0;
            this.enqueueBackground(() => this.fillSceneQueue(), "life");
          }, Math.max(0, request.start - Date.now()));
          this.prepTimer.unref();
        }
        return;
      }
      if (!request.prompt || request.due === undefined) return;
      const raw = await this.life.generatePeriodEvent(request.prompt);
      const current = this.nextSceneRequest(false);
      if (current.due !== request.due || current.context !== request.context) return;
      this.db.prepare("INSERT INTO scene_queue(due_ms,context,raw) VALUES(?,?,?)")
        .run(request.due, request.context, raw);
      if (!this.checkPreparedScene(new Date())) return;
    }
  }

  get busy(): boolean {
    return this.chatBusy;
  }

  get busyReason(): "" | "chat" | "life" {
    if (this.chatBusy) return "chat";
    if (this.lifeBusy) return "life";
    return "";
  }

  constructor(
    path: string,
    readonly generate: GenerateFn,
    agentDailyGuidePath?: string,
    private readonly agentTalkGuidePath?: string,
    private readonly personaPath?: string,
    private readonly userProfilePath?: string,
    dailyGenerate?: GenerateFn,
  ) {
    const bgGenerate = dailyGenerate ?? generate;
    this.bgGenerate = bgGenerate;
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA secure_delete = ON");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS chat(t REAL, role TEXT, body TEXT, proactive INTEGER);
      CREATE TABLE IF NOT EXISTS chat_digests(
        start_id INTEGER PRIMARY KEY,
        end_id INTEGER NOT NULL,
        digest TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS life(slot TEXT PRIMARY KEY, body TEXT);
      CREATE TABLE IF NOT EXISTS settings(name TEXT PRIMARY KEY, value TEXT NOT NULL);
    `);
    const chatCols = this.db
      .prepare("PRAGMA table_info(chat)")
      .all() as Array<{ name: string }>;
    if (!chatCols.some((c) => c.name === "in_encounter")) {
      this.db.exec(
        "ALTER TABLE chat ADD COLUMN in_encounter INTEGER NOT NULL DEFAULT 0",
      );
    }
    if (!chatCols.some((c) => c.name === "read_by_char")) {
      this.db.exec(
        "ALTER TABLE chat ADD COLUMN read_by_char INTEGER NOT NULL DEFAULT 0",
      );
      this.db.exec(
        "UPDATE chat SET read_by_char = 1 WHERE role = 'user' AND rowid < COALESCE((SELECT MAX(rowid) FROM chat WHERE role = 'assistant'), 0)",
      );
    }
    this.life = new LifeSimulator(
      this.db,
      bgGenerate,
      agentDailyGuidePath,
      personaPath,
      userProfilePath,
    );
    this.memory = new MemoryStore(this.db, bgGenerate, userProfilePath);
    this.syncUserProfile();
    const today = formatDay(new Date());
    archivePastPromises(this.db, today);
    archiveExpiredRoutines(this.db, today);
  }

  private notify(): void {
    try {
      this.onChange?.();
    } catch {
      // ignore listener errors
    }
  }

  syncUserProfile(): void {
    const meta = getPersonaMeta(this.db);
    if (meta) {
      syncUserPersonName(this.db, meta.user_name);
    }
    migrateMemoryUser(this.db, this.userProfilePath);
  }

  private enqueueBackground(run: () => Promise<void>, key?: string): void {
    if (this.paused) return;
    if (key && this.bgKeys.has(key)) return;
    if (key) this.bgKeys.add(key);
    if (key === "life") this.bgQueue.unshift({ key, run });
    else this.bgQueue.push({ key, run });
    if (!this.bgRunning) {
      void this.drainBackgroundQueue();
    }
  }

  private async drainBackgroundQueue(): Promise<void> {
    if (this.bgRunning) return;
    this.bgRunning = true;
    try {
      while (this.bgQueue.length > 0) {
        const task = this.bgQueue.shift()!;
        try {
          await task.run();
        } catch {
          // Individual task errors are handled inside each runner
        } finally {
          if (task.key) this.bgKeys.delete(task.key);
          this.notify();
        }
      }
    } finally {
      this.bgRunning = false;
    }
  }

  getPersonaHash(): string {
    return getEffectivePersona(this.db, this.personaPath).hash;
  }

  private getCombinedMetaHash(): string {
    const pHash = readPersonaFile(this.personaPath).hash;
    const uHash = readMarkdownFile(this.userProfilePath).hash;
    return pHash ? `${pHash}:${uHash}` : `empty:${uHash}`;
  }

  getCharacterName(): string {
    const meta = getPersonaMeta(this.db);
    if (meta?.character_name) return meta.character_name;
    // Only when persona.md is completely empty, fall back to hardcoded "하루"
    return readPersonaFile(this.personaPath).content ? "캐릭터" : "하루";
  }

  private getSetting(name: string, fallback: string): string {
    return String(
      this.db.prepare("SELECT value FROM settings WHERE name=?").get(name)
        ?.value ?? fallback,
    );
  }

  private setSetting(name: string, value: string, fallback: string): void {
    this.db
      .prepare("INSERT OR REPLACE INTO settings VALUES(?,?)")
      .run(name, value.trim() || fallback);
  }

  get identity(): string {
    return this.getSetting("identity", defaultIdentity);
  }

  set identity(value: string) {
    this.setSetting("identity", value, defaultIdentity);
  }

  get personality(): string {
    return this.getSetting("personality", defaultPersonality);
  }

  set personality(value: string) {
    this.setSetting("personality", value, defaultPersonality);
  }

  get attitude(): string {
    return this.getSetting("attitude", defaultAttitude);
  }

  set attitude(value: string) {
    this.setSetting("attitude", value, defaultAttitude);
  }

  get profile(): HaruProfile {
    return {
      identity: this.identity,
      personality: this.personality,
      attitude: this.attitude,
    };
  }

  private markUserMessagesRead(): void {
    const changed = Number(
      this.db
        .prepare("UPDATE chat SET read_by_char = 1 WHERE role = 'user' AND read_by_char = 0")
        .run().changes,
    );
    if (changed > 0) this.notify();
  }

  record(role: string, body: string, proactive = false): void {
    const inEnc = getUserPerson(this.db).in_encounter ? 1 : 0;
    const res = this.db
      .prepare(
        "INSERT INTO chat(t, role, body, proactive, archived, in_encounter, read_by_char) VALUES(?,?,?,?,0,?,0)",
      )
      .run(Date.now() / 1000, role, body, Number(proactive), inEnc);
    if (role === "assistant") {
      this.db
        .prepare("UPDATE chat SET read_by_char = 1 WHERE role = 'user' AND read_by_char = 0")
        .run();
    }
    this.notify();
    if (role === "assistant" && body.trim()) {
      void broadcastWebPush(this.db, {
        title: this.getCharacterName(),
        body,
        tag: `projectf-chat-${Number(res.lastInsertRowid)}`,
      });
    }
  }

  cancelChat(): boolean {
    if (!this.chatBusy || !this.chatAbort) return false;
    this.chatAbort.abort();
    this.chatAbort = null;
    this.chatBusy = false;
    this.chatTyping = false;
    this.error = "";
    this.notify();
    return true;
  }

  rollbackChat(fromId?: number): {
    deleted: number;
    restoredInput: string;
  } {
    this.cancelChat();
    const boundary = this.getChatBoundary();
    let targetId = fromId;
    if (targetId === undefined) {
      // Default: roll back the last user message and any replies after it
      const lastUser = this.db
        .prepare(
          "SELECT rowid AS id FROM chat WHERE role='user' AND rowid>? ORDER BY rowid DESC LIMIT 1",
        )
        .get(boundary) as { id: number } | undefined;
      if (lastUser) {
        targetId = Number(lastUser.id);
      } else {
        const lastAny = this.db
          .prepare("SELECT rowid AS id FROM chat WHERE rowid>? ORDER BY rowid DESC LIMIT 1")
          .get(boundary) as { id: number } | undefined;
        if (!lastAny) return { deleted: 0, restoredInput: "" };
        targetId = Number(lastAny.id);
      }
    }

    if (!Number.isSafeInteger(targetId) || targetId <= boundary) return { deleted: 0, restoredInput: "" };
    const targetRow = this.db
      .prepare("SELECT t, role, body FROM chat WHERE rowid = ?")
      .get(targetId) as { t: number; role: string; body: string } | undefined;
    if (!targetRow) return { deleted: 0, restoredInput: "" };
    const restoredInput =
      targetRow.role === "user" ? String(targetRow.body) : "";
    const cutoffMinute = targetRow.t
      ? formatMinute(new Date(Number(targetRow.t) * 1000))
      : "";

    this.db.exec("SAVEPOINT chat_rollback");
    let deleted: number;
    try {
      deleted = Number(this.db
        .prepare("DELETE FROM chat WHERE rowid >= ?")
        .run(targetId).changes);
      this.db.prepare("DELETE FROM chat_digests WHERE end_id >= ?").run(targetId);

      // Also unwind promises, timetable mutations, life logs, and chat-extracted state created at/after the rolled-back message
      if (cutoffMinute) {
        rollbackLifeSince(this.db, cutoffMinute);
      }
      this.db.exec("DELETE FROM scene_queue");

      // Keep persona_boundary_rowid consistent if it pointed to deleted rows
      const maxRow = this.db
        .prepare("SELECT MAX(rowid) AS maxId FROM chat")
        .get() as { maxId: number | null } | undefined;
      const maxId = Number(maxRow?.maxId ?? 0);
      const savedBoundary = Number(
        this.db
          .prepare("SELECT value FROM settings WHERE name='persona_boundary_rowid'")
          .get()?.value ?? 0,
      );
      if (savedBoundary > maxId) {
        this.db
          .prepare(
            "INSERT OR REPLACE INTO settings VALUES('persona_boundary_rowid', ?)",
          )
          .run(String(maxId));
      }
      const savedLoggedChat = Number(
        this.db
          .prepare("SELECT value FROM settings WHERE name='last_logged_chat_rowid'")
          .get()?.value ?? 0,
      );
      if (savedLoggedChat > maxId) {
        this.db
          .prepare(
            "INSERT OR REPLACE INTO settings VALUES('last_logged_chat_rowid', ?)",
          )
          .run(String(maxId));
      }

      this.db.exec("RELEASE chat_rollback");
    } catch (error) {
      this.db.exec("ROLLBACK TO chat_rollback; RELEASE chat_rollback");
      throw error;
    }
    this.error = "";
    this.notify();
    return { deleted, restoredInput };
  }

  setEncounterFrom(fromId: number, enabled: boolean): { updated: number; inEncounter: boolean } {
    const boundary = this.getChatBoundary();
    if (!Number.isSafeInteger(fromId) || fromId <= boundary) {
      return { updated: 0, inEncounter: Boolean(getUserPerson(this.db).in_encounter) };
    }
    const val = enabled ? 1 : 0;
    const updated = Number(
      this.db
        .prepare("UPDATE chat SET in_encounter = ? WHERE rowid >= ? AND rowid > ?")
        .run(val, fromId, boundary).changes,
    );
    this.db
      .prepare("UPDATE people SET in_encounter = ? WHERE is_user = 1")
      .run(val);
    this.notify();
    return { updated, inEncounter: enabled };
  }

  getAllowPersonalHobbies(): boolean {
    return isPersonalHobbiesEnabled(this.db);
  }

  setAllowPersonalHobbies(enabled: boolean): boolean {
    setPersonalHobbiesEnabled(this.db, enabled);
    this.notify();
    if (enabled) {
      this.enqueueBackground(async () => {
        const added = await this.life.initializePersonalHobbies(new Date());
        if (added > 0) this.notify();
      }, "initHobbies");
    }
    return enabled;
  }

  getChatBoundary(): number {
    return Number(this.db.prepare("SELECT value FROM settings WHERE name='chat_session_boundary'").get()?.value ?? 0);
  }

  hasPendingUserMessage(): boolean {
    const latest = this.db
      .prepare("SELECT role FROM chat WHERE rowid>? ORDER BY rowid DESC LIMIT 1")
      .get(this.getChatBoundary()) as { role: string } | undefined;
    return latest?.role === "user";
  }

  getAvailability(now = new Date()): AvailabilityState {
    return getAvailability(this.db, now);
  }

  isDailyReady(now = new Date()): boolean {
    const day = formatDay(now);
    const plan = getDailyPlan(this.db, day);
    if (!plan || plan.blocks.length === 0) return false;
    const logs = getRecentLifeLogs(this.db, 1);
    return logs.length > 0;
  }

  getLifeState(now = new Date()): {
    day: string;
    period: PeriodId;
    plan: DailyPlan | null;
    logs: LifeLogEntry[];
    people: PersonRecord[];
    promises: PromiseRecord[];
    memories: MemoryRecord[];
    memoryCount: number;
    personaDrifts: PersonaDriftRecord[];
    personaDetails: PersonaDetailRecord[];
    personaBody: PersonaBodyRecord | null;
    personaBackstories: PersonaBackstoryRecord[];
    fixedRoutines: FixedRoutineRecord[];
    worldMap: WorldMapState;
    availability: AvailabilityState;
    pendingReply: boolean;
    dailyReady: boolean;
    inEncounter: boolean;
    planUpdating: boolean;
    planUpdatingLabel: string;
    fatigueDebuff: SleepFatigueState | null;
  } {
    const day = formatDay(now);
    const availability = getAvailability(this.db, now);
    const plan = getDailyPlan(this.db, day);
    const logs = getRecentLifeLogs(this.db, 24);
    const userPerson = getUserPerson(this.db);
    return {
      day,
      period: getPeriod(now),
      plan,
      logs,
      people: getPeople(this.db, 30),
      promises: getUpcomingPromises(this.db, day, 20),
      memories: getMemories(this.db, 20),
      memoryCount: getMemoryCount(this.db),
      personaDrifts: getPersonaDrifts(this.db, -1),
      personaDetails: getPersonaDetails(this.db, 20),
      personaBody: getPersonaBody(this.db),
      personaBackstories: getPersonaBackstories(this.db, 10),
      fixedRoutines: getActiveFixedRoutines(this.db, day),
      worldMap: getWorldMap(this.db),
      availability,
      pendingReply: !this.chatBusy && this.hasPendingUserMessage(),
      dailyReady: Boolean(plan && plan.blocks.length > 0 && logs.length > 0),
      inEncounter: userPerson.in_encounter,
      planUpdating: this.planUpdating,
      planUpdatingLabel: this.planUpdatingLabel,
      fatigueDebuff: getSleepFatigueState(this.db),
    };
  }

  private getRecentChatSummary(limit = 6): string[] {
    const charName = this.getCharacterName();
    const rows = this.db
      .prepare("SELECT t, role, body FROM chat WHERE rowid>? ORDER BY rowid DESC LIMIT ?")
      .all(this.getChatBoundary(), limit)
      .reverse() as Array<{ t: number; role: string; body: string }>;
    return rows.map((r) => {
      const who = r.role === "user" ? "사용자" : charName;
      return `- [${formatMinute(new Date(Number(r.t) * 1000))}] ${who}: ${r.body}`;
    });
  }

  private getActiveChatContext(
    now: Date,
    activeWindowSec = 180,
  ): ActiveChatContext {
    const messages = this.getRecentChatSummary(6);
    if (this.chatBusy) {
      return { active: true, messages };
    }
    const row = this.db
      .prepare("SELECT MAX(t) AS lastMsg FROM chat WHERE rowid>?")
      .get(this.getChatBoundary()) as { lastMsg: number | null } | undefined;
    const isRecent =
      row?.lastMsg !== null &&
      row?.lastMsg !== undefined &&
      now.getTime() / 1000 - Number(row.lastMsg) <= activeWindowSec;
    return { active: Boolean(isRecent && messages.length > 0), messages };
  }

  /**
   * Handles a newly submitted user message:
   * - Always saves the message to chat immediately.
   * - If 하루 is currently in a `can_reply: false` block (e.g. in class, showering, sleeping),
   *   defers the reply until the block ends (handled automatically by tick()).
   */
  handleUserMessage(input: string, now = new Date()): { deferred: boolean } {
    const version = ++this.userMessageVersion;
    this.cancelChat();
    const availability = this.getAvailability(now);
    if (!availability.canReply) {
      this.record("user", input);
      this.lastUnavailableReason = availability.reason;
      return { deferred: true };
    }
    // During a brief mid-sleep wake window, do NOT blindly reply immediately:
    // let the AI judge whether the character checks the phone now or goes back to sleep.
    if (availability.currentBlock?.mid_sleep_wake) {
      this.record("user", input);
      this.lastUnavailableReason = "수면 중 잠시 깨어남";
      const wakeBlock = availability.currentBlock;
      this.enqueueBackground(async () => {
        if (version !== this.userMessageVersion) return;
        const shouldReply = await this.life.decideMidSleepReply(
          input,
          wakeBlock,
          new Date(),
        );
        if (shouldReply && version === this.userMessageVersion && !this.chatBusy && this.hasPendingUserMessage()) {
          void this.respond(undefined, {
            delayedReason: "잠깐 깨어 폰을 확인함",
          });
        }
      });
      return { deferred: true };
    }
    void this.respond(input);
    return { deferred: false };
  }

  private async buildPendingChatDigests(): Promise<void> {
    if (this.paused) return;
    const rows = this.db
      .prepare(
        "SELECT rowid AS id, t, role, body FROM chat WHERE archived = 0 AND rowid > ? ORDER BY rowid DESC LIMIT 30",
      )
      .all(this.getChatBoundary())
      .reverse() as Array<{ id: number; t: number; role: string; body: string }>;
    if (rows.length < RECENT_VERBATIM_KEEP + DIGEST_CHUNK_SIZE) return;

    this.db.prepare("DELETE FROM chat_digests WHERE end_id < ?").run(rows[0].id);

    const olderRows = rows.slice(0, rows.length - RECENT_VERBATIM_KEEP);
    const existing = this.db
      .prepare(
        "SELECT MAX(end_id) AS maxEnd FROM chat_digests WHERE start_id >= ?",
      )
      .get(rows[0].id) as { maxEnd: number | null } | undefined;
    const lastEnd = Number(existing?.maxEnd ?? 0);
    let uncovered = olderRows.filter((r) => r.id > lastEnd);
    if (uncovered.length < DIGEST_CHUNK_SIZE) return;

    const charName = this.getCharacterName();
    while (uncovered.length >= DIGEST_CHUNK_SIZE && !this.paused) {
      const chunk = uncovered.slice(0, DIGEST_CHUNK_SIZE);
      uncovered = uncovered.slice(DIGEST_CHUNK_SIZE);
      const rawLines = chunk.map((r) => {
        const who = r.role === "user" ? "사용자" : charName;
        const stamp = formatMinute(new Date(Number(r.t) * 1000));
        return `[${stamp}] ${who}: ${String(r.body).replace(/\s+/g, " ").trim()}`;
      });
      const prompt = [
        `아래 ${chunk.length}개의 채팅 메시지를 말투·어조·감탄사·문장 버릇을 완전히 제거한 건조한 제3자 사실 기록(2~4줄 불릿)으로 압축하라.`,
        `규칙:`,
        `- 누가(사용자 vs ${charName}) 말했거나 경험했는지 주체를 절대 바꾸거나 섞지 마라.`,
        `- 질문·제안·수락·거절·단순 농담·추측 여부를 사실 그대로 구분해 적어라.`,
        `- 대화체의 어미나 감탄사 없이 핵심 사실과 시각만 간결하게 남겨라.`,
        ``,
        ...rawLines,
      ].join("\n");
      try {
        const summary = (
          await this.bgGenerate(
            [
              {
                role: "system",
                content:
                  "대화 말투를 제거하고 화자별 핵심 사실만 건조하게 기록하는 대화 요약기다. 불릿 텍스트만 출력한다.",
              },
              { role: "user", content: prompt },
            ],
            { maxTokens: 260 },
          )
        ).trim();
        if (!summary) break;
        this.db
          .prepare(
            "INSERT OR REPLACE INTO chat_digests(start_id, end_id, digest, created_at) VALUES(?, ?, ?, ?)",
          )
          .run(
            chunk[0].id,
            chunk[chunk.length - 1].id,
            summary,
            formatMinute(new Date()),
          );
      } catch {
        break;
      }
    }
  }

  async respond(
    input?: string,
    options?: {
      delayedReason?: string;
      proactiveHint?: string;
      promiseNotification?: PromiseRecord;
      promiseDetailInquiry?: PromiseRecord;
      encounterWrapUp?: {
        nextBlock: ScheduleBlock;
        minutesUntil: number;
        rigidity: ScheduleRigidity;
        highTension: boolean;
      };
      encounterFarewell?: {
        nextBlock: ScheduleBlock;
        endedPromiseTitle: string;
        rigidity: ScheduleRigidity;
        highTension: boolean;
      };
    },
  ): Promise<void> {
    if (this.chatBusy) throw new Error("메시지를 작성 중이에요.");
    if (!input) {
      const needsReply = this.hasPendingUserMessage();
      if (options?.delayedReason ? !needsReply : needsReply) return;
    }
    const isProactiveCall =
      !input &&
      !options?.delayedReason &&
      !options?.promiseNotification &&
      !options?.promiseDetailInquiry &&
      !options?.encounterWrapUp &&
      !options?.encounterFarewell;
    this.chatBusy = true;
    this.chatTyping = false;
    const controller = new AbortController();
    this.chatAbort = controller;
    this.error = "";
    this.notify();
    try {
      // Sync persona.md BEFORE recording the new user message so boundaryRowId
      // marks the exact point where persona.md was modified.
      const persona = syncPersona(this.db, this.personaPath);
      if (input) {
        this.lastUnavailableReason = "";
        this.record("user", input);
      }
      if (input || options?.delayedReason) {
        this.markUserMessagesRead();
        const readToTypeDelayMs = 500 + Math.floor(Math.random() * 1500);
        await sleepWithAbort(readToTypeDelayMs, controller.signal);
        if (controller.signal.aborted) return;
      }
      this.chatTyping = true;
      this.notify();
      const now = new Date();
      const history = this.db
        .prepare(
          "SELECT rowid AS id, t, role, body FROM chat WHERE archived = 0 AND rowid>? ORDER BY rowid DESC LIMIT 30",
        )
        .all(this.getChatBoundary())
        .reverse() as Array<{
        id: number;
        t: number;
        role: string;
        body: string;
      }>;
      const plan = getDailyPlan(this.db, formatDay(now));
      const availability = getAvailability(this.db, now);


      const userPerson = getUserPerson(this.db);


      const userNamePart = userPerson.name && userPerson.name !== "사용자"
        ? `사용자 이름: ${userPerson.name}${userPerson.call_name ? ` (호칭: ${userPerson.call_name})` : " (호칭 미지정 — 이름·관계에 어울리는 자연스러운 호칭 사용)"}`
        : userPerson.call_name
          ? `사용자 호칭: ${userPerson.call_name}`
          : "사용자 이름: 미기재 (이름을 지어내거나 [User Name] 같은 플레이스홀더를 쓰지 말 것)";
      const userRelationText = `${userNamePart} | 현재 관계: ${relationLabel(userPerson.relation)} (친밀도 ${userPerson.affinity}/100, 실제 조우 ${userPerson.meet_count}회${userPerson.in_encounter ? ", 현재 직접 만나서 함께 있는 중" : ""})`;

      // Search long-term memory store based on current user input + latest messages
      const recallQuery = [
        input ?? "",
        ...history.filter(h => h.role === "user").slice(-3).map(h => h.body),
      ].join(" ");


      const charName = this.getCharacterName();
      const personaMeta = getPersonaMeta(this.db);
      const talkPersona = readPersonaFile(this.personaPath, true).content || persona.content;
      const personaHeader = talkPersona
        ? `=== 발화자 ${charName} 자신의 페르소나 ===\n${talkPersona}\n=== 페르소나 끝 ===`
        : [
            `너는 가상의 AI 친구 ${charName}다. 한국어로 자연스러운 짧은 톡 하나를 써. 사용자가 알려준 일만 기억하고 답장을 재촉하지 마.`,
            `${charName}의 신분/배경: ${this.identity}\n${charName}의 성격/말투: ${this.personality}\n${charName}의 대인 태도: ${this.attitude}`,
          ].join("\n\n");

      const presenceRule = userPerson.in_encounter
        ? "★ 현재 물리적 상태: [직접 조우 중 — 같은 공간에서 마주 보고 있음] 너와 사용자는 지금 스마트폰 문자가 아니라 실제로 만나 같은 공간에서 직접 얼굴을 보며 대화 중이다. 카톡·문자처럼 말하지 말고, 직전까지 유지해 온 존댓말·반말 어조는 급격히 바꾸지 않은 채 바로 앞에서 직접 대화하는 자연스러운 구어체로 반응하라. 행동·표정·감정도 (...)·*...* 지문 없이 오직 말투와 대사 속에 자연스럽게 녹여 표현하라."
        : "★ 현재 물리적 상태: [기록상 비대면 — 스마트폰 채팅 중] 원칙적으로 서로 떨어져 문자를 주고받는 상태이므로 대면 중인 것처럼 착각하지 마라. 상황극이나 가정 속 동행·인사는 실제 조우 근거가 아니다. 사용자가 상황극 밖에서 현재 같은 장소에 합류한 사실을 명시적으로 확인한 경우에만 대면으로 응대한다.";

      const personaDriftBlock = formatPersonaDriftBlock(
        getPersonaDrifts(this.db, -1),
      );
      const talkGuide = readMarkdownFile(this.agentTalkGuidePath).content;
      const talkGuideBlock = talkGuide
        ? `=== 채팅 대화 지침 (agent_talk.md) ===\n${talkGuide}\n=== 지침 끝 ===`
        : "";

      // 1. 100% static system prompt at messages[0] — never changes turn-to-turn so GPU KV cache stays intact
      const staticSystemContent = [
        "모든 채팅에서 각 문장의 청자, 행동 주체, 행동 대상, 실제 참여자를 내부적으로 분류한 뒤 답한다. 두 사람의 생활 방식·거주·관계 설정은 페르소나와 기록에 따르며, 동거 여부·현재 대면 여부·공동 행동 여부는 각각 근거를 확인한다.",
        "출력은 순수 대사만 작성하며 (...)·*...* 같은 괄호·별표 지문을 절대 쓰지 않는다. 행동·표정·긴장감은 지문으로 빼지 말고 말투·호흡·직접 하는 대사 속에 녹여 표현한다.",
        "이전 채팅은 현재 대화의 맥락을 파악하는 데에만 사용한다.",
        personaHeader,
        "대화에 확인할 사실이 있다면 query_db로 해당 항목을 직접 조회한다. 사용자가 직접 작성한 프로필은 read_user_profile로 확인한다. 캐릭터의 기록과 사용자 정보를 구별하며 조회가 필요 없는 대화는 바로 답한다.",
        talkGuideBlock,
      ]
        .filter(Boolean)
        .join("\n\n");

      const messages: LlmMessage[] = [
        { role: "system", content: staticSystemContent },
      ];

      // 2. Block-digested older chat facts + recent verbatim turns (breaks style-cloning loop while preserving KV cache)
      const hasDirectUserTurn =
        Boolean(input) &&
        history.length > 0 &&
        history[history.length - 1].role === "user";
      const priorHistory = hasDirectUserTurn ? history.slice(0, -1) : history;
      const directUserTurn = hasDirectUserTurn
        ? history[history.length - 1]
        : null;

      let verbatimHistory = priorHistory;
      if (priorHistory.length > RECENT_VERBATIM_KEEP) {
        const cutoffIdx = priorHistory.length - RECENT_VERBATIM_KEEP;
        const maxDigestableId = priorHistory[cutoffIdx - 1].id;
        const minWindowId = priorHistory[0].id;
        const savedDigests = this.db
          .prepare(
            `SELECT start_id, end_id, digest FROM chat_digests
             WHERE start_id >= ? AND end_id <= ?
             ORDER BY start_id ASC`,
          )
          .all(minWindowId, maxDigestableId) as Array<{
          start_id: number;
          end_id: number;
          digest: string;
        }>;
        if (savedDigests.length > 0) {
          const maxCoveredId = savedDigests[savedDigests.length - 1].end_id;
          const digestBlock = [
            `[이전 대화 사실 요약 — 아래는 문체·어투를 제거한 과거 대화 기록이므로 말투나 문장 구조는 모방하지 말고 사실·맥락만 참고할 것]`,
            ...savedDigests.map((d) => d.digest),
          ].join("\n");
          messages.push({ role: "user", content: digestBlock });
          verbatimHistory = priorHistory.filter((r) => r.id > maxCoveredId);
        }
      }

      for (const r of verbatimHistory) {
        const isUser = r.role === "user";
        messages.push({
          role: String(r.role),
          content: isUser
            ? `[${formatMinute(new Date(Number(r.t) * 1000))}] ${r.body}`
            : String(r.body)
                .replace(/\s*\*[^*\n]{1,80}\*\s*/g, " ")
                .replace(/\s*\([^)\n]{1,80}\)\s*/g, " ")
                .replace(/\r?\n(?:\s*\r?\n)+/g, " ")
                .replace(/[ \t]{2,}/g, " ")
                .trim(),
        });
      }

      const upcomingObligatory = userPerson.in_encounter
        ? getUpcomingObligatorySchedule(this.db, now)
        : null;
      const highTensionNow = userPerson.in_encounter && isEncounterHighTension(this.db);
      let encounterCountdownHint = "";
      if (upcomingObligatory && upcomingObligatory.minutesUntil <= 10) {
        const { nextBlock, minutesUntil, rigidity } = upcomingObligatory;
        if (highTensionNow) {
          if (rigidity === "personal_flex") {
            encounterCountdownHint = `[감정 고조 + 개인 일정 임박] 약 ${minutesUntil}분 뒤(${nextBlock.start})에 개인 일정('${nextBlock.title}')이 예정돼 있지만 지금 감정이 고조된 순간이다. 페르소나 성격에 맞춰 규칙적인 편이면 시간을 의식하며 아쉬워하고, 감정적·애착이 강한 편이면 일정을 살짝 미루려는 태도로 자연스럽게 반응하라.`;
          } else if (rigidity === "social") {
            encounterCountdownHint = `[감정 고조 + 가족·타인 일정 임박] 약 ${minutesUntil}분 뒤(${nextBlock.start})에 '${nextBlock.title}' 일정이 있지만 지금 분위기가 고조돼 바로 끊기 아쉽다. 페르소나 성격에 맞춰 현실적인 갈등과 여운을 담아 반응하라.`;
          } else {
            encounterCountdownHint = `[감정 고조 + 절대 고정 일정 임박] 약 ${minutesUntil}분 뒤(${nextBlock.start})에 빠질 수 없는 일정('${nextBlock.title}')이 있어 곧 가야 한다. 딱딱하게 끊지 말고 고조된 감정의 여운과 솔직한 아쉬움을 담아 마무리로 이어가라.`;
          }
        } else if (minutesUntil >= 4) {
          encounterCountdownHint = `[만남 마무리 빌드업] 약 ${minutesUntil}분 뒤(${nextBlock.start})에 '${nextBlock.title}' 일정이 있다. 아직 바로 헤어질 시간은 아니지만, 대화 속에 아쉬운 기색을 자연스럽게 살짝 내비쳐라.`;
        } else if (minutesUntil >= 1) {
          encounterCountdownHint = `[작별 제안 타이밍] 이제 ${minutesUntil}분 뒤(${nextBlock.start})면 '${nextBlock.title}' 시간이다. 대화에서 먼저 자연스럽게 작별을 제안하라.`;
        }
      }

      const currentTime = `현재 시각: ${formatMinute(now)} (${periodLabel(getPeriod(now))})`;
      const queries = {
        userProfile: () => {
          const userProfile = readUserProfile(this.userProfilePath);
          const userProfileBlock = userProfile
            ? `=== 사용자 정보 (user.md) ===\n${userProfile}\n=== 사용자 정보 끝 ===`
            : "사용자 프로필에 입력된 개인 정보가 없다.";
          return userProfileBlock;
        },
        state: () => {
          const logs = getRecentLifeLogs(this.db, 6).reverse();
          const charLocation = personaMeta?.character_location || "";
          const locationText = charLocation
            ? `생활 위치 참고: ${charLocation} (지명이나 과한 상황 연출을 일부러 내비치지 말 것)`
            : "";
          const latestLog = logs[logs.length - 1];
          const activeFatigue = getSleepFatigueState(this.db);
          const currentStateParts = [
            currentTime,
            `현재 일정의 주체: ${charName}. 일정상 현재 장소: ${availability.currentSubBlock?.location || availability.currentBlock?.location || "미기재"}`,
            availability.currentBlock
              ? `진행 중 일정: [${availability.currentBlock.start}~${availability.currentBlock.end}] ${availability.currentBlock.title}${availability.currentSubBlock ? ` > [${availability.currentSubBlock.start}~${availability.currentSubBlock.end}] ${availability.currentSubBlock.title}` : ""}${availability.currentBlock.mid_sleep_wake ? " (수면 도중 잠시 깨어난 상태)" : ""}`
              : "",
            activeFatigue?.active
              ? `컨디션 디버프: ${activeFatigue.reason} (하루 종일 피곤하고 졸린 상태, 오늘 밤 ${activeFatigue.target_early_bedtime} 무렵 일찍 취침 예정)`
              : "",
            latestLog
              ? `과거 일기 [${latestLog.occurred_at}]: ${latestLog.activity} / 당시 기분: ${latestLog.mood}`
              : "",
          ].filter(Boolean);
          const currentStateText = currentStateParts.length
            ? `현재 캐릭터 상태:\n- ${currentStateParts.join("\n- ")}`
            : "";
          return [currentStateText, locationText].join("\n");
        },
        schedule: () => {
          const scheduleText = availability.currentBlock
            ? `현재 일과: [${availability.currentBlock.start}~${availability.currentBlock.end}] ${availability.currentBlock.title} — ${availability.currentBlock.detail}` +
              (availability.nextBlock
                ? `\n다음 예정: [${availability.nextBlock.start}~${availability.nextBlock.end}] ${availability.nextBlock.title}`
                : "")
            : plan
              ? `오늘의 테마 (${plan.day}): ${plan.theme}`
              : "오늘의 계획: 아직 세우지 않음";
          const curOrder = availability.currentBlock?.order ?? -1;
          const visibleBlocks =
            plan && plan.blocks.length
              ? curOrder > 0
                ? plan.blocks.filter((b, idx) => (b.order ?? idx) >= curOrder - 1)
                : plan.blocks
              : [];
          const fullTimetableText =
            plan && visibleBlocks.length
              ? `오늘 일과표 (${plan.day} · 직전=마친 활동 / ★현재=진행 중 / 예정=아직 겪지 않은 계획):\n` +
                visibleBlocks
                  .map((b, idx) => {
                    const ord = b.order ?? idx;
                    const status =
                      curOrder >= 0
                        ? ord < curOrder
                          ? "직전"
                          : ord === curOrder
                            ? "★현재"
                            : "예정"
                        : "예정";
                    const tags = [
                      status,
                      b.is_fixed ? "고정" : "",
                      b.from_promise ? "약속" : "",
                      !b.can_reply ? "연락불가" : "",
                    ]
                      .filter(Boolean)
                      .join(",");
                    const subLine =
                      ord === curOrder && b.sub_blocks?.length
                        ? "\n" +
                          b.sub_blocks
                            .map(
                              (sb) =>
                                `  · ${sb.start}~${sb.end} ${sb.title}${!sb.can_reply ? " [연락불가]" : ""}`,
                            )
                            .join("\n")
                        : "";
                    return `- [${tags}] ${b.start}~${b.end} ${b.title}${subLine}`;
                  })
                  .join("\n")
              : scheduleText;
          const activeRoutines = getActiveFixedRoutines(this.db, formatDay(now));
          const fixedRoutinesText = activeRoutines.length
            ? "주간 고정 일정 (일일 계획과 다를 경우 고정 일정 우선):\n" +
              activeRoutines
                .map(
                  (r) =>
                    `- ${r.name} (${r.category}, ${r.days.join("·")} ${r.start_time}~${r.end_time}${r.end_day ? `, ~${r.end_day}` : ""}): ${r.detail}`,
                )
                .join("\n")
            : "";
          return [fullTimetableText, fixedRoutinesText].filter(Boolean).join("\n");
        },
        map: () => formatWorldMapBlock(getWorldMap(this.db)),
        relationship: () => `현재 관계 상태 (과거 기억보다 현재 상태 우선): ${userRelationText}`,
        details: () => {
          const personaDetailsBlock = formatPersonaDetailsBlock(
            getPersonaDetails(this.db, 16),
          );
          return [personaDetailsBlock, formatPersonaBodyBlock(getPersonaBody(this.db)), formatBackstoryBlock(getPersonaBackstories(this.db, 10))].filter(Boolean).join("\n");
        },
        promises: () => {
          const promises = getUpcomingPromises(this.db, formatDay(now), 8);
          const promisesText = promises.length
            ? "약속 기록 (시각·세부 내용이 비어 있으면 아직 미확정):\n" +
              promises
                .map(
                  (p) =>
                    `- [${p.target_day}${p.start_time ? ` ${p.start_time}${p.end_time ? `~${p.end_time}` : ""}` : " · 시각 미정"}] ${p.title}: ${p.detail}`,
                )
                .join("\n")
            : "";
          return promisesText;
        },
        people: () => {
          const people = getPeople(this.db, 12).filter(person => !person.is_user);
          const peopleText = people.length
            ? `주변 인물 (${charName} 기준 관계):\n` +
              people
                .map((p) => {
                  const callTag =
                    p.call_name && p.call_name !== p.name ? `(${p.call_name})` : "";
                  const traits = [
                    p.role,
                    relationLabel(p.relation),
                    p.personality || "",
                  ]
                    .filter(Boolean)
                    .join("/");
                  return `- ${p.name}${callTag} [${traits}]${p.note ? `: ${p.note}` : ""}`;
                })
                .join("\n")
            : "";
          return peopleText;
        },
        memory: () => {
          const memories = this.memory.recall(recallQuery, 6);
          return [this.memory.formatRecallBlock(memories), this.memory.archivedUserQuotes(memories)].filter(Boolean).join("\n");
        },
        journal: () => {
          const logs = getRecentLifeLogs(this.db, 6).reverse();
          const logsText = logs.length
            ? `개인 일상 기록 (${charName} 자신이 겪은 활동·내면 기록이며 채팅 발언이 아님):\n` +
              logs
                .map((e) => {
                  const who = e.people.length
                    ? ` [${e.people.map((p) => p.name).join(",")}]`
                    : "";
                  const body = (e.detail || e.scene).slice(0, 140);
                  return `- [${e.occurred_at.slice(11)}] ${e.activity}${who}: ${body} (${e.mood})`;
                })
                .join("\n")
            : "개인 일상 기록: 없음";
          return logsText;
        },
      };
      const isTravelBlock = (b: ScheduleBlock): boolean =>
        Boolean(b.location?.includes("→") || /이동|등교|하교|귀가|출근|퇴근/.test(b.title));
      const remainingScheduleSummary = (() => {
        if (!plan || !plan.blocks.length) return "";
        const curOrder = availability.currentBlock?.order ?? -1;
        const upcoming = (curOrder >= 0
          ? plan.blocks.filter((b, idx) => (b.order ?? idx) >= curOrder)
          : plan.blocks
        ).slice(0, 7);
        if (!upcoming.length) return "";
        const lines = upcoming.map((b, idx) => {
          const ord = b.order ?? idx;
          const isCur = curOrder >= 0 && ord === curOrder;
          const tags = [
            isCur ? "★현재" : "예정",
            b.is_fixed || b.is_routine ? "고정" : "",
            b.from_promise ? "약속" : "",
            isTravelBlock(b) ? "이동" : "",
            !b.can_reply ? "연락불가" : "",
          ].filter(Boolean).join(",");
          const loc = b.location ? ` (${b.location})` : "";
          const sub =
            isCur && b.sub_blocks?.length
              ? "\n" +
                b.sub_blocks
                  .map(
                    (sb) =>
                      `  · ${sb.start}~${sb.end} ${sb.title}${sb.location ? ` (${sb.location})` : ""}${!sb.can_reply ? " [연락불가]" : ""}`,
                  )
                  .join("\n")
              : "";
          return `- [${tags}] ${b.start}~${b.end} ${b.title}${loc}${sub}`;
        });
        return `오늘 남은 일과 요약 (${plan.day} · ★현재=진행 중 / 예정=아직 겪지 않은 계획 / 이동=장소 이동):\n${lines.join("\n")}`;
      })();

      const lastPrior = priorHistory[priorHistory.length - 1];
      let timeGapNotice = "";
      if (lastPrior) {
        const lastDate = new Date(Number(lastPrior.t) * 1000);
        const gapSec = Math.max(0, now.getTime() / 1000 - Number(lastPrior.t));
        const dayChanged = formatDay(lastDate) !== formatDay(now);
        if (gapSec >= 2 * 3600 || dayChanged) {
          const totalMin = Math.round(gapSec / 60);
          const days = Math.floor(totalMin / 1440);
          const hours = Math.floor((totalMin % 1440) / 60);
          const mins = totalMin % 60;
          const gapLabel =
            days > 0
              ? `${days}일 ${hours}시간`
              : hours > 0
                ? `${hours}시간${mins > 0 ? ` ${mins}분` : ""}`
                : `${totalMin}분`;
          timeGapNotice = `[시간 경과: 직전 대화(${formatMinute(lastDate)})로부터 ${gapLabel}${dayChanged ? " (날짜 변경)" : ""}이 지났다. 이전 대화의 상황은 이미 지나간 시점이므로 방금 이어진 일처럼 말하지 말고 현재 시각·장소·상태에 맞춰 자연스럽게 대화를 이어가라.]`;
        }
      }

      const personaDetailsSummary = formatPersonaDetailsBlock(
        getPersonaDetails(this.db, 20),
      );
      const personalHobbyHint = isPersonalHobbiesEnabled(this.db)
        ? "개인 취미·관심사 활성: persona.md에 적힌 관심사 외에도 위 취향·개인 디테일에 있는 개인 취미·관심사를 일상과 대화 화제로 자연스럽게 꺼내 즐길 수 있다."
        : "";
      const dynamicStateContent = [currentTime, timeGapNotice, userRelationText, remainingScheduleSummary, this.life.academicSummary(now), presenceRule, encounterCountdownHint, personaDriftBlock, personaDetailsSummary, personalHobbyHint, sleepGrogginessPrompt(this.db, now)]
        .filter(Boolean).join("\n");

      const isProactive = !input && !options?.delayedReason;
      const lastUserEntry = [...history]
        .reverse()
        .find((h) => h.role === "user");
      let tailTrigger = "";
      if (directUserTurn) {
        const stamp = formatMinute(new Date(Number(directUserTurn.t) * 1000));
        tailTrigger = userPerson.in_encounter
          ? `[방금 사용자가 직접 한 말 (${stamp}) — 지금 같은 공간에서 마주 보고 있음]\n사용자: ${directUserTurn.body}\n\n→ 위는 사용자가 방금 한 말이다. 사용자의 문장이나 제안을 말투만 바꿔 그대로 따라 하지 말고, 네 입장에서의 반응·대답으로 자연스럽게 이어가라.`
          : `[방금 사용자가 한 말 (${stamp}) — 현재 기록상 비대면. 상황극·가정 속 인사나 접촉은 채팅으로 유지한다. 사용자가 상황극 밖에서 실제 합류를 명시적으로 확인한 경우에만 대면으로 응대한다]\n사용자: ${directUserTurn.body}\n\n→ 위는 사용자가 방금 한 말이다. 사용자의 문장이나 제안을 말투만 바꿔 그대로 따라 하지 말고 네 입장에서 바로 반응하라.`;
      } else if (options?.delayedReason) {
        let timeGapNote = "";
        if (lastUserEntry) {
          const sentAt = new Date(Number(lastUserEntry.t) * 1000);
          const diffMin = Math.max(
            0,
            Math.round((now.getTime() - sentAt.getTime()) / 60000),
          );
          const gapText =
            diffMin >= 60
              ? `${Math.floor(diffMin / 60)}시간 ${diffMin % 60}분`
              : `${diffMin}분`;
          timeGapNote = `사용자는 ${formatMinute(sentAt)}에 위 메시지를 보냈고, 지금(${formatMinute(now)})은 그로부터 ${gapText}이 지난 시점이다. `;
        }
        tailTrigger = `[미응답 메시지에 대한 답장] ${timeGapNote}확인된 지연 사유: ${this.lastUnavailableReason || (options.delayedReason === "미응답 확인" ? "미기록" : options.delayedReason)}.`;
      } else if (options?.encounterWrapUp) {
        const { nextBlock, minutesUntil, rigidity, highTension } =
          options.encounterWrapUp;
        const moodNote = highTension
          ? rigidity === "hard_fixed"
            ? "지금 감정이 고조돼 있어 정말 가기 싫지만 빠질 수 없는 일정이라 어쩔 수 없이 일어나야 하는 여운과 아쉬움을 담아 "
            : "지금 감정이 고조돼 있어 아쉽고 발이 안 떨어지지만 더 미루기 어려워진 마음을 담아 "
          : "";
        tailTrigger = `[상황 알림 — 작별 제안 (${minutesUntil}분 뒤 다음 일정)] 지금 사용자와 직접 만나 함께 있지만, 이제 약 ${minutesUntil}분 뒤(${nextBlock.start})면 '${nextBlock.title}' 시간이다. ${moodNote}갑작스럽게 끊지 말고 "${nextBlock.title}" 시간 다 돼가서 슬슬 가봐야 할 것 같다고 페르소나 성격에 맞게 자연스럽게 먼저 작별을 제안하라.`;
      } else if (options?.encounterFarewell) {
        const { nextBlock, endedPromiseTitle, rigidity, highTension } =
          options.encounterFarewell;
        const moodNote = highTension
          ? rigidity === "hard_fixed"
            ? "고조된 감정의 여운을 안은 채 지각하면 안 돼서 급히 일어나며 아쉬움을 담아 "
            : "방금까지의 진한 여운을 남긴 채 아쉬워하며 "
          : "";
        tailTrigger = `[상황 알림 — 최종 작별 · 다음 일정 시작] 이제 '${nextBlock.start}~${nextBlock.end} ${nextBlock.title}' 시간이 되어 진짜로 이동해야 한다${endedPromiseTitle ? ` ('${endedPromiseTitle}' 마무리)` : ""}. ${moodNote}"${nextBlock.title}" 때문에 이만 진짜 가보겠다고 페르소나 성격과 감정에 맞게 자연스럽게 마지막 작별 인사를 건네라.`;
      } else if (options?.promiseDetailInquiry) {
        const p = options.promiseDetailInquiry;
        tailTrigger = `[상황 알림 — 미정 약속 디테일 확인] 다가오는 ${p.target_day}에 사용자와 "${p.title}" (${p.detail}) 약속을 잡아두었지만, 아직 구체적인 만남 시각이나 세부 계획이 정해지지 않았다. 직전 내 메시지는 이미 전송됐으니 반복·재작성하지 말고, 네가 임의로 시간을 정하지 않은 채 사용자에게 몇 시쯤 만날지·어떻게 할지만 자연스럽게 1~2문장으로 새로 물어봐라.`;
      } else if (options?.promiseNotification) {
        const p = options.promiseNotification;
        tailTrigger = `[예약 연락] 현재 ${formatMinute(now)}, 약속 "${p.title}" (${p.detail})의 시각이다. 합의된 연락 목적과 확인된 각자의 상태에 맞춰 먼저 말을 건다. 도착·합류·공동 활동의 시작은 실제 확인된 범위에서만 언급한다.`;
      } else if (isProactive) {
        tailTrigger = options?.proactiveHint
          ? `[상황 알림] 일상을 보내다 문득 먼저 톡을 보내고 싶어졌다. 떠올린 화제: "${options.proactiveHint}". 단, 직전 내 메시지와 같은 화제·같은 예정 일정 얘기가 겹치면 반복하지 말고 현재 활동이나 일상 속 다른 생각·취미로 화제를 전환하라.`
          : `[상황 알림] 최근 활동이나 일상 속 소소한 생각·관심사로 자연스럽게 먼저 말을 건넨다. 직전 내 메시지에서 이미 꺼낸 화제나 같은 예정 일정 이야기는 반복하지 말고 겹치지 않는 새로운 화제를 고른다.`;
      }

      const recentAssistantTurns = priorHistory
        .filter((r) => r.role === "assistant")
        .slice(-3);
      const structureVariationHint = input
        ? buildStructureVariationHint(recentAssistantTurns)
        : "";
      const deliveryContext = input ? "사용자 메시지에 대한 직접 답장"
        : options?.delayedReason ? "아직 답하지 않은 사용자 메시지에 대한 지연 답장"
        : "캐릭터가 먼저 시작하는 새 톡. 미응답 사용자 메시지 없음. 직전에 이미 보낸 내 메시지를 반복·수정·재작성하거나 지난 대화에 뒤늦게 답·사과하지 말고, 새 화제·안부·나중에 볼 짧은 메시지 등 이전 발언과 겹치지 않는 내용만 자연스럽게 보낸다.";
      messages.push({
        role: "user",
        content: [dynamicStateContent, tailTrigger, structureVariationHint, `발송 목적: ${deliveryContext}`].filter(Boolean).join("\n\n"),
      });

      // Some chat templates require alternating roles. Preserve every timestamp
      // and the latest trigger while representing consecutive texts as one turn.
      const turns: LlmMessage[] = [];
      for (const message of messages) {
        const previous = turns.at(-1);
        if (message.role === "user" && previous?.role === "user") {
          previous.content += "\n\n" + message.content;
        } else {
          turns.push({ ...message });
        }
      }
      const rawReply = await this.generate(turns, {
        queries,
        signal: controller.signal,
        thinking: true,
      });
      if (controller.signal.aborted) return;
      // If a user message arrived while a spontaneous proactive message was generating, drop the stale proactive text
      if (isProactiveCall && this.hasPendingUserMessage()) return;
      let replyText = rawReply
        .replace(/^\s*(?:\[\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}\]\s*)+/g, "")
        // Strip any parenthetical / asterisk stage directions reliably
        .replace(/\s*\*[^*\n]{1,80}\*\s*/g, " ")
        .replace(/\s*\([^)\n]{1,80}\)\s*/g, " ")
        // Collapse blank lines (\n\n) so replies never split into spaced-out multi-paragraph essays
        .replace(/\r?\n(?:\s*\r?\n)+/g, "\n")
        .replace(/[ \t]{2,}/g, " ")
        .replace(/[ \t]+\n/g, "\n")
        .trim();
      if (personaMeta?.forbid_emoji) {
        replyText = replyText
          .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, "")
          .replace(/[ \t]{2,}/g, " ")
          .replace(/[ \t]+\n/g, "\n")
          .trim();
      }
      const finalReply = replyText || rawReply;
      // Drop unsolicited proactive/inquiry replies that repeat the same nuance already expressed recently
      if (isProactiveCall || options?.promiseDetailInquiry) {
        const recentAssistantBodies = history.filter(row => row.role === "assistant").slice(-4).map(row => row.body);
        if (isRedundantProactiveReply(finalReply, recentAssistantBodies)) {
          return;
        }
      }
      this.record("assistant", finalReply, isProactive);
      if (input || options?.delayedReason) this.lastUnavailableReason = "";
      if (options?.promiseNotification) markPromiseNotified(this.db, options.promiseNotification.id);
      if (options?.promiseDetailInquiry)
        this.db.prepare("UPDATE promises SET detail_asked = 1 WHERE id = ?").run(options.promiseDetailInquiry.id);

      // Serialized background queue after user chat turn (keeps 1 llama-server slot free for chat):
      // 1) Evaluate user affinity & in-person encounter state
      // 2) If chat looks like it made/changed/cancelled a promise, update schedule
      if (input || options?.delayedReason) {
        const batchSize = Number(this.db.prepare(`SELECT count(*) AS n FROM chat WHERE rowid >
          MAX(?, COALESCE((SELECT rowid FROM chat WHERE role='assistant' ORDER BY rowid DESC LIMIT 1 OFFSET 1), 0))`).get(this.getChatBoundary())?.n);
        const exchange = this.getRecentChatSummary(batchSize + 6);
        exchange.splice(exchange.length - batchSize, 0, "[이번 평가 대상 시작]");

        const evalQueuedAt = Date.now();
        this.enqueueBackground(async () => {
          const wasEnc = getUserPerson(this.db).in_encounter;
          await this.life.evaluateUserInteraction(exchange, new Date(), () => this.lastScheduleFarewellMs <= evalQueuedAt);
          this.notify();
          if (this.lastScheduleFarewellMs > evalQueuedAt) {
            this.db.prepare("UPDATE people SET in_encounter = 0 WHERE is_user = 1").run();
            return;
          }
          const nowEnc = getUserPerson(this.db).in_encounter;
          if (!wasEnc && nowEnc) {
            this.db
              .prepare(
                "UPDATE chat SET in_encounter = 1 WHERE rowid IN (SELECT rowid FROM chat ORDER BY rowid DESC LIMIT 2)",
              )
              .run();
          } else if (wasEnc && !nowEnc) {
            // 만남 중 약속 종료 전에 사용자와 미리 헤어진 경우 -> 조기 종료 시각을 일상 계획과 약속에 반영 (자동 작별 채팅 미트리거)
            const trimmed = endActivePromiseEarly(this.db, new Date());
            if (trimmed) this.notify();
          }
        });
      }
      if (input) {
        const promiseExchange = this.getRecentChatSummary(6);
        this.enqueueBackground(async () => {
          this.planUpdating = true;
          this.planUpdatingLabel = `${this.getCharacterName()} 계획 검토 중…`;
          this.notify();
          try {
            await this.life.extractAndApplyPromises(promiseExchange, new Date());
          } finally {
            this.planUpdating = false;
            this.planUpdatingLabel = "";
            this.notify();
          }
        });
      }
      this.enqueueBackground(async () => {
        await this.buildPendingChatDigests();
      }, "chatDigest");
    } catch (err) {
      if (controller.signal.aborted) return;
      this.error = err instanceof Error ? err.message : "모델 연결 실패";
      this.retryAfter = Date.now() + 120_000;
    } finally {
      if (this.chatAbort === controller) {
        this.chatAbort = null;
        this.chatBusy = false;
        this.chatTyping = false;
        this.notify();
      }
    }
  }

  private canSendProactive(now: Date, mode: "scene" | "fallback"): boolean {
    if (this.chatBusy || this.hasPendingUserMessage()) return false;
    const availability = this.getAvailability(now);
    if (!availability.canReply || availability.currentBlock?.is_sleep) return false;

    const user = getUserPerson(this.db);
    const policy = getProactivePolicy(user.affinity, user.is_dating);
    const minGapSec = mode === "fallback" ? policy.fallbackGapSec : policy.minGapSec;
    if (minGapSec === null) return false;

    const midnight = new Date(now).setHours(0, 0, 0, 0) / 1000;
    const stats = this.db
      .prepare(
        "SELECT MAX(t) AS last, COUNT(CASE WHEN proactive=1 AND t>=? THEN 1 END) AS sent FROM chat",
      )
      .get(midnight) as { last: number | null; sent: number };

    if (Number(stats.sent) >= policy.maxDaily) return false;
    const sessionStarted = Number(this.db.prepare("SELECT value FROM settings WHERE name='chat_session_reset_at'").get()?.value ?? 0);
    if (now.getTime() / 1000 - sessionStarted < minGapSec) return false;

    if (
      stats.last !== null &&
      now.getTime() / 1000 - Number(stats.last) < minGapSec
    ) {
      return false;
    }
    return true;
  }

  private handleLifeResult(result: LifeStepResult | null): void {
    if (
      result?.kind === "event" &&
      result.wakeWantsReply &&
      !this.chatBusy &&
      this.hasPendingUserMessage()
    ) {
      void this.respond(undefined, {
        delayedReason: "수면 도중 잠시 깨어 폰을 확인함",
      });
    } else if (
      result?.kind === "event" &&
      result.wantsToContactUser &&
      this.canSendProactive(new Date(), "scene")
    ) {
      void this.respond(undefined, { proactiveHint: result.contactHint });
    }
  }

  private async runLifeStep(now: Date): Promise<void> {
    if (this.lifeBusy) return;
    this.lifeBusy = true;
    const dueAction = this.life.getDueAction(now);
    const isPlanAction = dueAction === "plan";
    if (isPlanAction) {
      this.planUpdating = true;
      this.planUpdatingLabel = `${this.getCharacterName()} 계획 작성 중…`;
    }
    this.error = "";
    this.notify();
    try {
      const result = await this.life.step(
        this.profile,
        this.getActiveChatContext(now),
        now,
      );
      this.handleLifeResult(result);
    } catch (err) {
      this.error = err instanceof Error ? err.message : "일상 시뮬레이션 실패";
      this.retryAfter = Date.now() + 120_000;
    } finally {
      this.lifeBusy = false;
      if (isPlanAction) {
        this.planUpdating = false;
        this.planUpdatingLabel = "";
      }
      this.notify();
    }
  }

  private isChatIdle(now: Date, idleSec = 180): boolean {
    if (this.chatBusy) return false;
    const row = this.db
      .prepare("SELECT MAX(t) AS lastMsg FROM chat")
      .get() as { lastMsg: number | null } | undefined;
    if (!row || row.lastMsg === null) return true;
    return now.getTime() / 1000 - Number(row.lastMsg) >= idleSec;
  }

  private async runMemoryMaintenance(
    now: Date,
    consolidate: boolean,
  ): Promise<void> {
    if (this.memoryBusy) return;
    this.memoryBusy = true;
    try {
      const personaContent = getEffectivePersona(this.db, this.personaPath).content;
      const charName = this.getCharacterName();
      if (consolidate) {
        await this.memory.consolidate(personaContent, charName, now);
      } else {
        await this.memory.decayPass(personaContent, charName, now);
      }
      decayBackstoryMemories(this.db, now);
      this.lastDecayCheckMs = now.getTime();
      this.notify();
    } catch {
      // Background memory maintenance errors should not disrupt active chat
    } finally {
      this.memoryBusy = false;
    }
  }

  private async runDayRolloverMemoryMaintenance(
    now: Date,
    today: string,
  ): Promise<void> {
    if (this.memoryBusy) return;
    this.memoryBusy = true;
    try {
      const personaContent = getEffectivePersona(this.db, this.personaPath).content;
      const charName = this.getCharacterName();
      if (this.memory.hasUnarchivedBeforeDay(today)) {
        // 자정 무렵 대화가 이어지는 중(최근 2시간 이내 대화)이면 최근 12개는 맥락 보호, 대화가 이미 끝났으면 어제 대화 전부 이관
        const keepLiveChat = this.isChatIdle(now, 7200) ? 0 : 12;
        await this.memory.consolidate(personaContent, charName, now, {
          beforeDay: today,
          keepLiveChat,
          keepLiveLife: 0,
        });
      } else if (getMemoryCount(this.db) > 0) {
        await this.memory.decayPass(personaContent, charName, now);
      }
      decayBackstoryMemories(this.db, now);
      this.db
        .prepare(
          "INSERT INTO settings(name, value) VALUES('last_memory_rollover_day', ?) ON CONFLICT(name) DO UPDATE SET value=excluded.value",
        )
        .run(today);
      this.lastDecayCheckMs = now.getTime();
      this.notify();
    } catch {
      // Background memory maintenance errors should not disrupt active chat
    } finally {
      this.memoryBusy = false;
    }
  }

  tick(connected: boolean, now = new Date()): void {
    if (this.paused) return;
    const hasPreparedScene = this.checkPreparedScene(now);
    const today = formatDay(now);
    if (this.lastArchivedDay !== today) {
      this.lastArchivedDay = today;
      const pDone = archivePastPromises(this.db, today);
      const rDone = archiveExpiredRoutines(this.db, today);
      if (pDone > 0 || rDone > 0) this.notify();
    }

    if (!connected || +now < this.retryAfter) return;

    const availability = this.getAvailability(now);
    if (!availability.canReply && this.hasPendingUserMessage()) {
      this.lastUnavailableReason = availability.reason;
    }

    // 0-0. persona.md + user.md 메타데이터(이름/풀네임/지역/성별/이모지규칙/사용자이름) AI 단일 추출 및 기록
    const combinedMetaHash = this.getCombinedMetaHash();
    const curMeta = getPersonaMeta(this.db);
    if (combinedMetaHash && (!curMeta || curMeta.hash !== combinedMetaHash)) {
      this.enqueueBackground(async () => {
        await this.life.syncPersonaMeta();
        this.notify();
      }, "syncMeta");
    }

    // 0-a. 페르소나 및 거주 국가 특성 기반 초기 가족 구성원 AI 설계 (최초 1회)
    const familyDone = String(
      this.db
        .prepare("SELECT value FROM settings WHERE name='family_initialized'")
        .get()?.value ?? "",
    );
    const currentPersonaHash = this.getPersonaHash();
    if (currentPersonaHash && familyDone !== "1") {
      this.enqueueBackground(async () => {
        await this.life.initializeFamilyMembers(now);
        this.notify();
      }, "initFamily");
    }

    // 0. 페르소나 기반 사용자 초기 조우 횟수·친밀도 자동 추정 (최초 1회만 실행, 이후 페르소나 수정 시 덮어쓰지 않음)
    const savedInitHash = String(
      this.db
        .prepare("SELECT value FROM settings WHERE name='user_relation_persona_hash'")
        .get()?.value ?? "",
    );
    if (currentPersonaHash && !savedInitHash) {
      this.enqueueBackground(async () => {
        await this.life.estimateInitialUserRelation(now);
      }, "initUser");
    }

    // 0-b. 페르소나 기반 루틴 초기 구성 (최초 1회)
    const routinesDone = String(
      this.db
        .prepare("SELECT value FROM settings WHERE name='fixed_routines_initialized'")
        .get()?.value ?? "",
    );
    if (currentPersonaHash && routinesDone !== "1") {
      this.enqueueBackground(async () => {
        await this.life.initializeFixedRoutines(now);
      }, "initRoutines");
    }

    // 0-c. 생활권 가상 지도 초기 구성 (최초 1회)
    const mapDone = String(
      this.db
        .prepare("SELECT value FROM settings WHERE name='world_map_initialized'")
        .get()?.value ?? "",
    );
    if (currentPersonaHash && mapDone !== "1") {
      this.enqueueBackground(async () => {
        await this.life.initializeWorldMap(new Date());
      }, "initMap");
    }

    // 0-d. 체형·신체·보폭 정보 추출/추론 및 생활 지도 도보 시간 동기화 (persona.md 변경 시 자동 재동기화)
    const curBody = getPersonaBody(this.db);
    if (currentPersonaHash && (!curBody || curBody.persona_hash !== currentPersonaHash)) {
      this.enqueueBackground(async () => {
        await this.life.syncPersonaBody(new Date());
        this.notify();
      }, "syncBody");
    }

    // 0-e. persona.md의 비선호 항목 추출 및 동기화 (persona.md 변경 시 자동 재동기화)
    const dislikesHash = String(
      this.db
        .prepare("SELECT value FROM settings WHERE name='persona_dislikes_hash'")
        .get()?.value ?? "",
    );
    if (currentPersonaHash && dislikesHash !== currentPersonaHash) {
      this.enqueueBackground(async () => {
        const added = await this.life.initializePersonaDislikes(new Date());
        if (added > 0) this.notify();
      }, "initDislikes");
    }

    // 0-f. 개인 취미·관심사 확장 옵션이 켜져 있으면 페르소나에 맞는 3~4개 취미·관심사 자동 구성
    if (currentPersonaHash && isPersonalHobbiesEnabled(this.db)) {
      const hobbiesHash = String(
        this.db
          .prepare("SELECT value FROM settings WHERE name='persona_hobbies_hash'")
          .get()?.value ?? "",
      );
      if (hobbiesHash !== currentPersonaHash) {
        this.enqueueBackground(async () => {
          const added = await this.life.initializePersonalHobbies(new Date());
          if (added > 0) this.notify();
        }, "initHobbies");
      }
    }

    // 1. 일상 시뮬레이션 (단일 백그라운드 큐로 직렬화 -> 채팅 슬롯 1개 상시 확보)
    if (!hasPreparedScene && this.life.getDueAction(now) !== null) {
      this.enqueueBackground(async () => {
        if (this.life.getDueAction(new Date()) !== null) {
          await this.runLifeStep(new Date());
          if (this.life.getDueAction(new Date()) === null) await this.fillSceneQueue();
        }
      }, "life");
    } else {
      this.enqueueBackground(() => this.fillSceneQueue(), "life");
    }

    // 2-a. 채팅 유휴 상태(마지막 대화 후 10분 경과)일 때 방금 끝난 사용자 채팅 세션을 반드시 요약해 일상 기록(life_log)에 남김
    if (this.isChatIdle(now, 600)) {
      const lastLoggedChatId = Number(
        this.db
          .prepare("SELECT value FROM settings WHERE name='last_logged_chat_rowid'")
          .get()?.value ?? 0,
      );
      const latestChat = this.db
        .prepare("SELECT rowid AS id, role FROM chat ORDER BY rowid DESC LIMIT 1")
        .get() as { id: number; role: string } | undefined;
      if (
        latestChat &&
        Number(latestChat.id) > lastLoggedChatId &&
        latestChat.role === "assistant"
      ) {
        this.enqueueBackground(async () => {
          const entry = await this.life.summarizeChatSessionToLifeLog(new Date());
          if (entry) this.notify();
        }, "chatToLifeLog");
      }
    }

    // 2-b-0. 날짜가 바뀔 때(다음날로 넘어갈 때) 어제 이전 기록을 기억 보관소로 이관 + 풍화 정리 (하루 1회, DB 영속화)
    if (!this.chatBusy) {
      const lastRolloverDay = String(
        this.db
          .prepare("SELECT value FROM settings WHERE name='last_memory_rollover_day'")
          .get()?.value ?? "",
      );
      if (lastRolloverDay !== today) {
        const hasPrev = this.memory.hasUnarchivedBeforeDay(today);
        const hasExistingMem = getMemoryCount(this.db) > 0;
        if (!hasPrev && !hasExistingMem) {
          this.db
            .prepare(
              "INSERT INTO settings(name, value) VALUES('last_memory_rollover_day', ?) ON CONFLICT(name) DO UPDATE SET value=excluded.value",
            )
            .run(today);
        } else {
          this.enqueueBackground(async () => {
            await this.runDayRolloverMemoryMaintenance(new Date(), today);
          }, "memory");
        }
      }
    }

    // 2-b. 유휴 상태(최근 대화 후 3분 경과)일 때 컨텍스트 압축 이관 또는 주기적 기억 풍화
    if (this.isChatIdle(now, 180)) {
      if (this.memory.shouldConsolidate()) {
        this.enqueueBackground(async () => {
          await this.runMemoryMaintenance(new Date(), true);
        }, "memory");
      } else if (
        now.getTime() - this.lastDecayCheckMs >= 30 * 60 * 1000 &&
        getMemoryCount(this.db) > 0
      ) {
        this.enqueueBackground(async () => {
          await this.runMemoryMaintenance(new Date(), false);
        }, "memory");
      }
    }

    // 2-c-00. 장시간 채팅 단절(2시간 이상 또는 날짜 변경)로 방치된 조우 상태는 작별 톡 없이 조용히 정리
    if (closeStaleEncounterIfNeeded(this.db, now, this.getChatBoundary())) {
      this.notify();
    }

    // 2-c-0. 감정 고조(high_tension) 중 유동·사회 일정 3분 이내 도달 시 -> 타임테이블을 자동으로 살짝 뒤로 미뤄 몰입 보호
    if (!this.chatBusy && !this.hasPendingUserMessage()) {
      const deferRes = deferScheduleForHighTension(this.db, now);
      if (deferRes?.deferred) {
        this.notify();
        return;
      }
    }

    // 2-c-1. 직접 만남(조우) 중 다음 필수 일정 1~3분 전 -> 조우를 유지한 채 먼저 작별을 자연스럽게 제안 (1회)
    if (
      !this.chatBusy &&
      !this.hasPendingUserMessage() &&
      this.isChatIdle(now, 20)
    ) {
      const wrapUp = getEncounterPreFarewell(this.db, now);
      if (wrapUp) {
        void this.respond(undefined, { encounterWrapUp: wrapUp });
        return;
      }
    }

    // 2-c-2. 직접 만남(조우) 도중 다음 필수 일정 시간이 되어 헤어져야 하는 경우 -> 조우 종료 후 마지막 작별 채팅 1회 발송
    //        (이미 작별 제안 후 사용자와 인사하고 헤어졌으면 in_encounter=0이므로 트리거되지 않음)
    if (
      !this.chatBusy &&
      !this.hasPendingUserMessage() &&
      this.isChatIdle(now, 20)
    ) {
      const farewell = endEncounterForNextSchedule(this.db, now);
      if (farewell) {
        this.lastScheduleFarewellMs = now.getTime();
        this.notify();
        void this.respond(undefined, { encounterFarewell: farewell });
        return;
      }
    }

    // 3. 연락 불가 시간대(수업/근무/샤워/수면 등)가 끝나고 답장 가능해졌을 때, 밀린 사용자 메시지에 자동 답장
    //    (단, 수면 도중 잠시 깬 `mid_sleep_wake` 블록에서는 무조건 즉답하지 않고 AI 판단에 맡김)
    if (
      availability.canReply &&
      !availability.currentBlock?.mid_sleep_wake &&
      !this.chatBusy &&
      this.hasPendingUserMessage()
    ) {
      void this.respond(undefined, {
        delayedReason: this.lastUnavailableReason || "미응답 확인",
      });
      return;
    }

    // 3. 예약된 약속 시각 도래 시 사용자가 먼저 말 걸지 않아도 자동 예약 채팅 발송
    //    (방금 대화가 오간 직후 45초만 피하고, 약속/도착 시각이 되면 즉시 먼저 연락해 자연스럽게 조우로 이어감)
    if (
      !this.chatBusy &&
      !this.hasPendingUserMessage() &&
      this.isChatIdle(now, 45)
    ) {
      const duePromise = getDuePromiseNotification(this.db, now);
      if (duePromise) {
        void this.respond(undefined, { promiseNotification: duePromise });
        return;
      }
    }

    // 3-b. 시간·디테일이 미정인 미래 약속에 대해 약속 직전날 전 랜덤 시점에 먼저 사용자에게 물어보기
    //      (방금 대화가 끝난 직후 바로 끼어들지 않도록 최소 30분 유휴 시 발송)
    if (
      availability.canReply &&
      !this.chatBusy &&
      !this.hasPendingUserMessage() &&
      this.isChatIdle(now, 1800)
    ) {
      const inquiryPromise = getDuePromiseDetailInquiry(this.db, now);
      if (inquiryPromise) {
        void this.respond(undefined, { promiseDetailInquiry: inquiryPromise });
        return;
      }
    }

    // 4. 백업 선톡 타이머 (친밀도 45 이상일 때만 동적 간격으로 작동)
    if (this.canSendProactive(now, "fallback")) {
      void this.respond();
    }
  }
}

