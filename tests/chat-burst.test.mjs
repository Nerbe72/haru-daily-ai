import test from "node:test";
import assert from "node:assert/strict";
import { Friend } from "../dist/core/friend.js";

function fixture(t) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const calls = [];
  const friend = new Friend(":memory:", (messages, options) => {
    const pending = Promise.withResolvers();
    assert.equal(options.thinking,true);
    calls.push({messages, signal: options.signal, ...pending});
    return pending.promise;
  }, undefined, undefined, undefined, undefined, async () => "{}");
  t.after(async () => { await friend.pauseForSave(); friend.db.close(); });
  const chat = () => friend.db.prepare("SELECT role,body FROM chat ORDER BY rowid").all().map(row => [row.role,row.body]);
  const flushDelay = async () => { t.mock.timers.tick(2500); await new Promise(setImmediate); };
  return {friend,calls,chat,flushDelay};
}

test("롤백은 현재 대화와 그 대화에서 만들어진 기억만 지운다", t => {
  const { friend, chat } = fixture(t);
  friend.record("user", "보관한 대화");
  const boundary = friend.db.prepare("SELECT MAX(rowid) AS id FROM chat").get().id;
  friend.db.prepare("INSERT INTO settings VALUES ('chat_session_boundary', ?)").run(String(boundary));
  friend.record("user", "지울 대화");
  friend.record("assistant", "지울 답장");
  const saveMemory = friend.db.prepare(`
    INSERT INTO memories(source, occurred_at, time_display, summary, intensity, last_decayed_at, created_at)
    VALUES (?, ?, '', ?, 30, ?, ?)
  `);
  const old = "2000-01-01 12:00";
  const recent = "2099-01-01 12:00";
  saveMemory.run("chat", old, "보관한 기억", old, old);
  saveMemory.run("chat", recent, "지울 기억", recent, recent);
  saveMemory.run("mixed", recent, "지울 통합 기억", recent, recent);
  saveMemory.run("life", recent, "일상 기억", recent, recent);
  friend.db.prepare("INSERT INTO scene_queue VALUES (?, ?, ?)").run(Date.now(), "old-context", "지울 대화가 포함된 초안");

  assert.equal(friend.rollbackChat(boundary).deleted, 0);
  assert.equal(friend.rollbackChat(0).deleted, 0);
  assert.deepEqual(friend.rollbackChat(), { deleted: 2, restoredInput: "지울 대화" });
  assert.deepEqual(chat(), [["user", "보관한 대화"]]);
  assert.equal(friend.db.prepare("SELECT COUNT(*) AS count FROM scene_queue").get().count, 0);
  assert.deepEqual(friend.db.prepare("SELECT summary FROM memories ORDER BY id").all().map(row => row.summary), ["보관한 기억", "일상 기억"]);
  assert.equal(friend.rollbackChat().deleted, 0);
});

test("이전 답장은 맥락용 대화 이력에 한 번씩만 전달한다", async t => {
  const {friend,calls,flushDelay} = fixture(t);
  const replies = ["지난 답장", "첫째", "둘째", "셋째", "넷째"];
  for (const body of replies) friend.record("assistant", body);
  friend.handleUserMessage("계속 이야기해 줘");
  await flushDelay();
  const { messages } = calls[0];
  assert.match(messages[0].content, /이전 채팅은 현재 대화의 맥락을 파악하는 데에만 사용한다/);
  assert.deepEqual(messages.filter(m => m.role === "assistant").map(m => m.content), replies);
  for (const body of replies) assert.ok(!messages.at(-1).content.includes(body));
  assert.doesNotMatch(messages.at(-1).content, /최근 보낸 답장:|유사한 구조/);
  calls[0].resolve("응.");
  await new Promise(setImmediate);
});

test("이전 답장이 없으면 구조 비교 지시를 생략한다", async t => {
  const {friend,calls,flushDelay} = fixture(t);
  friend.handleUserMessage("안녕");
  await flushDelay();
  assert.doesNotMatch(calls[0].messages.at(-1).content, /최근 보낸 답장:|위 답장들과 유사한 구조/);
  calls[0].resolve("안녕!");
  await new Promise(setImmediate);
});

test("연속 전송한 모든 말이 남고 늦게 끝난 이전 요청은 최신 답장에 영향을 주지 않는다", async t => {
  const {friend,calls,chat,flushDelay} = fixture(t);
  const texts = ["토요일에 보자", "시간은 두 시", "아니다 세 시로"];
  for (const body of texts) {
    friend.handleUserMessage(body);
    await flushDelay();
  }
  assert.deepEqual(chat(),texts.map(body=>["user",body]));
  assert.deepEqual(calls.map(c=>c.signal.aborted),[true,true,false]);
  const turn = calls[2].messages.at(-1).content;
  assert.ok(texts.every(body=>turn.includes(body)));
  assert.ok(turn.indexOf(texts[0]) < turn.indexOf(texts[1]));
  calls[1].reject(new Error("늦게 실패한 두 번째 요청"));
  await new Promise(setImmediate);
  assert.equal(friend.chatBusy,true);
  assert.equal(friend.error,"");
  calls[2].resolve("세 시에 보자.");
  await new Promise(setImmediate);
  calls[0].resolve("폐기할 첫 답장");
  await new Promise(setImmediate);
  assert.deepEqual(chat(),[...texts.map(body=>["user",body]),["assistant","세 시에 보자."]]);
  assert.equal(friend.chatBusy,false);
});

test("답장 불가 시간에 추가 메시지가 오면 진행 중 답장을 폐기하고 미응답으로 남긴다", async t => {
  const {friend,calls,chat,flushDelay} = fixture(t);
  friend.handleUserMessage("첫 메시지");
  await flushDelay();
  t.mock.method(friend,"getAvailability",()=>({canReply:false,reason:"수업",currentBlock:null}));
  assert.equal(friend.handleUserMessage("추가 메시지").deferred,true);
  calls[0].resolve("이전 답장");
  await new Promise(setImmediate);
  assert.deepEqual(chat(),[["user","첫 메시지"],["user","추가 메시지"]]);
  assert.equal(friend.hasPendingUserMessage(),true);
});

test("미응답이면 선톡을 막고 답장이 끝나면 지연 답장을 막는다", async t => {
  const {friend,calls,flushDelay} = fixture(t);
  friend.record("user","메시지");
  await friend.respond(undefined,{proactiveHint:"먼저 연락"});
  assert.equal(calls.length,0);
  const delayed=friend.respond(undefined,{delayedReason:"미응답 확인"});
  await flushDelay();
  assert.match(calls[0].messages.at(-1).content,/아직 답하지 않은 사용자 메시지/);
  calls[0].resolve("답장"); await delayed;
  await friend.respond(undefined,{delayedReason:"미응답 확인"});
  assert.equal(calls.length,1);
  const firstContact=friend.respond(undefined,{proactiveHint:"새 화제"});
  await new Promise(setImmediate);
  const content=calls[1].messages.at(-1).content;
  assert.doesNotMatch(content,/현재 일정의 주체:/);
  assert.match(calls[1].messages[0].content,/query_db/);
  assert.match(content,/미응답 사용자 메시지 없음/);
  calls[1].resolve("다른 이야기"); await firstContact;
});
