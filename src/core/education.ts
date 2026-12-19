import type { DatabaseSync } from "node:sqlite";
import type { GenerateFn, ScheduleBlock } from "./life.js";

type Slot = [number, string, string, string]; // ISO weekday, start, end, subject
type Period = { kind: "class" | "break" | "lunch"; start: string; end: string };
type Routine = { id: number; name: string; detail: string; days: string[]; start_time: string; end_time: string };
type Term = {
  start: string; end: string; nextStart: string; examMonday: string;
  graduation: string; qualification: string; location?: string;
  holidays: [string, string][];
  bells: Period[]; subjects: string[][]; courses: Slot[]; exams: Slot[];
};
export type Education = {
  hash: string; since: string; age: number | null; birthday: string;
  role: "school" | "university" | "other"; status: string; highest: string; country: string;
  term: Term | null; review: string;
};

const key = "academic_calendar_v1";
const stringSchema = { type: "string" };
function objectSchema(properties: Record<string, unknown>) {
  return { type: "object", properties, required: Object.keys(properties), additionalProperties: false };
}
const slotSchema = {
  type: "array", prefixItems: [{ type: "integer" }, stringSchema, stringSchema, stringSchema],
  minItems: 4, maxItems: 4,
};
const termSchema = objectSchema({
  start: stringSchema, end: stringSchema, nextStart: stringSchema, examMonday: stringSchema,
  graduation: stringSchema, qualification: stringSchema, location: stringSchema,
  holidays: { type: "array", items: { type: "array", items: stringSchema, minItems: 2, maxItems: 2 } },
  bells: { type: "array", items: objectSchema({
    kind: { enum: ["class", "break", "lunch"] }, start: stringSchema, end: stringSchema,
  }) },
  subjects: { type: "array", items: { type: "array", items: stringSchema } },
  courses: { type: "array", items: slotSchema }, exams: { type: "array", items: slotSchema },
});
const educationSchema = objectSchema({
  role: { enum: ["school", "university", "other"] },
  status: stringSchema, highest: stringSchema, country: stringSchema,
  age: { type: ["integer", "null"] }, birthday: stringSchema, review: stringSchema,
  replacementRoutineIds: { type: "array", items: { type: "integer" } },
  term: { anyOf: [{ type: "null" }, termSchema] },
});
const requireField = (condition: unknown, message: string) => {
  if (!condition) throw new Error(message);
};
const isText = (v: unknown) => typeof v === "string" && v.trim().length > 0;
function isDate(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const time = Date.parse(v + "T12:00:00Z");
  return Number.isFinite(time) && new Date(time).toISOString().slice(0,10) === v;
}
function weekday(day: string) { return new Date(day + "T12:00:00Z").getUTCDay() || 7; }
const clock = (s: unknown) => typeof s === "string" && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s);
function minutes(time: string) {
  const [hours, mins] = time.split(":").map(Number);
  return hours * 60 + mins;
}
function formatTime(total: number) {
  return [Math.floor(total / 60), total % 60].map(value => String(value).padStart(2, "0")).join(":");
}
function plusDays(day: string, n: number) {
  const date = new Date(day + "T12:00:00Z"); date.setUTCDate(date.getUTCDate()+n);
  return date.toISOString().slice(0,10);
}

function setKoreanSchoolTermDates(term: Term, day: string) {
  const month = Number(day.slice(5, 7));
  const schoolYear = Number(day.slice(0, 4)) - Number(month < 3);
  const spring = month >= 3 && month <= 7;
  const start = spring ? `${schoolYear}-03-02` : `${schoolYear}-08-24`;
  term.start = plusDays(start, weekday(start) <= 5 ? 0 : 8 - weekday(start));
  term.end = spring ? `${schoolYear}-07-20` : `${schoolYear}-12-31`;
  const following = spring ? `${schoolYear}-08-24` : `${schoolYear + 1}-03-02`;
  term.nextStart = plusDays(following, weekday(following) <= 5 ? 0 : 8 - weekday(following));
  if (!isDate(term.examMonday) || weekday(term.examMonday) !== 1 ||
      term.examMonday < plusDays(term.end, -56) || term.examMonday > plusDays(term.end, -6)) {
    const reference = plusDays(term.end, -14);
    term.examMonday = plusDays(reference, 1 - weekday(reference));
  }
  if (spring || !isDate(term.graduation) || term.graduation < term.end || term.graduation > term.nextStart)
    term.graduation = "";
}

export function readEducation(db: DatabaseSync): Education | null {
  const row = db.prepare("SELECT value FROM settings WHERE name=?").get(key);
  return row ? JSON.parse(String(row.value)) : null;
}
export function ageOn(e: Education, day: string) {
  if (e.age === null) return null;
  const birthday = e.birthday || e.since.slice(5);
  return e.age + Number(day.slice(0,4)) - Number(e.since.slice(0,4))
    - Number(day.slice(5) < birthday) + Number(e.since.slice(5) < birthday);
}
function checkedSlots(value: Slot[], field: string) {
  requireField(Array.isArray(value), field + " 배열이 필요합니다.");
  const slots = value.slice().sort((a,b)=>a[0]-b[0] || String(a[1]).localeCompare(String(b[1])));
  for (const [i, slot] of slots.entries()) {
    requireField(Array.isArray(slot) && slot.length === 4 && Number.isInteger(slot[0]) && slot[0]>=1 && slot[0]<=7 &&
      clock(slot[1]) && clock(slot[2]) && slot[1]<slot[2] && isText(slot[3]), field+"의 요일·시간·과목을 확인하세요.");
    const previous=slots[i-1];
    requireField(!previous || previous[0]!==slot[0] || previous[2]<=slot[1], field+"에 겹치는 시간이 있습니다.");
  }
  return slots;
}

function koreanSchoolExamSlots(term: Term): Slot[] {
  const subjectList = [...new Set(term.subjects.flat())];
  const selected = Array.isArray(term.exams)
    ? [...new Set(term.exams.map(slot => Array.isArray(slot) ? slot[3] : "").filter(subject => subjectList.includes(subject)))]
    : [];
  const subjects = [...selected, ...subjectList.filter(subject => !selected.includes(subject))];
  const days = term.subjects.map((list, index) => ({ list, weekday: index + 1 })).filter(day => day.list.length);
  const exams: Slot[] = [];
  let subjectIndex = 0;
  for (const [index, { list, weekday }] of days.entries()) {
    const date = plusDays(term.examMonday, weekday - 1);
    if (date > term.end || term.holidays.some(([start, end]) => start <= date && date <= end)) continue;
    const classes = term.bells.filter(period => period.kind === "class").slice(0, list.length);
    const count = Math.ceil((subjects.length - subjectIndex) / (days.length - index));
    for (const period of classes.slice(0, count))
      exams.push([weekday, period.start, period.end, subjects[subjectIndex++]]);
  }
  requireField(subjectIndex === subjects.length, "해당 시험 주에 모든 과목을 배치할 수 있는 등교일이 필요합니다.");
  return exams;
}

function validate(e: Education, day: string, persona: string, regularSchool: Routine | undefined) {
  requireField(["school","university","other"].includes(e.role) && isText(e.status) && isText(e.highest) && isText(e.country), "현재 신분·국가·최종 이수 학력을 명시하세요.");
  e.country = e.country.trim().toUpperCase();
  if (/예정|재학|휴학/.test(e.highest)) {
    e.highest = e.role === "school" && /고등학교|고등학생/.test(e.status) ? "중학교 졸업"
      : e.role === "school" && /중학교|중학생/.test(e.status) ? "초등학교 졸업"
      : e.role === "university" ? "고등학교 졸업" : "미상";
  }
  requireField(e.age===null || (Number.isInteger(e.age) && e.age>=0 && e.age<=125), "기준 나이는 정수 또는 null입니다.");
  requireField(e.birthday==="" || isDate("2000-"+e.birthday), "생일은 MM-DD 또는 빈 문자열입니다.");
  if (e.role === "other") {
    e.term = null;
    e.review = isDate(e.review) && e.review > day && e.review <= plusDays(day, 365)
      ? e.review : plusDays(day, 365);
    return;
  }
  const t=e.term;
  if(!t) throw new Error("학생은 학기 정보가 필요합니다.");
  if (e.country === "KR" && e.role === "school" && !/\d{4}-\d{2}-\d{2}/.test(persona) &&
      (!isDate(t.start) || !isDate(t.end) || !isDate(t.nextStart) ||
      t.end > plusDays(t.start, 215) || day >= t.nextStart)) {
    // A simulated school without specified dates needs separate spring and autumn terms.
    setKoreanSchoolTermDates(t, day);
  }
  requireField(isDate(t.start) && isDate(t.end) && isDate(t.nextStart) && t.start<=t.end && t.end<t.nextStart && day<t.nextStart, "학기 날짜를 확인하세요.");
  if (e.country === "KR" && e.role === "school") {
    requireField(t.end <= plusDays(t.start, 215),
      "한국 초중고의 start와 end는 한 학기 수업 기간입니다. 1학기와 2학기를 별도로 작성하세요.");
  }
  requireField(isDate(t.examMonday) && weekday(t.examMonday)===1 && t.examMonday<=t.end && t.examMonday>=t.start, "학기말 시험 주의 월요일 날짜가 필요합니다.");
  requireField(t.graduation==="" || (isDate(t.graduation) && t.graduation>=t.end && t.graduation<=t.nextStart && t.graduation>day && isText(t.qualification)), "졸업 예정일과 취득 학력을 확인하세요.");
  requireField(Array.isArray(t.holidays) && t.holidays.every(h=>Array.isArray(h)&&isDate(h[0])&&isDate(h[1])&&h[0]<=h[1]), "휴업일 기간을 확인하세요.");
  if(e.role==="school"){
    requireField(Array.isArray(t.bells) && t.bells.length && Array.isArray(t.subjects) && t.subjects.length===7, "공통 교시표와 월~일 과목 배열이 필요합니다.");
    for(const [i,p] of t.bells.entries()){
      const prev=t.bells[i-1];
      requireField(["class","break","lunch"].includes(p.kind)&&clock(p.start)&&clock(p.end)&&p.start<p.end&&(!prev||prev.end===p.start), "교시표를 연속된 시간으로 작성하세요.");
      requireField(!(prev?.kind==="class" && p.kind==="class"), "연속 교시 사이 휴식 또는 점심 구간이 빠졌습니다.");
    }
    const count=t.bells.filter(p=>p.kind==="class").length;
    requireField(t.bells[0].kind==="class" && t.bells.at(-1)?.kind==="class" &&
      t.bells.filter(p=>p.kind==="lunch").length===1, "첫·마지막 교시와 하루 한 번의 점심 구간을 확인하세요.");
    requireField(count>0 && t.bells.some(p=>p.kind==="lunch") && t.subjects.every(subjects=>Array.isArray(subjects)&&subjects.length<=count&&subjects.every(isText)) && t.subjects.some(s=>s.length===count), "교시 수, 점심, 요일별 과목 수가 맞지 않습니다.");
    if (regularSchool) {
      t.subjects = t.subjects.map((subjects, index) => regularSchool.days.includes("월화수목금토일"[index]) ? subjects : []);
      requireField(t.subjects.some(subjects => subjects.length), "정규 학교 수업이 있는 요일에 과목을 넣으세요.");
      const start = minutes(regularSchool.start_time);
      const end = minutes(regularSchool.end_time);
      let periods = t.bells;
      let lunchMinutes = 0;
      while (periods.length > 2) {
        const outsideLunch = periods.reduce((sum, period) =>
          sum + (period.kind === "lunch" ? 0 : minutes(period.end) - minutes(period.start)), 0);
        lunchMinutes = end - start - outsideLunch;
        if (lunchMinutes >= 20 && lunchMinutes <= 90) break;
        if (lunchMinutes > 90) break;
        const lastClass = periods.slice(0, -1).findLastIndex(period => period.kind === "class");
        const lunch = periods.findIndex(period => period.kind === "lunch");
        if (lastClass <= lunch) break;
        periods = periods.slice(0, lastClass + 1);
      }
      requireField(lunchMinutes >= 20 && lunchMinutes <= 90,
        `정규 수업 시간 ${regularSchool.start_time}~${regularSchool.end_time}에 교시와 점심을 배치할 수 있도록 교시 수를 조정하세요.`);
      let cursor = start;
      t.bells = periods.map(period => {
        const from = cursor;
        cursor += period.kind === "lunch" ? lunchMinutes : minutes(period.end) - minutes(period.start);
        return { ...period, start: formatTime(from), end: formatTime(cursor) };
      });
      const fittedCount = t.bells.filter(period => period.kind === "class").length;
      t.subjects = t.subjects.map(subjects => subjects.slice(0, fittedCount));
    }
    const standard = [
      [/초등학교|초등학생/, 40],
      [/중학교|중학생/, 45],
      [/고등학교|고등학생/, 50],
    ] as const;
    const duration = standard.find(([level]) => level.test(e.status))?.[1];
    if (e.country === "KR" && duration && !/\d{1,3}\s*분\s*(?:교시|수업)|(?:교시|수업)\s*(?:당|은|는|이)?\s*\d{1,3}\s*분/.test(persona)) {
      requireField(t.bells.every(period => period.kind !== "class" || minutes(period.end) - minutes(period.start) === duration),
        `한국의 해당 학교급은 한 교시를 ${duration}분으로 배치하세요.`);
    }
  } else {
    t.courses=checkedSlots(t.courses,"courses");
    requireField(t.courses.length,"수강 과목이 필요합니다.");
  }
  if(e.role==="university" && e.country==="KR"){
    const first=new Map<string,Slot>();
    for(const slot of t.courses) if(!first.has(slot[3])) first.set(slot[3],slot);
    t.exams=[...first.values()];
  } else if (e.role === "school" && e.country === "KR") {
    t.exams = koreanSchoolExamSlots(t);
  } else {
    t.exams=checkedSlots(t.exams,"exams");
    requireField(t.exams.length,"시험 주간 시간표가 필요합니다.");
    const subjects=new Set(e.role==="school"?t.subjects.flat():t.courses.map(s=>s[3]));
    requireField(t.exams.every(s=>subjects.has(s[3])), "시험 과목명은 주간 수업의 과목명을 사용하세요.");
  }
  requireField(t.exams.every(([w]) => {
    const date = plusDays(t.examMonday, w - 1);
    return date<=t.end && !t.holidays.some(([start,end])=>start<=date && date<=end);
  }), "시험일은 학기 안에 있어야 하며 휴업일과 겹칠 수 없습니다.");
  if (e.role === "school" && e.country === "KR") {
    const recess = t.bells.filter(p => p.kind !== "class");
    requireField(t.exams.every(([w, start, end]) => {
      return t.subjects[w - 1].length && start >= t.bells[0].start && end <= t.bells.at(-1)!.end &&
        recess.every(p => end <= p.start || start >= p.end);
    }), "한국 초중고 시험은 수업 요일의 교내 운영 시간 안에 배치하고 휴식·점심과 겹치지 않게 하세요.");
  }
  e.review=t.graduation || t.nextStart;
}

export async function ensureEducation(db: DatabaseSync, generate: GenerateFn, persona: string, hash: string, day: string, routines: Routine[], onRetry?: () => void) {
  const schoolRoutinePattern = /^(?:학교 수업|(?:고등학교|중학교|초등학교) (?:정규 )?수업|대학(?:교)? 정규 강의)(?:$|[ (])/;
  const regularSchool = routines.find(routine => schoolRoutinePattern.test(routine.name));
  let old = readEducation(db);
  if(old && day<old.review) return old;
  // Advance each missed transition, including graduation, when reopening after a long absence.
  for(let n=0;n<200;n++){
    const at=old?.review || day;
    const graduated=!!old?.term?.graduation && old.term.graduation===at;
    const highest=graduated ? old!.term!.qualification : old?.highest;
    const context=old ? {role:old.role,status:old.status,age:ageOn(old,at),highest,graduated,previousTerm:old.term && {start:old.term.start,end:old.term.end,nextStart:old.term.nextStart}} : null;
    const prompt=[
      "가상 페르소나 학적과 지역 학사력을 구성한다. 사용자 본인의 학력은 제외한다. 원문은 초기 설정이며 이후 시점은 저장된 학적과 경과 연령이 우선한다.",
      persona, "기준일 "+at+" 이전 상태 "+JSON.stringify(context), "기존 반복 활동 "+JSON.stringify(routines),
      "role은 초중고 등 학교 재학생 school, 대학 재학생 university, 그 외 other. 나이만으로 재학생으로 단정하지 않는다. status는 구체적인 현재 학년·신분·직업. highest는 졸업 또는 이수를 마친 최종 학력, 근거 부족은 미상. country는 거주 국가 2글자 코드, age는 정수 또는 null, birthday는 알려진 MM-DD 아니면 빈 문자열.",
      "replacementRoutineIds에는 현재 학적이 대체하는 기존 정규 학교·대학 수업 ID만 넣는다. 사교육·독서실·근무 등 독립된 일정은 유지한다.",
      "진급·졸업 시기가 되면 학년과 진로를 갱신한다. 일반 학기 전환 때는 재학을 이어가고, 수료·졸업 이후에는 진학·취업·구직 등 다음 신분을 인물의 상황에 맞게 결정한다. 입학 대기 중에는 입학 학기의 시작일을 미래로 둔다. 재학생 외에는 term=null. 비학생에게 진학·취업 예정일이 있으면 review에 적고, 그 외에는 빈 문자열을 쓴다.",
      "학생의 term은 start,end,nextStart(한 학기 수업 시작·종료·다음 개학), examMonday(학기말 시험 주 월요일), graduation(이 학기 이후 졸업 예정일 또는 빈 문자열), qualification(졸업 시 취득 학력 또는 빈 문자열), holidays(휴업 날짜쌍 배열)를 포함한다. 날짜는 YYYY-MM-DD. 명시된 학교 일정이 우선이며, 정보가 없으면 국가·학제에 맞는 가상의 학사력을 정한다. 방학이면 기준일이 수업 종료와 다음 개학 사이에 오도록 정한다. 한국 초중고는 3월에 시작하는 1학기와 여름 이후 2학기를 구분한다. 가을·겨울의 한국 학생은 해당 학년의 2학기만 작성한다.",
      "초중고는 term.bells에 하루 공통 교시 시간표를 {kind,start,end} 배열로 쓴다. kind는 class,break,lunch. 나이와 지역에 맞는 교시 길이와 쉬는 시간, 점심을 고정한다. 한국은 학교 설정에 달리 정해진 시각이 없으면 초등 40분·중등 45분·고등 50분 수업을 기준으로 한다. term.subjects는 월~일 7개 배열로 각 요일 교시 순서대로 과목명만 쓴다. 쉬는 날은 빈 배열이고 단축일에는 과목 수를 줄인다. 기존 정규 수업 시작·종료 시간에 맞춘다.",
      "대학은 거주국의 학기·학점·강의·실습·요일별 수강 방식을 반영한다. term.courses는 모든 수강 시간대의 [요일번호,시작,종료,과목명] 배열이다. 월=1, 일=7. 같은 과목명은 일관되게 유지한다. term.location은 페르소나 설정에 맞는 학교 또는 캠퍼스 위치다.",
      "term.exams는 월~일 시험 주간을 같은 4칸 배열로 설계한다. 학교급과 나이에 맞는 평가를 배치한다. 한국 초중고는 앱이 주간 과목을 시험 주에 배치하며 학기 시간표의 휴식과 점심을 유지한다. 한국 대학은 과목별 최초 수업 시각에 시험을 배치한다. 한국 학교와 대학은 exams=[]로 두고, 나머지 미사용 배열도 []로 둔다.",
    ].join("\n");
    let feedback="", next:Education|undefined, retired:number[]=[];
    for(let attempt=0;attempt<3;attempt++){
      try {
        const raw = await generate(
          [{ role: "system", content: "학사 시뮬레이션 데이터를 JSON 객체 하나로 반환한다." },
           { role: "user", content: [prompt, feedback].filter(Boolean).join("\n") }],
          { json: true, jsonSchema: educationSchema, maxTokens: 4800, timeoutMs: 600_000 },
        );
        const result=JSON.parse(raw.replace(/^\s*```(?:json)?\s*|\s*```\s*$/gi,""));
        const candidate: Education = {
          ...result, hash: old?.hash ?? hash, since: at,
          age: old ? ageOn(old, at) : result.age,
          birthday: old?.birthday ?? result.birthday,
          highest: highest && highest !== "미상" ? highest : result.highest,
        };
        validate(candidate, at, persona, old ? undefined : regularSchool);
        if (old?.term && candidate.term) {
          requireField(candidate.term.start > old.term.end, "수업이 끝난 학기의 날짜를 재사용할 수 없습니다. 새 학기 시작일을 정하세요.");
        }
        retired = result.role === "other" ? [] : routines
          .filter(r => (Array.isArray(result.replacementRoutineIds) && result.replacementRoutineIds.includes(r.id))
            || schoolRoutinePattern.test(r.name))
          .map(r => r.id);
        next=candidate;break;
      } catch (error) {
        feedback = "직전 생성 오류를 수정하세요. " + String(error);
        if (attempt < 2) onRetry?.();
      }
    }
    if(!next) throw new Error("학적·학기 시간표를 생성하지 못했습니다. "+feedback);
    db.exec("SAVEPOINT education_update");
    try{
      db.prepare("INSERT OR REPLACE INTO settings(name,value) VALUES(?,?)").run(key,JSON.stringify(next));
      for(const id of retired) db.prepare("UPDATE fixed_routines SET status='ended',end_day=? WHERE id=? AND status='active'").run(at,id);
      db.exec("RELEASE education_update");
    }catch(err){db.exec("ROLLBACK TO education_update; RELEASE education_update");throw err;}
    old=next;
    if(day<old.review)return old;
  }
  throw new Error("학사 이력의 날짜 진행을 확인하세요.");
}

export function academicDay(e:Education,day:string): {phase:string;blocks:ScheduleBlock[]} {
  const t=e.term, blocks:ScheduleBlock[]=[];
  if(!t) return {phase:e.status,blocks};
  if (day < t.start) return { phase: e.role === "university" ? "개강 전" : "개학 전", blocks };
  if (day > t.end) return { phase: e.role === "university" ? "종강 후 방학" : "방학", blocks };
  if (t.holidays.some(([start, end]) => start <= day && day <= end)) return { phase: "휴업", blocks };
  const exam=day>=t.examMonday && day<=plusDays(t.examMonday,6);
  const wd=weekday(day);
  const location = typeof t.location === "string" && t.location.trim()
    ? t.location.trim() : e.role === "school" ? "학교" : "대학교";
  const slot = (start: string, end: string, title: string, available = false): ScheduleBlock => ({
    start, end, title, detail: title, location, can_reply: available, busy_reason: available ? "" : title,
    rigidity: available ? "free" : "hard_fixed", is_fixed: true, is_academic: true,
  });
  if(exam || e.role==="university"){
    for(const [w,a,b,name] of exam?t.exams:t.courses) if(w===wd) blocks.push(slot(a,b,name+(exam?" 시험":" 수업")));
    if (exam && e.role === "school" && blocks.length > 1) {
      const startOfBreaks = blocks[0].end;
      const endOfExams = blocks.at(-1)!.end;
      for (const period of t.bells) {
        if (period.kind !== "class" && period.start >= startOfBreaks && period.end <= endOfExams &&
            blocks.every(block => block.end <= period.start || period.end <= block.start))
          blocks.push(slot(period.start, period.end, period.kind === "lunch" ? "점심시간" : "쉬는 시간", true));
      }
      blocks.sort((a, b) => a.start.localeCompare(b.start));
    }
  }else{
    const courses=t.subjects[wd-1];let i=0;
    for(const p of t.bells){
      if(i>=courses.length)break;
      blocks.push(slot(p.start,p.end,p.kind==="class"?courses[i++]+" 수업":p.kind==="lunch"?"점심시간":"쉬는 시간",p.kind!=="class"));
    }
  }
  return {phase:exam?"시험 주간":"학기 중",blocks};
}

export function academicPlanKey(education: Education, day: string) {
  return [education.hash, education.since, education.term?.start ?? "", day].join("/");
}

export function educationSummary(e:Education,day:string) {
  const age=ageOn(e,day);
  return [age===null?"":age+"세",e.status,e.term?academicDay(e,day).phase:"","최종학력 "+e.highest].filter(Boolean).join(" · ");
}
