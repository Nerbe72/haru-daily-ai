import test from "node:test";
import assert from "node:assert/strict";
import { Friend } from "../dist/core/friend.js";

test("세부 일정 종료까지 2분이면 저장·조회·다음 공개 시각에 같은 경계를 적용한다", t => {
  const {friend} = fixture(t);
  const blocks = [{start:"10:00",end:"12:00",title:"상위 일정",location:"기관",sub_blocks:[
    {start:"10:00",end:"11:02",title:"첫 구간",location:"내부 공간"},
    {start:"11:02",end:"12:00",title:"다음 구간",location:"다른 공간"}
  ]}];
  friend.db.prepare("UPDATE daily_plan SET plan_json=?").run(JSON.stringify(blocks));
  const at=new Date(2026,11,3,11,0), context={active:false,messages:[]};
  const prompt = when => friend.life.periodEventPrompt(friend.profile,context,when).user;
  assert.match(prompt(at),/현재 장소: 내부 공간/);
  friend.life.publishPeriodEvent(JSON.stringify({next_delay_minutes:20}),context,at);
  assert.equal(friend.getLifeState().logs[0].next_delay_minutes,2);
  const next=friend.life.nextSceneTime();
  assert.equal(next,+at+120000);
  assert.match(prompt(new Date(next)),/현재 장소: 다른 공간/);
});

function fixture(t, duration = 5, generateScene = () => ({ activity: "다음 기록", next_delay_minutes: 15 })) {
  const start = new Date(2026, 11, 3, 11, 0);
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: start });
  let calls = 0;
  const friend = new Friend(":memory:", async messages => {
    if (!messages[0].content.includes("일상 시뮬레이터")) return "{}";
    return JSON.stringify(await generateScene(++calls, messages));
  });
  const blocks = [{ start: "10:00", end: "12:00", title: "오전 일과", can_reply: false }];
  friend.db.prepare("INSERT INTO daily_plan VALUES(?,?,?,?)")
    .run("2026-12-03", "11:00", "", JSON.stringify(blocks));
  friend.life.publishPeriodEvent(JSON.stringify({ activity: "현재 기록", next_delay_minutes: duration }),
    { active: false, messages: [] }, start);
  t.after(() => friend.db.close());
  return { friend, calls: () => calls };
}

test("다음 기록을 미리 생성하고, 종료 시각에 한 번만 공개한다", async t => {
  const { friend, calls } = fixture(t);
  friend.tick(true);
  await new Promise(setImmediate);
  assert.equal(calls(), 1);
  assert.equal(friend.getLifeState().logs.length, 1);
  t.mock.timers.tick(299999);
  assert.equal(friend.getLifeState().logs.length, 1);
  t.mock.timers.tick(1);
  const logs = friend.getLifeState().logs;
  assert.equal(logs.length, 2);
  assert.equal(logs[0].occurred_at, "2026-12-03 11:05");
  assert.equal(logs[0].activity, "다음 기록");
  friend.tick(true);
  assert.equal(friend.getLifeState().logs.length, 2);
  assert.equal(calls(), 1);
});

test("15분 기록은 5분이 지나면 다음 기록 생성을 시작한다", async t => {
  const { friend, calls } = fixture(t, 15);
  t.mock.timers.tick(299999);
  friend.tick(true);
  await new Promise(setImmediate);
  assert.equal(calls(), 0);
  t.mock.timers.tick(1);
  friend.tick(true);
  await new Promise(setImmediate);
  assert.equal(calls(), 1);
  assert.equal(friend.getLifeState().logs.length, 1);
});

test("준비 후 시간표가 바뀌면 이전 초안을 공개하지 않는다", async t => {
  const { friend } = fixture(t);
  friend.tick(true);
  await new Promise(setImmediate);
  friend.db.exec("UPDATE daily_plan SET theme='변경된 계획'");
  t.mock.timers.tick(300000);
  assert.equal(friend.getLifeState().logs.length, 1);
  assert.equal(friend.db.prepare("SELECT count(*) AS n FROM scene_queue").get().n, 0);
});

test("연속 5분 장면은 각 공개 시각 10분 전에 시작하며 미공개 앞 장면을 이어 쓴다", async t => {
  const starts = [];
  const { friend } = fixture(t, 15, async (n, messages) => {
    starts.push(Date.now());
    if (n > 1) assert.ok(messages[1].content.includes("연속 장면 " + (n - 1)));
    await new Promise(resolve => setTimeout(resolve, 300000));
    return { activity: "연속 장면 " + n, next_delay_minutes: 5 };
  });
  const begin = Date.now();
  friend.tick(true);
  await new Promise(setImmediate);
  for (const minute of [5, 10, 15, 20]) {
    t.mock.timers.tick(300000);
    await new Promise(setImmediate);
    assert.equal(starts.at(-1), begin + minute * 60000);
    const logs = friend.getLifeState().logs;
    assert.equal(logs.length, 1 + Math.max(0, (minute - 10) / 5));
    if (minute >= 15) assert.equal(logs[0].activity, "연속 장면 " + (minute / 5 - 2));
  }
});

