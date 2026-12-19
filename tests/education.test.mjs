import assert from "node:assert/strict";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { Friend } from "../dist/core/friend.js";
import { academicDay, ageOn, ensureEducation } from "../dist/core/education.js";
import { addFixedRoutine, applyAcademicBlocks, applyPromiseToPlan, getActiveFixedRoutines, getDailyPlan, initLifeTables, mergeFlexibleAdjustment, sleepGrogginessPrompt } from "../dist/core/life.js";

test("전날 취침과 새벽 루틴이 119분 차이면 기존 밤 수면을 루틴 이후로 미룬다", async () => {
  const generate = async (_messages, options) => JSON.stringify(options.dailyPlanDay ? {
    blocks: [
      "00:00-00:59|준비|준비|1||free|0|집",
      "00:59-02:00|심야 점검|정기 점검|1||personal_flex|0|집",
      "02:00-09:00|수면|취침|0|수면|free|1|집",
      "09:00-23:00|일과|일상|1||free|0|집",
      "23:00-07:00|수면|취침|0|수면|free|1|집",
    ],
  } : {role:"other",status:"무직",country:"KR",age:29,birthday:"",highest:"미상",term:null});
  const friend = new Friend(":memory:",generate,undefined,undefined,undefined,undefined,generate);
  try {
    const now = new Date(2026,11,4,0);
    friend.db.prepare("INSERT INTO daily_plan(day,created_at,theme,plan_json) VALUES(?,?,?,?)")
      .run("2026-12-03","2026-12-03 00:00","일상",JSON.stringify([
        {start:"23:00",end:"07:00",title:"수면",is_sleep:true,day_offset:0},
      ]));
    addFixedRoutine(friend.db,{name:"심야 점검",category:"생활",detail:"정기 점검",days:["금"],
      start_time:"00:59",end_time:"02:00",can_reply:true,start_day:"2026-12-03"},now);
    const today = await friend.life.createDailyPlan(friend.profile,[],now);
    assert.equal(today.blocks.find(block=>block.is_sleep).start,"02:00");
    assert.equal(getDailyPlan(friend.db,"2026-12-03").blocks.at(-1).title,"심야 일정 전 준비");
  } finally { friend.db.close(); }
});

test("상황극은 조우로 저장하지 않고, 기상 직후 각성 이벤트는 몽롱함을 해제한다", async () => {
  let response = {in_person_now:true,roleplay_only:true,encounter_quote:"옆에 앉았어"};
  const generate = async () => JSON.stringify(response);
  const friend = new Friend(":memory:", generate, undefined, undefined, undefined, undefined, generate);
  try {
    const now = new Date(2026, 11, 4, 7, 10);
    friend.db.prepare("INSERT INTO daily_plan(day,created_at,theme,plan_json) VALUES(?,?,?,?)")
      .run("2026-12-04","2026-12-04 00:00","일상",JSON.stringify([
        {start:"00:00",end:"07:00",title:"수면",is_sleep:true},
      ]));
    assert.match(sleepGrogginessPrompt(friend.db,now), /몽롱/);
    const roleplay = await friend.life.evaluateUserInteraction(["- [2026-12-04 07:10] 사용자: 상황극으로 옆에 앉았어"],now);
    assert.equal(roleplay.in_encounter,false);
    response = {in_person_now:true,roleplay_only:false,encounter_quote:"현관 앞에서 방금 만났어",arousal_reason:"anticipation"};
    const confirmed = await friend.life.evaluateUserInteraction(["- [2026-12-04 07:10] 사용자: 현관 앞에서 방금 만났어"],now);
    assert.equal(confirmed.in_encounter,true);
    assert.equal(sleepGrogginessPrompt(friend.db,now),"");
  } finally { friend.db.close(); }
});

test("루틴 중요도를 저장하고 이전 루틴은 고정 일정과 구분해 읽는다", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE settings(name TEXT PRIMARY KEY, value TEXT)");
    initLifeTables(db);
    const now = new Date(2026, 11, 4, 12);
    const routine = addFixedRoutine(db, { name:"운동", category:"건강", detail:"운동", days:["금"],
      start_time:"17:00", end_time:"18:00", can_reply:true, start_day:"2026-12-04", importance:"high" }, now);
    assert.equal(routine.importance,"high");
    assert.equal(getActiveFixedRoutines(db)[0].importance,"high");
    const item = {start:"17:00",end:"18:00",title:"운동",is_routine:true,is_fixed:true};
    db.prepare("INSERT INTO daily_plan(day,created_at,theme,plan_json) VALUES(?,?,?,?)")
      .run("2026-12-04","2026-12-04 10:00","일상",JSON.stringify([item]));
    const plan = getDailyPlan(db,"2026-12-04");
    assert.equal(plan.blocks[0].is_fixed,undefined);
    assert.equal(plan.blocks[0].is_routine,true);
    assert.equal(mergeFlexibleAdjustment(plan.blocks,{...item,title:"덮어쓰기"}),plan.blocks);
  } finally { db.close(); }
});

test("자정에 끝난 전날 일정은 실제 취침인 경우에 시작 시각을 이월한다", () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE settings(name TEXT PRIMARY KEY, value TEXT)");
    initLifeTables(db);
    const save = db.prepare("INSERT OR REPLACE INTO daily_plan(day,created_at,theme,plan_json) VALUES(?,?,?,?)");
    const prev = {start:"23:30",end:"00:00",title:"취침 준비",day_offset:0};
    save.run("2026-12-03","2026-12-03 09:00","일상",JSON.stringify([prev]));
    save.run("2026-12-04","2026-12-04 09:00","일상",JSON.stringify([
      {start:"00:00",end:"07:20",title:"수면",is_sleep:true,day_offset:0},
    ]));
    const unknown = getDailyPlan(db,"2026-12-04").blocks[0];
    assert.equal(unknown.start,"00:00");
    assert.equal(unknown.sleep_start_unrecorded,true);
    save.run("2026-12-03","2026-12-03 09:00","일상",JSON.stringify([{...prev,title:"수면",is_sleep:true}]));
    const [sleep] = getDailyPlan(db,"2026-12-04").blocks;
    assert.deepEqual([sleep.start,sleep.end,sleep.day_offset],["23:30","07:20",-1]);
    assert.equal(sleep.sleep_start_unrecorded,false);
  } finally { db.close(); }
});

const term = {
  start: "2026-09-01", end: "2026-12-31", nextStart: "2027-03-02", examMonday: "2026-12-14",
  graduation: "2027-02-12", qualification: "고등학교 졸업", holidays: [],
  bells: [
    {kind:"class",start:"09:00",end:"09:50"}, {kind:"break",start:"09:50",end:"10:00"},
    {kind:"class",start:"10:00",end:"10:50"}, {kind:"lunch",start:"10:50",end:"11:40"},
    {kind:"class",start:"11:40",end:"12:30"},
  ],
  subjects: [["국어","수학","영어"],["과학","수학","영어"],[],[],[],[],[]],
  courses: [], exams: [[1,"09:00","09:50","국어"],[1,"10:00","10:50","수학"],[2,"09:00","09:45","영어"]],
};
const student = {
  role:"school", status:"고등학교 3학년", country:"KR", age:18, birthday:"01-15",
  highest:"중학교 졸업", term, replacementRoutineIds:[],
};
const titles = day => day.blocks.map(b => b.title);

test("저장된 교시가 매주 재사용되고 시험 주간, 방학, 졸업일에 학적이 전환된다", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE settings(name TEXT PRIMARY KEY, value TEXT)");
    initLifeTables(db);
    let calls = 0;
    const schedule = { id:1, name:"학교 수업", detail:"정규 수업", days:["월","화"], start_time:"08:30", end_time:"11:50" };
    const generate = async () => JSON.stringify(++calls === 1 ? {...student, highest:"고등학교 졸업 예정"} : {
      role:"other", status:"구직 중", country:"KR", age:19, birthday:"01-15", highest:"고등학교 졸업", term:null,
    });
    const load = day => ensureEducation(db, generate, "고등학생", "persona", day, [schedule]);
    const school = await load("2026-11-23");
    assert.equal(school.highest, "중학교 졸업");
    assert.equal(academicDay(school,"2026-11-23").blocks[0].start, "08:30");
    assert.equal(academicDay(school,"2026-11-23").blocks.at(-1).end, "11:50");
    assert.deepEqual(titles(academicDay(school,"2026-11-23")), ["국어 수업","쉬는 시간","수학 수업","점심시간","영어 수업"]);
    assert.deepEqual(academicDay(await load("2026-11-30"),"2026-11-30"), academicDay(school,"2026-11-23"));
    assert.deepEqual(titles(academicDay(school,"2026-12-14")), ["국어 시험","쉬는 시간","수학 시험"]);
    assert.equal(academicDay(await load("2027-01-04"),"2027-01-04").blocks.length, 0);
    assert.equal(calls, 1);
    assert.equal(ageOn(school,"2027-01-15"),19);
    const graduate = await load("2027-02-12");
    assert.deepEqual([graduate.role, graduate.status, graduate.highest, graduate.term, calls],
      ["other","구직 중","고등학교 졸업",null,2]);
    assert.equal(academicDay(graduate,"2027-02-12").blocks.length,0);
  } finally { db.close(); }
});

test("한국 대학 시험은 첫 수업 시각에 열리고 새 학기에 과목표를 교체한다", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE settings(name TEXT PRIMARY KEY, value TEXT)");
    initLifeTables(db);
    const courses = [[4,"16:00","17:00","화학"],[2,"14:00","15:30","화학"],[3,"10:00","11:00","통계"]];
    const generate = async ([, message]) => {
      const nextTerm = message.content.includes("기준일 2027-03-02");
      const semester = nextTerm ? {
        ...term, start:"2027-03-02", end:"2027-06-25", nextStart:"2027-09-01",
        examMonday:"2027-06-21", courses:[[2,"12:00","13:30","사회학"]],
      } : {...term, courses};
      return JSON.stringify({
        ...student, role:"university", status:"대학생", highest:"고등학교 졸업",
        term:{...semester, graduation:"", exams:[]},
      });
    };
    const load = day => ensureEducation(db, generate, "대학생", "persona", day, []);
    const university = await load("2026-11-23");
    assert.deepEqual(academicDay(university,"2026-12-15").blocks.map(b=>[b.start,b.end,b.title]),
      [["14:00","15:30","화학 시험"]]);
    assert.deepEqual(titles(academicDay(university,"2026-12-17")), []);
    const newTerm = await load("2027-03-02");
    assert.deepEqual(titles(academicDay(newTerm,"2027-03-02")), ["사회학 수업"]);
  } finally { db.close(); }
});

test("빠진 교시 사이 휴식을 다시 생성하고 확정 수업이 약속에 덮이지 않는다", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec("CREATE TABLE settings(name TEXT PRIMARY KEY, value TEXT)");
    initLifeTables(db);
    let calls = 0;
    const timetable = await ensureEducation(db, async () => JSON.stringify(++calls === 1 ? {
      ...student, term:{...term,bells:[{kind:"class",start:"09:00",end:"10:00"},...term.bells.slice(2)]},
    } : student),"고등학생","persona","2026-11-23",[]);
    const [first] = academicDay(timetable,"2026-11-23").blocks;
    const blocks = applyAcademicBlocks([], [first]);
    db.prepare("INSERT INTO daily_plan(day,created_at,theme,plan_json) VALUES(?,?,?,?)")
      .run("2026-11-23","2026-11-23 00:00","일상",JSON.stringify(blocks));
    assert.equal(applyPromiseToPlan(db,{target_day:"2026-11-23",start_time:"09:10",end_time:"09:30",
      title:"약속",occupies_schedule:true}),false);
    assert.equal(calls,2);
  } finally { db.close(); }
});
