import test from "node:test";
import assert from "node:assert/strict";
import { Friend } from "../dist/core/friend.js";
import { getDailyPlan, getPeople } from "../dist/core/life.js";

test("날짜·제목이 바뀐 약속은 같은 ID로 이동하고 취소하면 겹친 다른 약속이 유지된다", async t => {
  let changes;
  const friend = new Friend(":memory:", async () => JSON.stringify({has_change:true, changes}));
  t.after(() => friend.db.close());
  const today = "2026-12-03", tomorrow = "2026-12-04";
  const now = new Date(2026, 11, 3, 10);
  for (const day of [today,tomorrow]) {
    friend.db.prepare("INSERT INTO daily_plan VALUES(?,?,?,?)").run(day,"10:00","",
      JSON.stringify([{start:"11:00",end:"17:00",title:"기본 일정",can_reply:true}]));
  }
  const apply = change => {
    changes = [change];
    return friend.life.extractAndApplyPromises(["약속 조정"], now);
  };
  const first = {action:"add", title:"첫 약속", target_day:today, start_time:"12:00",end_time:"14:00",notify_user:true};
  assert.equal(await apply(first),1);
  const id = Number(friend.db.prepare("SELECT id FROM promises").get().id);
  assert.equal(await apply({...first,title:"다른 약속",start_time:"13:00",end_time:"15:00"}),1);
  assert.equal(await apply({...first,action:"reschedule",promise_id:id,title:"변경한 약속",target_day:tomorrow}),1);
  const plan = day => getDailyPlan(friend.db,day).blocks;
  assert.ok(plan(today).some(b=>b.title==="다른 약속"));
  assert.ok(!plan(today).some(b=>b.title==="첫 약속"));
  assert.ok(plan(tomorrow).some(b=>b.promise_id===id));
  assert.equal(await apply({action:"cancel",promise_id:id}),1);
  assert.ok(plan(tomorrow).every(b=>b.title==="기본 일정"));
  assert.equal(friend.db.prepare("SELECT notify_user FROM promises WHERE id=?").get(id).notify_user,0);
  const other=friend.db.prepare("SELECT id FROM promises WHERE title='다른 약속'").get();
  assert.equal(await apply({action:"cancel",promise_id:other.id}),1);
  assert.ok(plan(today).every(b=>b.title==="기본 일정"));
});

test("인물 카드에서 다른 친구 이름과 본명의 문법적 변형은 호칭에서 제외한다", t => {
  const friend = new Friend(":memory:",async()=>"{}");
  t.after(()=>friend.db.close());
  const add=friend.db.prepare("INSERT INTO people(name,call_name,role,relation,first_met_at,last_seen_at) VALUES(?,?,'친구','close','','')");
  add.run("김수현","수민이"); add.run("이수민","수민이"); add.run("최민지","별빛");
  const people=getPeople(friend.db);
  assert.equal(people.find(p=>p.name==="김수현").call_name,"");
  assert.equal(people.find(p=>p.name==="이수민").call_name,"");
  assert.equal(people.find(p=>p.name==="최민지").call_name,"별빛");
});
