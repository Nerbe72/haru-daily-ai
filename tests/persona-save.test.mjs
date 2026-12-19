import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Friend } from "../dist/core/friend.js";
import { readPersonaFile, readUserProfile, reloadMarkdownCache } from "../dist/core/persona.js";
import { MemoryStore, migrateMemoryUser } from "../dist/core/memory.js";
import { exportPersona, decodePersona, replacePersona, recoverDocuments } from "../dist/core/persona-save.js";

function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),"projectf-save-"));
  const files={persona:join(dir,"persona.md"),user:join(dir,"user.md")};
  writeFileSync(files.persona,"# 테스트 인물"); writeFileSync(files.user,"# 사용자");
  const friend=new Friend(":memory:",async()=>"{}");
  const db=friend.db;
  recoverDocuments(db,files);
  db.prepare("INSERT INTO chat(rowid,t,role,body,proactive) VALUES(17,1,'user','기억할 말',0)").run();
  db.prepare("INSERT INTO settings VALUES('vapid_private_key','device-only')").run();
  db.prepare("INSERT INTO settings VALUES('persona_boundary_rowid','17')").run();
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true})});
  return {db,files};
}

test("기존 기억에서 호칭의 조사와 인물 식별을 보정하고 직접 인용은 보존한다", t=>{
  const {db,files}=fixture(t);
  writeFileSync(files.user,"- 이름: {서진}\n- 캐릭터가 부르는 호칭(공백시 AI가 선택): {달}");
  db.prepare("INSERT INTO memories(source,occurred_at,time_display,summary,keywords,people,intensity,last_decayed_at,created_at) VALUES('chat','','',?,?,?,2,'','')")
    .run("사용자가 사용자와 함께 ‘사용자의 말’이라고 했다.",'["사용자에게"]','["사용자"]');
  assert.equal(migrateMemoryUser(db,files.user),1);
  const memory=db.prepare("SELECT summary,keywords,people FROM memories").get();
  assert.equal(memory.summary,"달이 달과 함께 ‘사용자의 말’이라고 했다.");
  assert.deepEqual(JSON.parse(memory.keywords),["달에게"]);
  assert.deepEqual(JSON.parse(memory.people),["서진 (달)"]);
  assert.equal(migrateMemoryUser(db,files.user),0);
});

test("Talk의 사용자 근거에는 작성한 필드와 보관된 사용자 원문만 들어간다", t=>{
  const {db,files}=fixture(t);
  writeFileSync(files.user,"# 사용자\n- 이름: {예: 지우}\n- 직업: \n- 취미: 등산\n<!-- 커피 -->");
  assert.equal(readUserProfile(files.user),"# 사용자\n- 취미: 등산");
  const start=new Date(2026,11,3,12,30).getTime()/1000;
  const insert=db.prepare("INSERT INTO chat(t,role,body,proactive,archived) VALUES(?,?,?,0,1)");
  insert.run(start,"assistant","너는 수영을 좋아하잖아");
  insert.run(start+10,"user","수영하는 사람은 내 동생이야");
  insert.run(start+60,"user","다른 시각의 발화");
  const memory=new MemoryStore(db,async()=>"{}");
  const record={source:"chat",decay_stage:0,occurred_at:"2026-12-03 12:30"};
  const quotes=memory.archivedUserQuotes([record]);
  assert.match(quotes,/수영하는 사람은 내 동생이야/);
  assert.doesNotMatch(quotes,/좋아하잖아|다른 시각/);
  assert.equal(memory.archivedUserQuotes([{...record,source:"life"}]),"");
});

test("초기화·복원은 문서와 행 번호를 보존하고 기기 설정은 내보내지 않는다", t=>{
  const {db,files}=fixture(t);
  const save=exportPersona(db,files);
  assert(!JSON.stringify(save).includes("device-only"));
  replacePersona(db,files);
  recoverDocuments(db,files);
  assert.match(readFileSync(files.persona,"utf8"),/- 이름: \{유하루\}/);
  reloadMarkdownCache([files.persona]);
  const blankPersona = readPersonaFile(files.persona, true).content;
  assert.match(blankPersona, /- 이름: \{유하루\}/);
  assert.match(blankPersona, /# Strict Rules/);
  assert.doesNotMatch(blankPersona, /\{\}|Example Dialogues|^# Role & Identity/m);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM chat").get().n,0);
  replacePersona(db,files,decodePersona(JSON.parse(JSON.stringify(save))));
  // The journal survives an interruption between SQL commit and file replacement.
  assert.equal(db.prepare("SELECT COUNT(*) n FROM persona_document_journal").get().n,1);
  recoverDocuments(db,files);
  assert.equal(exportPersona(db,files).sha256,save.sha256);
  assert.equal(db.prepare("SELECT value FROM settings WHERE name='vapid_private_key'").get().value,"device-only");
});

test("손상된 파일과 마지막 테이블에서 실패한 복원은 기존 데이터를 보존한다",t=>{
  const {db,files}=fixture(t);
  const save=exportPersona(db,files);
  const broken=structuredClone(save);
  broken.data.persona="변경";
  assert.throws(()=>decodePersona(broken));
  const bad=structuredClone(save.data);
  bad.tables.memories.columns=["invalid"];
  assert.throws(()=>replacePersona(db,files,bad));
  assert.equal(exportPersona(db,files).sha256,save.sha256);
});
