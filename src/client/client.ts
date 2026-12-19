function el<T extends HTMLElement>(id: string) {
  return document.getElementById(id) as T;
}

const shell = el("shell"),
  chat = el("chat"),
  notice = el("notice"),
  input = el<HTMLTextAreaElement>("message"),
  sendChatBtn = el<HTMLButtonElement>("sendChat"),
  cancelChatBtn = el<HTMLButtonElement>("cancelChat"),
  toggleLifeBtn = el<HTMLButtonElement>("toggleLife"),
  toggleRelationBtn = el<HTMLButtonElement>("toggleRelation"),
  toggleMapBtn = el<HTMLButtonElement>("toggleMap"),
  toggleNotifyBtn = el<HTMLButtonElement>("toggleNotify"),
  toggleLogsColBtn = el<HTMLButtonElement>("toggleLogsCol"),
  closeLifeBtn = el<HTMLButtonElement>("closeLife"),
  lifePanelEl = el("lifePanel"),
  panelBodyEl = el("panelBody"),
  panelTitleEl = el("panelTitle"),
  tabLifeBtn = el<HTMLButtonElement>("tabLife"),
  tabRelationBtn = el<HTMLButtonElement>("tabRelation"),
  tabMapBtn = el<HTMLButtonElement>("tabMap"),
  paneLifeEl = el("paneLife"),
  paneRelationEl = el("paneRelation"),
  paneMapEl = el("paneMap"),
  lifeDay = el("lifeDay"),
  lifePlanEl = el("lifePlan"),
  planUpdatingBadgeEl = el("planUpdatingBadge"),
  routineSectionEl = el("routineSection"),
  lifeRoutinesEl = el("lifeRoutines"),
  lifeMapEl = el("lifeMap"),
  lifePlacesEl = el("lifePlaces"),
  lifePromisesEl = el("lifePromises"),
  lifeUserMeEl = el("lifeUserMe"),
  lifePeopleEl = el("lifePeople"),
  driftSectionEl = el("driftSection"),
  lifeDriftsEl = el("lifeDrifts"),
  detailSectionEl = el("detailSection"),
  lifeDetailsEl = el("lifeDetails"),
  bodySectionEl = el("bodySection"),
  lifeBodyEl = el("lifeBody"),
  backstorySectionEl = el("backstorySection"),
  lifeBackstoryEl = el("lifeBackstory"),
  lifeMemoriesEl = el("lifeMemories"),
  memoryCountEl = el("memoryCount"),
  lifeLogsEl = el("lifeLogs"),
  spoilerDialog = el<HTMLDialogElement>("spoilerDialog"),
  spoilerMessageEl = el("spoilerMessage"),
  spoilerCancelBtn = el<HTMLButtonElement>("spoilerCancel"),
  spoilerConfirmBtn = el<HTMLButtonElement>("spoilerConfirm");
const dialog = el<HTMLDialogElement>("settingsDialog");
for (const popup of document.querySelectorAll("dialog")) {
  if (popup.id === "editPersonaDialog") {
    popup.setAttribute("closedby", "none");
    popup.addEventListener("cancel", event => event.preventDefault());
    continue;
  }
  popup.setAttribute("closedby", "any");
  if ("closedBy" in HTMLDialogElement.prototype) continue;
  const outside = (event: MouseEvent) => {
    const rect = popup.getBoundingClientRect();
    return event.target === popup && (event.clientX < rect.left || event.clientX >= rect.right
      || event.clientY < rect.top || event.clientY >= rect.bottom);
  };
  let startedOutside = false;
  popup.addEventListener("pointerdown", event => { startedOutside = event.button === 0 && outside(event); });
  popup.addEventListener("pointercancel", () => { startedOutside = false; });
  popup.addEventListener("click", event => {
    const dismiss = startedOutside && outside(event);
    startedOutside = false;
    if (dismiss && popup.dispatchEvent(new Event("cancel", {cancelable:true}))) popup.close();
  });
}

function confirmAction(message: string): Promise<boolean> {
  const popup = el<HTMLDialogElement>("confirmationDialog");
  el("confirmMessage").textContent = message;
  popup.returnValue = "cancel";
  popup.showModal();
  return new Promise(resolve => popup.addEventListener("close", () => resolve(popup.returnValue === "confirm"), {once:true}));
}

type PeriodId = "dawn" | "morning" | "afternoon" | "evening" | "night";
type RelationType =
  | "family"
  | "first_met"
  | "awkward"
  | "acquaintance"
  | "close"
  | "very_close"
  | "trusted"
  | "lover"
  | "soulmate";

type PlanSlot = {
  period: PeriodId;
  summary: string;
};

type WorldMapState = {
  places: Array<{
    id: number;
    name: string;
    category: string;
    is_real_landmark: boolean;
    note: string;
  }>;
  routes: Array<{
    id: number;
    from_place: string;
    to_place: string;
    distance_km: number;
    walk_min: number;
    transit_min: number;
    transit_detail: string;
  }>;
};

type FixedRoutineRecord = {
  importance?: "high" | "normal" | "low";
  id: number;
  name: string;
  category: string;
  detail: string;
  days: string[];
  start_time: string;
  end_time: string;
  can_reply: boolean;
  end_day: string;
};

type SubScheduleBlock = {
  start: string;
  end: string;
  title: string;
  detail: string;
  can_reply: boolean;
  busy_reason: string;
  location?: string;
};

type ScheduleBlock = {
  order?: number;
  day_offset?: -1 | 0;
  start: string;
  end: string;
  title: string;
  detail: string;
  can_reply: boolean;
  busy_reason: string;
  location?: string;
  from_promise?: boolean;
  mid_sleep_wake?: boolean;
  is_fixed?: boolean;
  is_routine?: boolean;
  sleep_start_unrecorded?: boolean;
  sub_blocks?: SubScheduleBlock[];
};

type PromiseRecord = {
  id: number;
  target_day: string;
  start_time: string;
  end_time: string;
  title: string;
  detail: string;
  can_reply: boolean;
  notify_user?: boolean;
  notified?: boolean;
  mode: "replace" | "insert";
  status: string;
  created_at: string;
};

type DailyPlan = {
  day: string;
  created_at: string;
  theme: string;
  blocks?: ScheduleBlock[];
  slots?: PlanSlot[];
};

type AvailabilityState = {
  canReply: boolean;
  reason: string;
  currentBlock: ScheduleBlock | null;
  nextBlock: ScheduleBlock | null;
};

type ScenePerson = {
  name: string;
  role: string;
  relation: RelationType;
};

type PersonRecord = {
  id: number;
  name: string;
  call_name?: string;
  role: string;
  gender?: string;
  personality?: string;
  speech_style?: string;
  relation: RelationType;
  note: string;
  first_met_at: string;
  last_seen_at: string;
  meet_count: number;
  affinity?: number;
  is_user?: boolean;
  in_encounter?: boolean;
  is_dating?: boolean;
  dating_since?: string;
};

type PersonaDriftRecord = {
  id: number;
  trait: string;
  category: string;
  progress: number;
  locked: boolean;
  user_agreed: boolean;
  note: string;
};

type PersonaBackstoryRecord = {
  id: number;
  period_label: string;
  topic: string;
  summary: string;
  intensity: number;
  is_core: boolean;
  decay_stage: 0 | 1 | 2 | 3 | 4;
};

type PersonaBodyRecord = {
  height_cm: number;
  weight_kg: number;
  build: string;
  stride_cm: number;
  walk_speed_kmh: number;
  inferred_fields: string[];
};

type PersonaDetailRecord = {
  id: number;
  category: "like" | "dislike" | "habit" | "detail";
  key: string;
  value: string;
  source: string;
  updated_at: string;
};

type MemoryRecord = {
  id: number;
  source: string;
  time_display: string;
  summary: string;
  keywords: string[];
  mood: string;
  intensity: number;
  is_core: boolean;
  decay_stage: 0 | 1 | 2 | 3 | 4;
};

type LifeLogEntry = {
  id: number;
  day: string;
  period: PeriodId;
  occurred_at: string;
  activity: string;
  detail: string;
  scene: string;
  scene_stage?: string;
  next_delay_minutes?: number;
  people: ScenePerson[];
  mood: string;
  intensity: number;
  keywords: string[];
  archived: number;
};

type SleepFatigueState = {
  active: boolean;
  day: string;
  sleep_hours: number;
  sleep_start: string;
  wake_time: string;
  target_early_bedtime: string;
  reason: string;
};

type State = {
  sessionId: string;
  personaEditId: string;
  preparing: boolean;
  prepareStage: string;
  prepareError: string;
  chat: { id: number; t: number; role: string; body: string; in_encounter?: number; read_by_char?: number }[];
  life: {
    day: string;
    period: PeriodId;
    plan: DailyPlan | null;
    logs: LifeLogEntry[];
    people: PersonRecord[];
    promises?: PromiseRecord[];
    memories?: MemoryRecord[];
    memoryCount?: number;
    personaDrifts?: PersonaDriftRecord[];
    personaDetails?: PersonaDetailRecord[];
    personaBody?: PersonaBodyRecord | null;
    personaBackstories?: PersonaBackstoryRecord[];
    fixedRoutines?: FixedRoutineRecord[];
    worldMap?: WorldMapState;
    availability?: AvailabilityState;
    pendingReply?: boolean;
    dailyReady?: boolean;
    inEncounter?: boolean;
    planUpdating?: boolean;
    planUpdatingLabel?: string;
    fatigueDebuff?: SleepFatigueState | null;
  };
  identity: string;
  personality: string;
  attitude: string;
  education?: string;
  characterName?: string;
  baseUrl: string;
  talkModel?: string;
  talkDevice?: "gpu" | "cpu";
  modelDirectory?: string;
  defaultModelDirectory?: string;
  dailyModel?: string;
  dailyDevice?: "gpu" | "cpu";
  dailyBaseUrl?: string;
  connected: boolean;
  dailyConnected?: boolean;
  allowPersonalHobbies?: boolean;
  busy: boolean;
  chatBusy?: boolean;
  chatTyping?: boolean;
  lifeBusy?: boolean;
  busyReason: "" | "chat" | "life";
  error: string;
};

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

type PanelTab = "life" | "relation" | "map";

let state: State | undefined;
let lastId = 0;
let lastLifeSignature = "";
let currentCharacterName = "캐릭터";
let activeTab: PanelTab = "life";
let pendingTab: PanelTab | null = null;
const mobilePanel = matchMedia("(max-width: 860px)");
let desktopLogsOpen = true;
let mobileLogsOpen = false;

function updatePanelTitle() {
  panelTitleEl.textContent =
    activeTab === "life"
      ? `${currentCharacterName}의 일상`
      : activeTab === "relation"
        ? `${currentCharacterName}의 관계`
        : `${currentCharacterName}의 생활 지도`;
}

function applyCharacterName(name: string) {
  const next = name.trim() || "캐릭터";
  if (next === currentCharacterName) return;
  currentCharacterName = next;
  document.title = `${next} · ProjectF`;
  const avatar = document.querySelector<HTMLElement>("header .avatar");
  if (avatar) avatar.textContent = next.slice(0, 1);
  const h1 = document.querySelector<HTMLElement>("#headerName");
  if (h1) h1.textContent = next;
  input.placeholder = `${next}에게 메시지`;
  updatePanelTitle();
  for (const label of chat.querySelectorAll<HTMLElement>(
    "article:not(.me) .msg-time",
  )) {
    const idx = label.textContent?.indexOf(" · ") ?? -1;
    if (idx >= 0 && label.textContent) {
      label.textContent = next + label.textContent.slice(idx);
    }
  }
}

function setPanelState(open: boolean, tab: PanelTab = activeTab) {
  activeTab = tab;
  shell.classList.toggle("life-collapsed", !open);
  const isLife = tab === "life";
  if (!open || !isLife) mobileLogsOpen = false;
  const mobile = mobilePanel.matches;
  const logsVisible = open && isLife && (mobile ? mobileLogsOpen : desktopLogsOpen);
  lifePanelEl.inert = !open;
  lifePanelEl.classList.toggle("wide-life", !mobile && logsVisible);
  panelBodyEl.classList.toggle("split-scroll", open && isLife);
  paneLifeEl.classList.toggle("logs-collapsed", !mobile && !desktopLogsOpen);
  paneLifeEl.classList.toggle("mobile-logs-open", mobile && logsVisible);
  toggleLogsColBtn.hidden = !isLife;
  toggleLogsColBtn.textContent = mobile
    ? (mobileLogsOpen ? "일상 기록 닫기" : "일상 기록 열기")
    : (desktopLogsOpen ? "일상 기록 ◀" : "일상 기록 ▶");
  closeLifeBtn.textContent = mobile ? "채팅으로" : "접기";
  toggleLogsColBtn.setAttribute("aria-expanded", String(logsVisible));
  toggleLifeBtn.setAttribute("aria-expanded", String(open && isLife));
  toggleRelationBtn.setAttribute(
    "aria-expanded",
    String(open && tab === "relation"),
  );
  toggleMapBtn.setAttribute("aria-expanded", String(open && tab === "map"));
  tabLifeBtn.setAttribute("aria-selected", String(isLife));
  tabRelationBtn.setAttribute("aria-selected", String(tab === "relation"));
  tabMapBtn.setAttribute("aria-selected", String(tab === "map"));
  paneLifeEl.hidden = !isLife;
  paneRelationEl.hidden = tab !== "relation";
  paneMapEl.hidden = tab !== "map";
  updatePanelTitle();
}

function requestOpenTab(tab: PanelTab) {
  const isOpen = !shell.classList.contains("life-collapsed");
  if (isOpen && activeTab === tab) {
    setPanelState(false, tab);
    return;
  }
  if (isOpen) {
    setPanelState(true, tab);
    return;
  }
  pendingTab = tab;
  const label = tab === "life" ? "일상" : tab === "relation" ? "관계" : "지도";
  spoilerMessageEl.textContent = `${label} 탭을 열어 내부 기록을 직접 확인하면 대화의 몰입도가 떨어질 수 있어요. 그래도 열어볼까요?`;
  spoilerDialog.showModal();
}

// Default to collapsed on load to preserve chat immersion
setPanelState(false, "life");
mobilePanel.addEventListener("change", () => {
  setPanelState(!shell.classList.contains("life-collapsed"));
});

toggleLifeBtn.onclick = () => requestOpenTab("life");
toggleRelationBtn.onclick = () => requestOpenTab("relation");
toggleMapBtn.onclick = () => requestOpenTab("map");
tabLifeBtn.onclick = () => setPanelState(true, "life");
tabRelationBtn.onclick = () => setPanelState(true, "relation");
tabMapBtn.onclick = () => setPanelState(true, "map");
toggleLogsColBtn.onclick = () => {
  if (mobilePanel.matches) mobileLogsOpen = !mobileLogsOpen;
  else desktopLogsOpen = !desktopLogsOpen;
  setPanelState(true, activeTab);
};
closeLifeBtn.onclick = () => setPanelState(false, activeTab);
spoilerCancelBtn.onclick = () => {
  pendingTab = null;
  spoilerDialog.close();
};
spoilerConfirmBtn.onclick = () => {
  const target = pendingTab ?? "life";
  pendingTab = null;
  spoilerDialog.close();
  setPanelState(true, target);
};

function parseClockMin(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return -1;
  return Number(m[1]) * 60 + Number(m[2]);
}

function getBlockAbsRange(
  block: ScheduleBlock,
  idx: number,
): [number, number] | null {
  const s = parseClockMin(block.start);
  const e = parseClockMin(block.end);
  if (s < 0 || e < 0) return null;
  const dayOffset: -1 | 0 =
    block.day_offset === -1
      ? -1
      : block.day_offset === 0
        ? 0
        : idx === 0 && s > e && e <= 12 * 60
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

const expandedPlanBlocks = new Map<string, boolean>();

function updateActiveTimetableRow() {
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  for (const li of lifePlanEl.querySelectorAll<HTMLElement>("li.timetable-row, li.sub-timetable-row")) {
    const absStart = Number(li.dataset.absStart);
    const absEnd = Number(li.dataset.absEnd);
    const active =
      Number.isFinite(absStart) &&
      Number.isFinite(absEnd) &&
      nowMin >= absStart &&
      nowMin < absEnd;
    li.classList.toggle("current", active);
  }
}

function renderLife(life: State["life"], lifeBusy = false) {
  lifeDay.textContent =
    `${life.day} · ${PERIOD_LABELS[life.period]}` +
    (life.planUpdating
      ? ` · ${life.planUpdatingLabel || `${currentCharacterName} 계획 수정 중…`}`
      : lifeBusy
        ? " · 장면 기록 중…"
        : "");
  planUpdatingBadgeEl.hidden = !life.planUpdating;
  if (life.planUpdating) {
    planUpdatingBadgeEl.textContent =
      life.planUpdatingLabel || `${currentCharacterName} 계획 수정 중…`;
  }

  const signature = JSON.stringify(life);
  if (signature === lastLifeSignature) {
    updateActiveTimetableRow();
    return;
  }
  lastLifeSignature = signature;

  if (!life.plan) {
    const empty = document.createElement("p");
    empty.className = "life-empty";
    empty.textContent = "오늘 계획을 세우는 중이거나 대기 중이에요.";
    lifePlanEl.replaceChildren(empty);
  } else {
    const card = document.createElement("div");
    card.className = "plan-card";

    const list = document.createElement("ul");
    list.className = "plan-list";
    const blocks = life.plan.blocks ?? [];
    if (blocks.length > 0) {
      const activeOrder = life.availability?.currentBlock?.order;
      blocks.forEach((block, idx) => {
        const li = document.createElement("li");
        const hasSubs = Boolean(block.sub_blocks && block.sub_blocks.length > 0);
        li.className = "timetable-row" + (hasSubs ? " has-sub-blocks" : "");
        const order = block.order ?? idx;
        const range = getBlockAbsRange(block, idx);
        li.dataset.order = String(order);
        li.dataset.start = block.start;
        li.dataset.end = block.end;
        if (range) {
          li.dataset.absStart = String(range[0]);
          li.dataset.absEnd = String(range[1]);
        }
        if (activeOrder !== undefined && order === activeOrder) {
          li.classList.add("current");
        }
        const time = document.createElement("span");
        time.className = "period-tag time-range";
        time.textContent = block.sleep_start_unrecorded
          ? `시작 미기록–${block.end}`
          : `${block.day_offset === -1 ? "전날 " : ""}${block.start}–${block.end}`;

        const body = document.createElement("div");
        body.className = "timetable-body";

        const titleRow = document.createElement("div");
        titleRow.className = "timetable-title-row";
        const title = document.createElement("span");
        title.className = "timetable-title";
        title.textContent = block.title;
        titleRow.append(title);

        if (block.is_fixed) {
          const fTag = document.createElement("span");
          fTag.className = "badge fixed-tag";
          fTag.textContent = "고정";
          titleRow.append(fTag);
        }
        if (block.is_routine) {
          const tag = document.createElement("span");
          tag.className = "badge routine-tag";
          tag.textContent = "루틴";
          titleRow.append(tag);
        }
        if (block.from_promise) {
          const pTag = document.createElement("span");
          pTag.className = "badge promise-tag";
          pTag.textContent = "약속";
          titleRow.append(pTag);
        }
        if (!block.can_reply) {
          const lock = document.createElement("span");
          lock.className = "badge busy-tag";
          lock.textContent = "연락 불가";
          titleRow.append(lock);
        }

        if (hasSubs && block.sub_blocks) {
          const blockKey = `${life.plan!.day}:${order}`;
          const savedOpen = expandedPlanBlocks.get(blockKey);
          const isOpen =
            savedOpen !== undefined
              ? savedOpen
              : activeOrder !== undefined && order === activeOrder;

          const accordion = document.createElement("div");
          accordion.className = "timetable-accordion" + (isOpen ? " is-open" : "");

          const subSummary = document.createElement("button");
          subSummary.type = "button";
          subSummary.className = "timetable-accordion-summary";
          subSummary.setAttribute("aria-expanded", String(isOpen));
          subSummary.onclick = () => {
            const next = !accordion.classList.contains("is-open");
            accordion.classList.toggle("is-open", next);
            subSummary.setAttribute("aria-expanded", String(next));
            expandedPlanBlocks.set(blockKey, next);
          };

          const subBadge = document.createElement("span");
          subBadge.className = "badge sub-count-tag";
          subBadge.textContent = `세부 ${block.sub_blocks.length}`;
          body.append(titleRow);
          if (block.detail) {
            const detail = document.createElement("small");
            detail.className = "timetable-detail";
            detail.textContent = block.detail;
            body.append(detail);
          }
          const subToggleRow = document.createElement("div");
          subToggleRow.className = "sub-toggle-row";
          subToggleRow.append(subBadge);
          body.append(subToggleRow);
          subSummary.append(time, body);

          const subWrap = document.createElement("div");
          subWrap.className = "sub-plan-wrap";
          const subList = document.createElement("ul");
          subList.className = "sub-plan-list";
          for (const sb of block.sub_blocks) {
            const sli = document.createElement("li");
            sli.className = "sub-timetable-row";
            const sMin = parseClockMin(sb.start);
            const eMin = parseClockMin(sb.end);
            if (sMin >= 0 && eMin >= 0) {
              const absEnd = eMin > sMin ? eMin : eMin + 24 * 60;
              sli.dataset.absStart = String(sMin);
              sli.dataset.absEnd = String(absEnd);
            }
            const sTime = document.createElement("span");
            sTime.className = "sub-time-range";
            sTime.textContent = block.sleep_start_unrecorded && sb.start === block.start
              ? `시작 미기록–${sb.end}` : `${sb.start}–${sb.end}`;

            const sBody = document.createElement("div");
            sBody.className = "sub-timetable-body";
            const sHead = document.createElement("div");
            sHead.className = "timetable-title-row";
            const sTitle = document.createElement("span");
            sTitle.className = "sub-timetable-title";
            sTitle.textContent = sb.title;
            sHead.append(sTitle);
            if (!sb.can_reply) {
              const sLock = document.createElement("span");
              sLock.className = "badge busy-tag";
              sLock.textContent = "연락 불가";
              sHead.append(sLock);
            }
            sBody.append(sHead);
            if (sb.detail) {
              const sDet = document.createElement("small");
              sDet.className = "timetable-detail";
              sDet.textContent = sb.detail;
              sBody.append(sDet);
            }
            sli.append(sTime, sBody);
            subList.append(sli);
          }
          subWrap.append(subList);
          accordion.append(subSummary, subWrap);
          li.append(accordion);
        } else {
          body.append(titleRow);
          if (block.detail) {
            const detail = document.createElement("small");
            detail.className = "timetable-detail";
            detail.textContent = block.detail;
            body.append(detail);
          }
          li.append(time, body);
        }

        list.append(li);
      });
    } else if (life.plan.slots) {
      for (const slot of life.plan.slots) {
        const li = document.createElement("li");
        if (slot.period === life.period) li.className = "current";
        const tag = document.createElement("span");
        tag.className = "period-tag";
        tag.textContent = PERIOD_LABELS[slot.period];
        const text = document.createElement("span");
        text.textContent = slot.summary;
        li.append(tag, text);
        list.append(li);
      }
    }

    if (life.fatigueDebuff?.active) {
      const debuffEl = document.createElement("p");
      debuffEl.className = "plan-fatigue-debuff";
      debuffEl.textContent = `😴 피로 디버프 활성 · ${life.fatigueDebuff.reason} (오늘 밤 ${life.fatigueDebuff.target_early_bedtime} 무렵 일찍 취침 시 해소)`;
      card.append(debuffEl, list);
    } else {
      card.append(list);
    }
    lifePlanEl.replaceChildren(card);
    updateActiveTimetableRow();
  }

  // Active fixed recurring routines
  const routines = life.fixedRoutines ?? [];
  routineSectionEl.hidden = routines.length === 0;
  if (routines.length > 0) {
    const rCards = routines.map((r) => {
      const card = document.createElement("div");
      card.className = "promise-card";
      const head = document.createElement("div");
      head.className = "promise-head";
      const when = document.createElement("span");
      when.textContent = `${r.days.join("·")} ${r.start_time}–${r.end_time}${r.end_day ? ` (~${r.end_day})` : ""}`;
      const cat = document.createElement("span");
      cat.className = "badge routine-tag";
      cat.textContent = r.importance === "high" ? "루틴 · 중요" : r.importance === "low" ? "루틴 · 낮음" : "루틴";
      head.append(when, cat);

      const title = document.createElement("div");
      title.className = "promise-title";
      title.textContent = r.name;

      card.append(head, title);
      if (r.detail) {
        const detail = document.createElement("div");
        detail.className = "promise-detail";
        detail.textContent = r.detail;
        card.append(detail);
      }
      return card;
    });
    lifeRoutinesEl.replaceChildren(...rCards);
  }

  // Virtual living world map (dedicated Map tab: routes + places)
  const wMap = life.worldMap;
  const routes = wMap?.routes ?? [];
  const places = wMap?.places ?? [];
  if (routes.length === 0) {
    const empty = document.createElement("p");
    empty.className = "life-empty";
    empty.textContent = "생활 지도 구간을 구성하는 중이에요.";
    lifeMapEl.replaceChildren(empty);
  } else {
    const mapCards = routes.map((r) => {
      const card = document.createElement("div");
      card.className = "promise-card";
      const head = document.createElement("div");
      head.className = "promise-head";
      const routeTitle = document.createElement("span");
      routeTitle.className = "promise-title";
      routeTitle.textContent = `${r.from_place} ↔ ${r.to_place}`;
      const distBadge = document.createElement("span");
      distBadge.className = "badge";
      distBadge.textContent = `${r.distance_km}km`;
      head.append(routeTitle, distBadge);

      const detail = document.createElement("div");
      detail.className = "promise-detail";
      const transitText =
        r.transit_min > 0
          ? ` · 교통편 ${r.transit_min}분${r.transit_detail ? ` (${r.transit_detail})` : ""}`
          : "";
      detail.textContent = `도보 ${r.walk_min}분${transitText}`;

      card.append(head, detail);
      return card;
    });
    lifeMapEl.replaceChildren(...mapCards);
  }

  if (places.length === 0) {
    const empty = document.createElement("p");
    empty.className = "life-empty";
    empty.textContent = "아직 등록된 장소가 없어요.";
    lifePlacesEl.replaceChildren(empty);
  } else {
    const placeCards = places.map((p) => {
      const card = document.createElement("div");
      card.className = "person-card";
      const head = document.createElement("div");
      head.className = "person-head";
      const nameEl = document.createElement("span");
      nameEl.className = "person-name";
      nameEl.textContent = p.name;
      const badge = document.createElement("span");
      badge.className = "badge " + (p.is_real_landmark ? "fixed-tag" : "");
      badge.textContent = p.is_real_landmark
        ? `${p.category} · 실제`
        : p.category;
      head.append(nameEl, badge);
      card.append(head);
      if (p.note) {
        const note = document.createElement("p");
        note.className = "person-note";
        note.textContent = p.note;
        card.append(note);
      }
      return card;
    });
    lifePlacesEl.replaceChildren(...placeCards);
  }

  // Upcoming promises list
  const promises = life.promises ?? [];
  if (promises.length === 0) {
    const empty = document.createElement("p");
    empty.className = "life-empty";
    empty.textContent = "아직 잡힌 약속이나 변경된 일정이 없어요.";
    lifePromisesEl.replaceChildren(empty);
  } else {
    const pCards = promises.map((p) => {
      const card = document.createElement("div");
      card.className = "promise-card";

      const head = document.createElement("div");
      head.className = "promise-head";
      const when = document.createElement("span");
      const dayLabel = p.target_day === life.day ? "오늘" : p.target_day;
      when.textContent = p.start_time
        ? `${dayLabel} ${p.start_time}${p.end_time ? `–${p.end_time}` : ""}`
        : `${dayLabel} · 시간 미정`;
      const status = document.createElement("span");
      status.className = "badge promise-tag";
      status.textContent = p.notified
        ? "연락 완료"
        : p.notify_user
          ? "예약 연락"
          : p.status === "applied"
            ? "일정 반영됨"
            : "예약됨";
      head.append(when, status);

      const title = document.createElement("div");
      title.className = "promise-title";
      title.textContent = p.title;

      card.append(head, title);
      if (p.detail && p.detail !== p.title) {
        const detail = document.createElement("div");
        detail.className = "promise-detail";
        detail.textContent = p.detail;
        card.append(detail);
      }
      return card;
    });
    lifePromisesEl.replaceChildren(...pCards);
  }

  // Separate "나 (사용자)" above "주변 사람들" and format others as "이름(관계 or 별명)"
  const allPeople = life.people ?? [];
  const userMe = allPeople.find((p) => p.is_user);
  const otherPeople = allPeople.filter((p) => !p.is_user);

  const buildPersonCard = (person: PersonRecord) => {
    const card = document.createElement("div");
    card.className = "person-card" + (person.is_user ? " user-card" : "");

    const head = document.createElement("div");
    head.className = "person-head";

    const name = document.createElement("span");
    name.className = "person-name";
    if (person.is_user) {
      name.textContent = `${person.name}(나)`;
    } else {
      const label = person.call_name;
      name.textContent = label && label !== person.name ? person.name + " (" + label + ")" : person.name;
    }

    const rel = document.createElement("span");
    rel.className = `badge rel-${person.relation}`;
    rel.textContent = RELATION_LABELS[person.relation] || person.relation;

    head.append(name, rel);

    const role = document.createElement("div");
    role.className = "person-role";
    if (person.is_user) {
      const enc = person.in_encounter ? " · 현재 함께 있음" : "";
      const since =
        person.is_dating && person.dating_since
          ? ` · ${person.dating_since.slice(0, 10)}부터 연인`
          : "";
      role.textContent = `실제 조우 ${person.meet_count}회${enc}${since}`;
    } else {
      const baseParts = [
        person.role,
        person.gender || "",
        person.relation === "family" || person.meet_count <= 0
          ? ""
          : `만남 ${person.meet_count}회`,
      ].filter(Boolean);
      role.textContent = baseParts.join(" · ");
    }

    card.append(head, role);

    if (!person.is_user && (person.personality || person.speech_style)) {
      const traitEl = document.createElement("div");
      traitEl.className = "person-role";
      traitEl.textContent = [
        person.personality ? `성격: ${person.personality}` : "",
        person.speech_style ? `말투: ${person.speech_style}` : "",
      ]
        .filter(Boolean)
        .join(" · ");
      card.append(traitEl);
    }

    if (person.is_user && typeof person.affinity === "number") {
      const meter = document.createElement("div");
      meter.className = "affinity-row";
      const bar = document.createElement("div");
      bar.className = "affinity-bar";
      const fill = document.createElement("div");
      fill.className = "affinity-fill";
      fill.style.width = `${Math.max(0, Math.min(100, person.affinity))}%`;
      bar.append(fill);
      const val = document.createElement("small");
      val.textContent = `친밀도 ${person.affinity.toFixed(1)} / 100`;
      meter.append(bar, val);
      card.append(meter);
    }

    if (person.note) {
      const note = document.createElement("p");
      note.className = "person-note";
      note.textContent = person.note;
      card.append(note);
    }
    return card;
  };

  if (userMe) {
    lifeUserMeEl.replaceChildren(buildPersonCard(userMe));
  } else {
    const emptyMe = document.createElement("p");
    emptyMe.className = "life-empty";
    emptyMe.textContent = "사용자 관계 정보를 불러오는 중이에요.";
    lifeUserMeEl.replaceChildren(emptyMe);
  }

  if (otherPeople.length === 0) {
    const empty = document.createElement("p");
    empty.className = "life-empty";
    empty.textContent = "아직 마주친 주변 사람이 없어요.";
    lifePeopleEl.replaceChildren(empty);
  } else {
    lifePeopleEl.replaceChildren(...otherPeople.map(buildPersonCard));
  }

  // Long-term persona drift view (only shown once drifts start accumulating)
  const drifts = life.personaDrifts ?? [];
  driftSectionEl.hidden = drifts.length === 0;
  if (drifts.length > 0) {
    const dCards = drifts.map((d) => {
      const card = document.createElement("div");
      card.className = "person-card";
      const head = document.createElement("div");
      head.className = "person-head";
      const title = document.createElement("span");
      title.className = "person-name";
      title.textContent = d.trait;
      const badge = document.createElement("span");
      badge.className = "badge " + (d.user_agreed ? "promise-tag" : "");
      badge.textContent = d.locked ? "합의로 고정" : d.user_agreed ? "방향 합의 · 변화 가능" : "대화에 따라 변화";
      head.append(title, badge);

      const meter = document.createElement("div");
      meter.className = "affinity-row";
      const bar = document.createElement("div");
      bar.className = "affinity-bar";
      const fill = document.createElement("div");
      fill.className = "affinity-fill";
      fill.style.width = `${Math.max(0, Math.min(100, d.progress))}%`;
      bar.append(fill);
      const val = document.createElement("small");
      val.textContent = `${d.progress.toFixed(2)}%`;
      meter.append(bar, val);

      card.append(head, meter);
      return card;
    });
    lifeDriftsEl.replaceChildren(...dCards);
  }

  // Dynamic persona tastes & personal details (can be added, updated, or removed)
  const details = life.personaDetails ?? [];
  detailSectionEl.hidden = details.length === 0;
  if (details.length > 0) {
    const DETAIL_CAT: Record<string, string> = {
      like: "선호",
      dislike: "비선호",
      habit: "습관",
      detail: "디테일",
    };
    const detailCards = details.map((d) => {
      const card = document.createElement("div");
      card.className = "person-card";
      const head = document.createElement("div");
      head.className = "person-head";
      const keyEl = document.createElement("span");
      keyEl.className = "person-name";
      keyEl.textContent = d.key;
      const badge = document.createElement("span");
      badge.className =
        "badge " + (d.category === "like" ? "promise-tag" : "");
      badge.textContent = DETAIL_CAT[d.category] ?? "디테일";
      head.append(keyEl, badge);

      const note = document.createElement("p");
      note.className = "person-note";
      note.textContent = d.value;

      card.append(head, note);
      return card;
    });
    lifeDetailsEl.replaceChildren(...detailCards);
  }

  // Persona body & stride profile (height, weight, build, stride -> scales walking times)
  const pBody = life.personaBody ?? null;
  bodySectionEl.hidden = !pBody;
  if (pBody) {
    const card = document.createElement("div");
    card.className = "person-card";
    const head = document.createElement("div");
    head.className = "person-head";
    const title = document.createElement("span");
    title.className = "person-name";
    title.textContent = `${pBody.height_cm}cm · ${pBody.weight_kg}kg`;
    const badge = document.createElement("span");
    badge.className = "badge";
    badge.textContent = `보폭 ${pBody.stride_cm}cm (${pBody.walk_speed_kmh}km/h)`;
    head.append(title, badge);

    const buildEl = document.createElement("p");
    buildEl.className = "person-note";
    buildEl.textContent =
      pBody.build +
      (pBody.inferred_fields.length > 0
        ? ` · 추론 항목: ${pBody.inferred_fields.join(", ")}`
        : "");
    card.append(head, buildEl);
    lifeBodyEl.replaceChildren(card);
  }

  // Revealed childhood / past backstory memories (chat-asked only, capped at 10, intensity-scaled decay)
  const backstories = life.personaBackstories ?? [];
  backstorySectionEl.hidden = backstories.length === 0;
  if (backstories.length > 0) {
    const BS_CLARITY: Record<number, string> = {
      0: "선명",
      1: "기억남",
      2: "큰 줄기",
      3: "흐릿함",
      4: "잔상",
    };
    const bCards = backstories.map((b) => {
      const card = document.createElement("div");
      card.className =
        "memory-card" +
        (b.is_core ? " core" : b.decay_stage >= 3 ? " faded" : "");
      const head = document.createElement("div");
      head.className = "memory-head";
      const when = document.createElement("span");
      when.textContent = `${b.period_label} · ${b.topic}`;
      const badge = document.createElement("span");
      badge.className =
        "badge " +
        (b.is_core ? "mem-core" : b.decay_stage >= 3 ? "mem-faded" : "");
      badge.textContent = b.is_core
        ? `핵심 · ${b.intensity}/10`
        : `${BS_CLARITY[b.decay_stage] ?? "기억"} · ${b.intensity}/10`;
      head.append(when, badge);

      const summary = document.createElement("p");
      summary.className = "memory-summary";
      summary.textContent = b.summary;
      card.append(head, summary);
      return card;
    });
    lifeBackstoryEl.replaceChildren(...bCards);
  }

  // Long-term memory store view
  const memories = life.memories ?? [];
  const totalMem = life.memoryCount ?? memories.length;
  memoryCountEl.textContent = totalMem > 0 ? `(${totalMem})` : "";
  const DECAY_SHORT: Record<number, string> = {
    0: "선명",
    1: "시간대",
    2: "날짜 흐림",
    3: "디테일 흐림",
    4: "단편 잔존",
  };
  if (memories.length === 0) {
    const empty = document.createElement("p");
    empty.className = "life-empty";
    empty.textContent =
      "아직 이관된 장기 기억이 없어요. 대화와 일상이 쌓이면 유휴 시간에 자동 정리됩니다.";
    lifeMemoriesEl.replaceChildren(empty);
  } else {
    const mCards = memories.map((m) => {
      const card = document.createElement("div");
      card.className =
        "memory-card" +
        (m.is_core ? " core" : m.decay_stage >= 3 ? " faded" : "");

      const head = document.createElement("div");
      head.className = "memory-head";
      const when = document.createElement("span");
      when.textContent = m.time_display;
      const stage = document.createElement("span");
      stage.className =
        "badge " +
        (m.is_core ? "mem-core" : m.decay_stage >= 3 ? "mem-faded" : "");
      stage.textContent = m.is_core
        ? `핵심 기억 · ${m.intensity}/10`
        : `${DECAY_SHORT[m.decay_stage] ?? "기억"} · ${m.intensity}/10`;
      head.append(when, stage);

      const summary = document.createElement("p");
      summary.className = "memory-summary";
      summary.textContent = m.summary;

      card.append(head, summary);
      if (m.mood || m.keywords.length > 0) {
        const meta = document.createElement("div");
        meta.className = "log-meta";
        if (m.mood) {
          const moodBadge = document.createElement("span");
          moodBadge.className = "badge";
          moodBadge.textContent = m.mood;
          meta.append(moodBadge);
        }
        for (const kw of m.keywords) {
          const tag = document.createElement("span");
          tag.className = "badge keyword";
          tag.textContent = "#" + kw;
          meta.append(tag);
        }
        card.append(meta);
      }
      return card;
    });
    lifeMemoriesEl.replaceChildren(...mCards);
  }

  if (life.logs.length === 0) {
    const empty = document.createElement("p");
    empty.className = "life-empty";
    empty.textContent = "아직 기록된 일상이 없어요. 잠시 뒤 자동으로 쌓입니다.";
    lifeLogsEl.replaceChildren(empty);
    return;
  }

  const cards = life.logs.map((entry) => {
    const card = document.createElement("div");
    card.className = "log-card";

    const head = document.createElement("div");
    head.className = "log-head";
    const time = document.createElement("span");
    const m = /^(\d{4}-\d{2}-\d{2})\s+(\d{2}):(\d{2})$/.exec(entry.occurred_at.trim());
    if (m && entry.next_delay_minutes && entry.next_delay_minutes > 0) {
      const startTotal = Number(m[2]) * 60 + Number(m[3]);
      const endTotal = (startTotal + entry.next_delay_minutes) % (24 * 60);
      const endHH = String(Math.floor(endTotal / 60)).padStart(2, "0");
      const endMM = String(endTotal % 60).padStart(2, "0");
      time.textContent = `${m[1]} ${m[2]}:${m[3]} ~ ${endHH}:${endMM}`;
    } else {
      time.textContent = entry.occurred_at;
    }
    const period = document.createElement("span");
    period.className = "period-tag";
    period.textContent = PERIOD_LABELS[entry.period];
    head.append(time, period);

    const activity = document.createElement("p");
    activity.className = "log-activity";
    activity.textContent = entry.activity;

    card.append(head, activity);

    if (entry.people && entry.people.length > 0) {
      const peopleRow = document.createElement("div");
      peopleRow.className = "log-people";
      for (const p of entry.people) {
        const badge = document.createElement("span");
        badge.className = `badge rel-${p.relation}`;
        badge.textContent = `${p.name} · ${RELATION_LABELS[p.relation] || p.relation}`;
        peopleRow.append(badge);
      }
      card.append(peopleRow);
    }

    const scene = document.createElement("p");
    scene.className = "log-scene";
    scene.textContent = entry.scene || entry.detail;

    const meta = document.createElement("div");
    meta.className = "log-meta";

    const mood = document.createElement("span");
    mood.className = "badge";
    mood.textContent = entry.mood;

    const intensity = document.createElement("span");
    intensity.className =
      "badge" +
      (entry.intensity >= 8
        ? " intensity-high"
        : entry.intensity >= 5
          ? " intensity-mid"
          : "");
    intensity.textContent = `강렬함 ${entry.intensity}/10`;

    meta.append(mood, intensity);
    for (const kw of entry.keywords) {
      const tag = document.createElement("span");
      tag.className = "badge keyword";
      tag.textContent = "#" + kw;
      meta.append(tag);
    }

    card.append(scene, meta);
    return card;
  });

  lifeLogsEl.replaceChildren(...cards);
}

async function post(path: string, body: unknown) {
  const res = await fetch("/api/" + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(state?.sessionId ? { "X-Persona-Session": state.sessionId } : {}) },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error((await res.json()).error);
  return res.json();
}

async function rollbackFrom(fromId: number) {
  try {
    const res = await fetch("/api/chat/rollback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fromId }),
    });
    if (!res.ok) throw new Error((await res.json()).error);
    const data: { restoredInput?: string } = await res.json();
    if (data.restoredInput && !input.value.trim()) {
      input.value = data.restoredInput;
      resizeMessageInput();
      input.focus();
    }
    await refresh();
  } catch (err) {
    notice.textContent = String(err);
  }
}

function buildMessageEl(m: State["chat"][number]): HTMLElement {
  const article = document.createElement("article");
  article.dataset.id = String(m.id);
  if (m.role === "user") article.classList.add("me");
  if (Number(m.in_encounter) === 1) article.classList.add("in-encounter");

  const p = document.createElement("p");
  p.textContent = m.body;

  const meta = document.createElement("div");
  meta.className = "msg-meta";

  const time = document.createElement("span");
  time.className = "msg-time";
  time.textContent =
    (m.role === "user" ? "나" : currentCharacterName) +
    " · " +
    new Date(m.t * 1000).toLocaleString("ko-KR", {
      month: "numeric",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

  const rb = document.createElement("button");
  rb.type = "button";
  rb.className = "rollback-btn";
  rb.textContent = "롤백";
  rb.title = "이 메시지부터 되돌리기";
  rb.onclick = () => void rollbackFrom(m.id);

  if (m.role === "user") {
    const readEl = document.createElement("span");
    readEl.className = "read-receipt";
    readEl.textContent = "읽음";
    readEl.hidden = Number(m.read_by_char) !== 1;
    meta.append(readEl, time, rb);
  } else {
    meta.append(time, rb);
  }
  article.append(p, meta);
  return article;
}

const chatContextMenu = document.createElement("div");
chatContextMenu.className = "chat-context-menu";
chatContextMenu.setAttribute("role", "menu");
chatContextMenu.hidden = true;
const encounterMenuBtn = document.createElement("button");
encounterMenuBtn.type = "button";
encounterMenuBtn.className = "chat-context-item";
encounterMenuBtn.setAttribute("role", "menuitem");
chatContextMenu.append(encounterMenuBtn);
document.body.append(chatContextMenu);

let contextTargetId = 0;
let contextTargetInEncounter = false;

function closeChatContextMenu(): void {
  chatContextMenu.hidden = true;
  contextTargetId = 0;
}

async function toggleEncounterFrom(fromId: number, inEncounter: boolean): Promise<void> {
  closeChatContextMenu();
  try {
    const res = await fetch("/api/chat/encounter", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fromId, inEncounter }),
    });
    if (!res.ok) throw new Error();
    await refresh();
  } catch {
    notice.textContent = "조우 상태를 변경하지 못했어요.";
  }
}

encounterMenuBtn.addEventListener("click", () => {
  if (contextTargetId > 0) {
    void toggleEncounterFrom(contextTargetId, !contextTargetInEncounter);
  }
});

chat.addEventListener("contextmenu", (e) => {
  const target = e.target as HTMLElement | null;
  const article = target?.closest<HTMLElement>("article[data-id]");
  if (!article) return;
  const id = Number(article.dataset.id);
  if (!Number.isSafeInteger(id) || id <= 0) return;
  e.preventDefault();
  contextTargetId = id;
  contextTargetInEncounter = article.classList.contains("in-encounter");
  encounterMenuBtn.textContent = contextTargetInEncounter
    ? "조우 상태 해제 (여기부터)"
    : "조우 상태 켜기 (여기부터)";
  encounterMenuBtn.classList.toggle("active-off", contextTargetInEncounter);
  chatContextMenu.hidden = false;
  const rect = chatContextMenu.getBoundingClientRect();
  const maxX = Math.max(8, window.innerWidth - rect.width - 8);
  const maxY = Math.max(8, window.innerHeight - rect.height - 8);
  chatContextMenu.style.left = `${Math.min(Math.max(8, e.clientX), maxX)}px`;
  chatContextMenu.style.top = `${Math.min(Math.max(8, e.clientY), maxY)}px`;
});

document.addEventListener("click", (e) => {
  if (!chatContextMenu.hidden && !chatContextMenu.contains(e.target as Node)) {
    closeChatContextMenu();
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeChatContextMenu();
});
chat.addEventListener("scroll", closeChatContextMenu, { passive: true });

const typingIndicatorEl = document.createElement("div");
typingIndicatorEl.className = "typing-indicator";
typingIndicatorEl.setAttribute("role", "status");
typingIndicatorEl.hidden = true;
typingIndicatorEl.innerHTML =
  '<span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span>';

let notifyEnabled = localStorage.getItem("projectf_notify") === "on" ||
  (localStorage.getItem("projectf_notify") === null && "Notification" in window && Notification.permission === "granted");
let lastSeenAssistantId = -1;

type SoundPreset = "soft" | "bubble" | "chime" | "minimal";
type SoundEvent = "send" | "receive" | "read";

let soundEnabled = localStorage.getItem("projectf_sound_enabled") !== "off";
let soundVolume = (() => {
  const raw = Number(localStorage.getItem("projectf_sound_volume"));
  return Number.isFinite(raw) ? Math.max(0, Math.min(100, raw)) : 65;
})();
let soundPreset: SoundPreset = (() => {
  const raw = localStorage.getItem("projectf_sound_preset");
  return raw === "soft" || raw === "bubble" || raw === "chime" || raw === "minimal"
    ? raw
    : "soft";
})();

let audioCtx: AudioContext | null = null;
function getAudioContext(): AudioContext | null {
  const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctx) return null;
  if (!audioCtx) audioCtx = new Ctx();
  if (audioCtx.state === "suspended") {
    void audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function unlockAudio() {
  const ctx = getAudioContext();
  if (ctx && ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }
}
window.addEventListener("pointerdown", unlockAudio, { passive: true });
window.addEventListener("keydown", unlockAudio, { passive: true });

function playTone(
  ctx: AudioContext,
  master: GainNode,
  opts: {
    start: number;
    duration: number;
    freqStart: number;
    freqEnd?: number;
    type?: OscillatorType;
    gain: number;
    attack?: number;
    filterHz?: number;
    harmonic?: { ratio: number; gain: number };
  },
) {
  const osc = ctx.createOscillator();
  const env = ctx.createGain();
  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(opts.filterHz ?? 2600, opts.start);

  osc.type = opts.type ?? "sine";
  osc.frequency.setValueAtTime(opts.freqStart, opts.start);
  if (opts.freqEnd !== undefined && opts.freqEnd !== opts.freqStart) {
    osc.frequency.exponentialRampToValueAtTime(
      Math.max(40, opts.freqEnd),
      opts.start + opts.duration * 0.75,
    );
  }

  const attack = Math.min(opts.attack ?? 0.006, opts.duration * 0.35);
  env.gain.setValueAtTime(0.0001, opts.start);
  env.gain.linearRampToValueAtTime(Math.max(0.0002, opts.gain), opts.start + attack);
  env.gain.exponentialRampToValueAtTime(0.0001, opts.start + opts.duration);

  osc.connect(filter);
  filter.connect(env);
  env.connect(master);

  osc.start(opts.start);
  osc.stop(opts.start + opts.duration + 0.02);

  if (opts.harmonic) {
    const hOsc = ctx.createOscillator();
    const hEnv = ctx.createGain();
    hOsc.type = "sine";
    hOsc.frequency.setValueAtTime(opts.freqStart * opts.harmonic.ratio, opts.start);
    if (opts.freqEnd !== undefined && opts.freqEnd !== opts.freqStart) {
      hOsc.frequency.exponentialRampToValueAtTime(
        Math.max(40, opts.freqEnd * opts.harmonic.ratio),
        opts.start + opts.duration * 0.75,
      );
    }
    hEnv.gain.setValueAtTime(0.0001, opts.start);
    hEnv.gain.linearRampToValueAtTime(
      Math.max(0.0002, opts.gain * opts.harmonic.gain),
      opts.start + attack,
    );
    hEnv.gain.exponentialRampToValueAtTime(0.0001, opts.start + opts.duration * 0.7);
    hOsc.connect(hEnv);
    hEnv.connect(master);
    hOsc.start(opts.start);
    hOsc.stop(opts.start + opts.duration + 0.02);
  }
}

function playChatSound(kind: SoundEvent, force = false) {
  if (!force && !soundEnabled) return;
  const vol = (soundVolume / 100) * 0.45;
  if (vol <= 0.001) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const now = ctx.currentTime + 0.005;
  const master = ctx.createGain();
  master.gain.setValueAtTime(vol, now);
  master.connect(ctx.destination);

  if (soundPreset === "soft") {
    if (kind === "receive") {
      // 따뜻한 마림바 2음 (F5 -> C6)
      playTone(ctx, master, {
        start: now,
        duration: 0.17,
        freqStart: 698.46,
        type: "sine",
        gain: 0.75,
        filterHz: 2400,
        harmonic: { ratio: 2, gain: 0.14 },
      });
      playTone(ctx, master, {
        start: now + 0.075,
        duration: 0.24,
        freqStart: 1046.5,
        type: "sine",
        gain: 0.85,
        filterHz: 2800,
        harmonic: { ratio: 2, gain: 0.12 },
      });
    } else if (kind === "send") {
      // 부드러운 우드 상향 톡
      playTone(ctx, master, {
        start: now,
        duration: 0.08,
        freqStart: 390,
        freqEnd: 620,
        type: "sine",
        gain: 0.55,
        filterHz: 1900,
      });
    } else {
      // 은은한 읽음 틱
      playTone(ctx, master, {
        start: now,
        duration: 0.045,
        freqStart: 520,
        freqEnd: 440,
        type: "sine",
        gain: 0.28,
        filterHz: 1500,
      });
    }
    return;
  }

  if (soundPreset === "bubble") {
    if (kind === "receive") {
      // 탄력 있는 2단 물방울 팝
      playTone(ctx, master, {
        start: now,
        duration: 0.085,
        freqStart: 460,
        freqEnd: 880,
        type: "sine",
        gain: 0.72,
        attack: 0.004,
        filterHz: 3000,
      });
      playTone(ctx, master, {
        start: now + 0.07,
        duration: 0.11,
        freqStart: 640,
        freqEnd: 1140,
        type: "sine",
        gain: 0.82,
        attack: 0.004,
        filterHz: 3400,
      });
    } else if (kind === "send") {
      playTone(ctx, master, {
        start: now,
        duration: 0.065,
        freqStart: 320,
        freqEnd: 590,
        type: "sine",
        gain: 0.52,
        attack: 0.004,
        filterHz: 2200,
      });
    } else {
      playTone(ctx, master, {
        start: now,
        duration: 0.038,
        freqStart: 700,
        freqEnd: 920,
        type: "sine",
        gain: 0.26,
        attack: 0.003,
        filterHz: 2200,
      });
    }
    return;
  }

  if (soundPreset === "chime") {
    if (kind === "receive") {
      // 맑은 유리 차임 아르페지오 (E5 -> B5 -> E6)
      playTone(ctx, master, {
        start: now,
        duration: 0.24,
        freqStart: 659.25,
        type: "sine",
        gain: 0.62,
        filterHz: 3800,
        harmonic: { ratio: 2.756, gain: 0.09 },
      });
      playTone(ctx, master, {
        start: now + 0.06,
        duration: 0.26,
        freqStart: 987.77,
        type: "sine",
        gain: 0.68,
        filterHz: 4200,
        harmonic: { ratio: 2.756, gain: 0.08 },
      });
      playTone(ctx, master, {
        start: now + 0.12,
        duration: 0.34,
        freqStart: 1318.5,
        type: "sine",
        gain: 0.58,
        filterHz: 4600,
      });
    } else if (kind === "send") {
      playTone(ctx, master, {
        start: now,
        duration: 0.09,
        freqStart: 880,
        type: "sine",
        gain: 0.42,
        filterHz: 3200,
        harmonic: { ratio: 2, gain: 0.08 },
      });
    } else {
      playTone(ctx, master, {
        start: now,
        duration: 0.045,
        freqStart: 1174.66,
        type: "sine",
        gain: 0.22,
        filterHz: 3200,
      });
    }
    return;
  }

  // minimal
  if (kind === "receive") {
    playTone(ctx, master, {
      start: now,
      duration: 0.065,
      freqStart: 880,
      type: "triangle",
      gain: 0.5,
      attack: 0.003,
      filterHz: 1800,
    });
    playTone(ctx, master, {
      start: now + 0.06,
      duration: 0.12,
      freqStart: 1108.73,
      type: "sine",
      gain: 0.65,
      attack: 0.004,
      filterHz: 2200,
    });
  } else if (kind === "send") {
    playTone(ctx, master, {
      start: now,
      duration: 0.045,
      freqStart: 500,
      freqEnd: 640,
      type: "sine",
      gain: 0.42,
      attack: 0.003,
      filterHz: 1800,
    });
  } else {
    playTone(ctx, master, {
      start: now,
      duration: 0.03,
      freqStart: 600,
      type: "sine",
      gain: 0.22,
      attack: 0.002,
      filterHz: 1600,
    });
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

async function syncPushSubscription(enabled: boolean) {
  try {
    const reg = await workerRegistration;
    if (!reg || !("pushManager" in reg)) return;
    const existing = await reg.pushManager.getSubscription();
    if (!enabled) {
      if (existing) {
        const ep = existing.endpoint;
        await existing.unsubscribe().catch(() => {});
        await post("push/unsubscribe", { endpoint: ep }).catch(() => {});
      }
      return;
    }
    if (!("Notification" in window) || Notification.permission !== "granted") return;
    let sub = existing;
    if (!sub) {
      const res = await fetch("/api/push/vapid-public-key");
      if (!res.ok) return;
      const { publicKey } = (await res.json()) as { publicKey?: string };
      if (!publicKey) return;
      const keyBytes = urlBase64ToUint8Array(publicKey);
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes.buffer as ArrayBuffer,
      });
    }
    const jsonSub = sub.toJSON();
    if (jsonSub.endpoint && jsonSub.keys?.p256dh && jsonSub.keys?.auth) {
      await post("push/subscribe", {
        endpoint: jsonSub.endpoint,
        keys: { p256dh: jsonSub.keys.p256dh, auth: jsonSub.keys.auth },
      }).catch(() => {});
    }
  } catch {
    // PushManager may be unavailable on non-HTTPS or unsupported browsers
  }
}

function updateNotifyButton() {
  if (!("Notification" in window)) {
    toggleNotifyBtn.hidden = true;
    return;
  }
  toggleNotifyBtn.hidden = false;
  if (Notification.permission === "granted" && notifyEnabled) {
    toggleNotifyBtn.textContent = "🔔";
    toggleNotifyBtn.setAttribute("aria-pressed", "true");
    toggleNotifyBtn.title = "채팅 알림 켜짐 (클릭해 끄기)";
  } else if (Notification.permission === "denied") {
    toggleNotifyBtn.textContent = "🔕";
    toggleNotifyBtn.setAttribute("aria-pressed", "false");
    toggleNotifyBtn.title = "브라우저에서 알림이 차단되어 있습니다";
  } else {
    toggleNotifyBtn.textContent = "🔕";
    toggleNotifyBtn.setAttribute("aria-pressed", "false");
    toggleNotifyBtn.title = "클릭해 채팅 알림 켜기";
  }
}

async function showChatNotification(body: string, tag: string) {
  try {
    const registration = await workerRegistration;
    if (registration) {
      await registration.showNotification(currentCharacterName, {body, tag, icon: "/icon-192.png"});
    } else {
      const notification = new Notification(currentCharacterName, {body, tag});
      notification.onclick = () => { window.focus(); notification.close(); };
    }
  } catch { /* Permission or platform support may change at runtime. */ }
}

function maybeNotifyIncomingChat(messages: State["chat"]) {
  let latestAssistant: State["chat"][number] | null = null;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "assistant") {
      latestAssistant = messages[i];
      break;
    }
  }
  const latestId = latestAssistant?.id ?? 0;
  if (lastSeenAssistantId < 0) {
    lastSeenAssistantId = latestId;
    return;
  }
  if (latestId < lastSeenAssistantId) {
    lastSeenAssistantId = latestId;
    return;
  }
  if (latestAssistant && latestId > lastSeenAssistantId) {
    lastSeenAssistantId = latestId;
    playChatSound("receive");
    if (
      "Notification" in window &&
      Notification.permission === "granted" &&
      notifyEnabled &&
      (document.hidden || !document.hasFocus())
    ) {
      void showChatNotification(latestAssistant.body, `projectf-chat-${latestAssistant.id}`);
    }
  }
}

toggleNotifyBtn.onclick = async () => {
  if (!("Notification" in window)) return;
  if (Notification.permission === "default") {
    const perm = await Notification.requestPermission();
    if (perm === "granted") {
      notifyEnabled = true;
      localStorage.setItem("projectf_notify", "on");
      void syncPushSubscription(true);
      void showChatNotification("채팅 알림이 켜졌어요.", "projectf-notify-test");
    }
  } else if (Notification.permission === "granted") {
    notifyEnabled = !notifyEnabled;
    localStorage.setItem("projectf_notify", notifyEnabled ? "on" : "off");
    void syncPushSubscription(notifyEnabled);
  } else {
    notice.textContent =
      "브라우저 주소창 왼쪽 설정에서 이 사이트의 알림 권한을 허용해 주세요.";
  }
  updateNotifyButton();
};
updateNotifyButton();

const prepareOverlay = el("prepareOverlay");
const showPreparation = el("showPreparation");
let preparationDismissed = false;
function displayPreparation(preparing: boolean) {
  prepareOverlay.hidden = !preparing || preparationDismissed;
  showPreparation.hidden = !preparing || !preparationDismissed;
}
let startedOnOverlay = false;
prepareOverlay.onpointerdown = event => { startedOnOverlay = event.target === prepareOverlay && event.button === 0; };
prepareOverlay.onclick = event => {
  if (startedOnOverlay && event.target === prepareOverlay) {
    preparationDismissed = true;
    displayPreparation(true);
  }
  startedOnOverlay = false;
};
showPreparation.onclick = () => { preparationDismissed = false; displayPreparation(true); };

function applyState(data: State) {
  if (!data.preparing || (data.prepareError && data.prepareError !== state?.prepareError))
    preparationDismissed = false;
  const switched = !!state && state.sessionId !== data.sessionId;
  if (switched) {
    lastId = 0; lastSeenAssistantId = -1; lastLifeSignature = "";
    chat.replaceChildren(); input.value = "";
  }
  state = data;
  if (data.personaEditId && !editDialog.open) editDialog.showModal();
  if (!data.personaEditId && editDialog.open) editDialog.close();
  el("infoName").textContent = data.characterName || "페르소나 정보";
  el("infoDescription").textContent = [data.identity, data.personality, data.attitude, data.education].filter(Boolean).join(" · ");
  displayPreparation(data.preparing);
  el("prepareStage").textContent = data.prepareError || data.prepareStage;
  el("prepareRetry").hidden = !data.prepareError;
  el<HTMLButtonElement>("prepareSettings").disabled = false;
  applyCharacterName(data.characterName || "캐릭터");
  maybeNotifyIncomingChat(data.chat);
  const atEnd = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 50;

  // Keep typing indicator detached while syncing message list
  if (typingIndicatorEl.parentElement === chat) {
    typingIndicatorEl.remove();
  }

  // Detect rollback / reset when server chat shrank or latest ID decreased
  const serverMaxId = data.chat.length
    ? data.chat[data.chat.length - 1].id
    : 0;
  const renderedCount = chat.querySelectorAll("article").length;
  const needsReset = serverMaxId < lastId || data.chat.length < renderedCount;
  if (needsReset) {
    chat.replaceChildren(...data.chat.map(buildMessageEl));
    lastId = serverMaxId;
  } else {
    let anyNewlyRead = false;
    for (const m of data.chat) {
      if (m.id <= lastId) {
        const existingEl = chat.querySelector<HTMLElement>(
          `article[data-id="${m.id}"]`,
        );
        if (existingEl) {
          existingEl.classList.toggle(
            "in-encounter",
            Number(m.in_encounter) === 1,
          );
          if (m.role === "user") {
            const readEl = existingEl.querySelector<HTMLElement>(".read-receipt");
            if (readEl) {
              const nowRead = Number(m.read_by_char) === 1;
              if (nowRead && readEl.hidden) anyNewlyRead = true;
              readEl.hidden = !nowRead;
            }
          }
        }
        continue;
      }
      chat.append(buildMessageEl(m));
      lastId = m.id;
    }
    if (anyNewlyRead) playChatSound("read");
  }

  const chatTyping = Boolean(data.chatTyping ?? data.chatBusy ?? data.busy);
  typingIndicatorEl.hidden = !chatTyping;
  if (chatTyping) {
    typingIndicatorEl.setAttribute("aria-label", `${currentCharacterName} 작성 중`);
    chat.append(typingIndicatorEl);
  }
  if (atEnd) chat.scrollTop = chat.scrollHeight;
  renderLife(data.life, Boolean(data.lifeBusy));

  const dailyReady = !data.preparing && data.life.dailyReady !== false;
  el<HTMLButtonElement>("settings").disabled = false;
  input.disabled = !dailyReady;
  input.placeholder = dailyReady
    ? `${currentCharacterName}에게 메시지`
    : "오늘의 계획과 첫 일상이 생성되면 대화를 시작할 수 있어요…";
  sendChatBtn.disabled = !dailyReady;
  cancelChatBtn.hidden = !chatTyping;
  notice.textContent = data.error;
}

async function refresh() {
  try {
    const res = await fetch("/api/state");
    if (res.status === 401 && remoteView) { location.replace("/"); return; }
    if (!res.ok) throw new Error();
    applyState(await res.json());
  } catch {
    notice.textContent = "로컬 서버 연결 끊김";
  }
}

function connectEvents() {
  const es = new EventSource("/api/events");
  es.addEventListener("state", (ev) => {
    try {
      applyState(JSON.parse((ev as MessageEvent).data));
    } catch {
      // ignore malformed SSE event
    }
  });
  es.onerror = () => {
    notice.textContent = "로컬 서버 재연결 중…";
  };
}

cancelChatBtn.onclick = async () => {
  try {
    await post("chat/cancel", {});
    await refresh();
  } catch (err) {
    notice.textContent = String(err);
  }
};

function resizeMessageInput() {
  input.style.height = "auto";
  input.style.height = `${Math.min(input.scrollHeight, 180)}px`;
}

// Space + Enter -> newline (while plain Enter submits)
let isSpaceDown = false;
let spaceHoldSpaces = 0;
let spaceComboUsed = false;

window.addEventListener(
  "keydown",
  (e) => {
    if (e.code === "Space") {
      if (!isSpaceDown) {
        isSpaceDown = true;
        spaceHoldSpaces = 0;
        spaceComboUsed = false;
      }
    }
  },
  true,
);

window.addEventListener(
  "keyup",
  (e) => {
    if (e.code === "Space") {
      isSpaceDown = false;
      spaceHoldSpaces = 0;
      spaceComboUsed = false;
    }
  },
  true,
);

window.addEventListener("blur", () => {
  isSpaceDown = false;
  spaceHoldSpaces = 0;
  spaceComboUsed = false;
});

input.addEventListener("beforeinput", (e) => {
  if (isSpaceDown && e.inputType === "insertText" && e.data === " ") {
    if (spaceComboUsed) {
      e.preventDefault();
      return;
    }
    spaceHoldSpaces += 1;
  }
});

input.addEventListener("input", () => {
  resizeMessageInput();
});

input.addEventListener("keydown", (e) => {
  if (e.code === "Space" && spaceComboUsed) {
    e.preventDefault();
    return;
  }
  if (e.key !== "Enter") return;

  if (isSpaceDown || e.shiftKey) {
    e.preventDefault();
    const start = input.selectionStart ?? input.value.length;
    const end = input.selectionEnd ?? input.value.length;
    let replaceFrom = start;
    if (isSpaceDown && spaceHoldSpaces > 0) {
      while (
        spaceHoldSpaces > 0 &&
        replaceFrom > 0 &&
        input.value[replaceFrom - 1] === " "
      ) {
        replaceFrom -= 1;
        spaceHoldSpaces -= 1;
      }
    }
    input.setRangeText("\n", replaceFrom, end, "end");
    if (isSpaceDown) {
      spaceComboUsed = true;
      spaceHoldSpaces = 0;
    }
    resizeMessageInput();
    return;
  }

  if (e.isComposing) return;
  e.preventDefault();
  el<HTMLFormElement>("compose").requestSubmit();
});

let pendingChatPost = Promise.resolve();
el("compose").onsubmit = async (e) => {
  e.preventDefault();
  if (input.disabled || !input.value.trim()) return;
  if (
    "Notification" in window &&
    Notification.permission === "default" &&
    notifyEnabled
  ) {
    Notification.requestPermission()
      .then((perm) => {
        if (perm === "granted") {
          notifyEnabled = true;
          localStorage.setItem("projectf_notify", "on");
          void syncPushSubscription(true);
        }
        updateNotifyButton();
      })
      .catch(() => {});
  }
  const value = input.value;
  const session = state?.sessionId;
  input.value = "";
  resizeMessageInput();
  playChatSound("send");
  // Serialize only receipt by the server, so rapid submissions preserve order.
  const delivery = pendingChatPost.then(async () => {
    if (state?.sessionId !== session) throw new Error("페르소나가 바뀌어 전송하지 않았어요.");
    await post("chat", { body: value });
  });
  pendingChatPost = delivery.catch(() => {});
  try {
    await delivery;
  } catch (err) {
    if (state?.sessionId === session) {
      input.value = input.value ? value + "\n" + input.value : value;
      resizeMessageInput();
    }
    notice.textContent = String(err);
    return;
  }
  await refresh();
};

function syncSoundSettingsUI() {
  el<HTMLInputElement>("soundEnabled").checked = soundEnabled;
  el<HTMLSelectElement>("soundPreset").value = soundPreset;
  el<HTMLInputElement>("soundVolume").value = String(soundVolume);
  el("soundVolumeLabel").textContent = `${soundVolume}%`;
}

el<HTMLInputElement>("soundEnabled").onchange = (e) => {
  soundEnabled = (e.currentTarget as HTMLInputElement).checked;
  localStorage.setItem("projectf_sound_enabled", soundEnabled ? "on" : "off");
  if (soundEnabled) playChatSound("receive");
};
el<HTMLSelectElement>("soundPreset").onchange = (e) => {
  const val = (e.currentTarget as HTMLSelectElement).value;
  if (val === "soft" || val === "bubble" || val === "chime" || val === "minimal") {
    soundPreset = val;
    localStorage.setItem("projectf_sound_preset", soundPreset);
    playChatSound("receive", true);
  }
};
el<HTMLInputElement>("soundVolume").oninput = (e) => {
  soundVolume = Number((e.currentTarget as HTMLInputElement).value);
  localStorage.setItem("projectf_sound_volume", String(soundVolume));
  el("soundVolumeLabel").textContent = `${soundVolume}%`;
};
el<HTMLInputElement>("soundVolume").onchange = () => {
  playChatSound("receive", true);
};
el("previewSoundSend").onclick = () => playChatSound("send", true);
el("previewSoundReceive").onclick = () => playChatSound("receive", true);
el("previewSoundRead").onclick = () => playChatSound("read", true);
syncSoundSettingsUI();

el("settings").onclick = () => {
  if (!state) return;
  el<HTMLInputElement>("allowPersonalHobbies").checked = Boolean(state.allowPersonalHobbies);
  syncSoundSettingsUI();
  el("settingsError").textContent = "";
  dialog.showModal();
};

el<HTMLInputElement>("allowPersonalHobbies").onchange = async (e) => {
  const box = e.currentTarget as HTMLInputElement;
  const errEl = el("settingsError");
  box.disabled = true;
  errEl.textContent = box.checked
    ? "개인 취미·관심사 설정을 켜는 중…"
    : "개인 취미·관심사 설정을 끄는 중…";
  try {
    await post("settings/personal-hobbies", { enabled: box.checked });
    if (state) state.allowPersonalHobbies = box.checked;
    errEl.textContent = box.checked
      ? "개인 취미·관심사를 켰어요. 페르소나에 맞는 취미 3~4개가 곧 반영됩니다."
      : "개인 취미·관심사를 껐어요.";
    await refresh();
  } catch (err) {
    box.checked = !box.checked;
    errEl.textContent = String(err);
  } finally {
    box.disabled = false;
  }
};

el("cancel").onclick = () => dialog.close();

el("prepareSettings").onclick = () => el("settings").click();
el("prepareRetry").onclick = async () => {
  try { await post("prepare/retry", {}); await refresh(); }
  catch (err) { el("prepareStage").textContent = String(err); }
};
async function personaFileAction(action: () => Promise<void>) {
  const controls = el<HTMLFieldSetElement>("personaFiles");
  controls.disabled = true;
  el("settingsError").textContent = "파일 작업 중…";
  try { await action(); }
  catch (err) { el("settingsError").textContent = String(err); }
  finally { controls.disabled = false; }
}
el("exportPersona").onclick = () => personaFileAction(async () => {
  const save = await post("persona/export", { chooseLocation: !remoteView });
  if (save.cancelled) {
    el("settingsError").textContent = "";
    return;
  }
  if (save.saved) {
    el("settingsError").textContent = `${save.fileName} 파일을 저장했어요.`;
    return;
  }
  const url = URL.createObjectURL(new Blob([JSON.stringify(save)], { type:"application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = (state?.characterName || "ProjectF") + "-" + new Date().toISOString().replace(/[:.]/g,"-") + ".projectf.json";
  link.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000);
  el("settingsError").textContent = "파일 다운로드를 요청했어요.";
});
const personaFile = el<HTMLInputElement>("personaFile");
el("importPersona").onclick = () => personaFile.click();
personaFile.onchange = async () => {
  const file = personaFile.files?.[0];
  personaFile.value = "";
  if (!file || !await confirmAction("현재 페르소나와 기록을 선택한 저장 파일로 교체할까요? 현재 기록을 보관하려면 먼저 내보내세요.")) return;
  await personaFileAction(async () => {
    await post("persona/import", JSON.parse(await file.text()));
    dialog.close(); await refresh();
  });
};
const editDialog = el<HTMLDialogElement>("editPersonaDialog");
el("personaHeader").onclick = () => el<HTMLDialogElement>("personaInfo").showModal();
el("resetPersona").onclick = () => personaFileAction(async () => {
  await post("persona/reset", {confirm:true});
  dialog.close();
  await refresh();
});
async function resolveEdit(commit: boolean) {
  const buttons = editDialog.querySelectorAll("button");
  buttons.forEach(b => b.disabled = true);
  el("editError").textContent = "";
  try {
    await post(commit ? "persona/finish" : "persona/rollback", {editId:state?.personaEditId});
    await refresh();
  } catch (error) { el("editError").textContent = String(error); }
  finally { buttons.forEach(b => b.disabled = false); }
}
el("reopenDraft").onclick = async () => {
  try { await post("persona/reopen",{editId:state?.personaEditId}); }
  catch (error) { el("editError").textContent = String(error); }
};
el("finishEdit").onclick = () => void resolveEdit(true);
el("undoEdit").onclick = () => void resolveEdit(false);

el("reloadDocs").onclick = async () => {
  const errEl = el("settingsError");
  errEl.textContent = "문서 다시 불러오는 중…";
  try {
    const res = await fetch("/api/reload-docs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    if (!res.ok) throw new Error((await res.json()).error);
    const data: { characterName?: string } = await res.json();
    if (data.characterName) applyCharacterName(data.characterName);
    await refresh();
    errEl.textContent =
      "persona.md · user.md · agent_daily.md · agent_talk.md를 새로 불러왔어요.";
  } catch (err) {
    errEl.textContent = String(err);
  }
};

const remoteView = document.documentElement.dataset.remote === "true";
const workerRegistration = "serviceWorker" in navigator
  ? navigator.serviceWorker
      .register("/sw.js", { updateViaCache: "none" })
      .then((reg) => {
        void reg.update().catch(() => {});
        return navigator.serviceWorker.ready;
      })
      .catch(() => undefined)
  : undefined;
if (notifyEnabled && "Notification" in window && Notification.permission === "granted") {
  void syncPushSubscription(true);
}
if (remoteView) {
  el("remoteLogout").hidden = false;
  const pollState = async () => {
    await refresh();
    setTimeout(pollState, document.hidden ? 10000 : 2500);
  };
  void pollState();
} else {
  connectEvents();
}
setInterval(updateActiveTimetableRow, 30000);
