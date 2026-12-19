import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, mkdirSync, cpSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { Friend } from "../dist/core/friend.js";
import { exportPersona } from "../dist/core/persona-save.js";

async function listen(server) {
  server.listen(0,"127.0.0.1"); await once(server,"listening");
  return server.address().port;
}

test("서버 시작·초기화·계획 없는 저장 파일 복원은 준비 완료 후에만 채팅을 연다", {timeout:30000}, async t=>{
  const dir=mkdtempSync(join(tmpdir(),"projectf-start-"));
  const cfg=join(dir,"config");
  mkdirSync(cfg); cpSync(new URL("../dist",import.meta.url),join(dir,"dist"),{recursive:true});
  const files={persona:join(cfg,"persona.md"),user:join(cfg,"user.md")};
  writeFileSync(files.persona,"- 표시 이름: 테스트친구"); writeFileSync(files.user,"# 사용자");
  const old=new Friend(":memory:",async()=>"{}");
  old.db.prepare("INSERT INTO chat(t,role,body,proactive) VALUES(1,'user','저장된 대화',0)").run();
  const archive=exportPersona(old.db,files); old.db.close();
  let unlock, gate;
  function hold(){gate=new Promise(r=>{unlock=r})}
  hold();
  const calls=[];
  let releasePlanRetry;
  const planRetry = new Promise(resolve => { releasePlanRetry = resolve; });
  let planRequests = 0;
  const mock=createServer(async(req,res)=>{
    let content="{}";
    if(req.method==="POST") {
      let body="";
      for await(const chunk of req) body+=chunk;
      calls.push(JSON.parse(body));
      if (calls.at(-1).response_format?.json_schema?.name === "daily_plan") {
        const fields = calls.at(-1).response_format.json_schema.schema.properties.blocks.items;
        assert.ok(fields.required.includes("destination"));
        assert.ok(fields.required.includes("start"));
        const activity = (start, end, title, is_sleep) => ({
          kind:"activity", start, end, title, detail:title, can_reply:!is_sleep,
          busy_reason:is_sleep ? title : "", rigidity:"free", location:"집", destination:"",
          is_sleep, sub_blocks:[],
        });
        content = JSON.stringify({theme:"계획",blocks:[
          activity("00:00","07:00","수면",true),
          activity("07:00","23:00","일과",false),
          activity("23:00","07:00","수면",true),
        ]});
      }
      if (calls.at(-1).messages[0].content.includes("학사 시뮬레이션")) content=JSON.stringify({role:"other",age:null,birthday:"",country:"KR",status:"미상",highest:"미상",term:null});
      await gate;
      if (calls.at(-1).response_format?.json_schema?.name === "daily_plan") {
        planRequests++;
        if (planRequests <= 2) content = "{}";
        if (planRequests === 2) await planRetry;
      }
    }
    res.setHeader("Content-Type","application/json");
    res.end(JSON.stringify(req.method==="GET"?{data:[{id:"mock"}]}:{choices:[{message:{content}}]}));
  });
  const llmPort=await listen(mock);
  const reservation=createServer();
  const port=await listen(reservation); await new Promise(r=>reservation.close(r));
  const base="http://127.0.0.1:"+port;
  const llm="http://127.0.0.1:"+llmPort+"/v1";
  // Replace only the interactive editor; exercise the real backup, disk draft and HTTP routes.
  writeFileSync(join(dir,"editor-stub.cjs"), [
    'const cp=require("node:child_process"), fs=require("node:fs"), EventEmitter=require("node:events");',
    'const spawn=cp.spawn; cp.spawn=(name,args,...rest)=>{ if(name!=="notepad.exe") return spawn(name,args,...rest);',
    'fs.writeFileSync("opened-draft.txt",args[0]);const p=new EventEmitter();p.unref=()=>{};process.nextTick(()=>p.emit("spawn"));return p; };',
    'require("node:module").syncBuiltinESMExports();'
  ].join("\n"));
  const startServer=()=>spawn(process.execPath,["--require","./editor-stub.cjs","dist/server/server.js"],{cwd:dir,windowsHide:true,stdio:"ignore",env:{
    ...process.env,PORT:String(port),PROJECTF_REMOTE_PORT:"0",PROJECTF_DB:join(dir,"test.sqlite3"),
    LLM_API_KEY:"mock",LLM_BASE_URL:llm,DAILY_LLM_BASE_URL:llm,DAILY_LLM_MODEL:"mock",
  }});
  let proc=startServer();
  t.after(async()=>{
    unlock(); releasePlanRetry(); if(proc.exitCode===null){const exit=once(proc,"exit");proc.kill();await exit}
    mock.closeAllConnections();await new Promise(r=>mock.close(r));rmSync(dir,{recursive:true,force:true});
  });
  async function stateWhen(predicate) {
    for(let i=0;i<150;i++){
      const s=await fetch(base+"/api/state").then(r=>r.json()).catch(()=>null);
      if(s && predicate(s)) return s;
      if(s?.prepareError) throw Error(s.prepareError);
      await sleep(25);
    }
    throw Error("상태 대기 시간 초과");
  }
  const post=(path,value)=>fetch(base+"/api/"+path,{method:"POST",headers:{Origin:base,"Content-Type":"application/json"},body:JSON.stringify(value)});
  await stateWhen(s=>s.preparing);
  assert.equal((await post("chat",{body:"차단 확인"})).status,409);
  unlock();
  const retry = await stateWhen(s=>s.prepareStage.includes("문제를 조정하여 다시 만드는 중"));
  assert.equal(retry.prepareError,"");
  assert.equal(retry.preparing,true);
  releasePlanRetry();
  await stateWhen(s=>!s.preparing && s.life.plan.blocks.length);
  assert.equal((await post("persona/reset",{confirm:true})).status,200);
  const first=await stateWhen(s=>s.personaEditId);
  assert.equal((await post("chat",{body:"편집 중"})).status,409);
  const draftPath=()=>readFileSync(join(dir,"opened-draft.txt"),"utf8");
  const draft = readFileSync(draftPath(), "utf8");
  assert.deepEqual(draft.match(/^# .+$/gm), [
    "# Role & Identity", "# Personality", "# Speech & Tone", "# Strict Rules", "# 반응 방식", "# Example Dialogues",
  ]);
  assert.match(draft, /- 이름: \{유하루\}/);
  assert.match(draft, /당신은 \{\}입니다\. AI 어시스턴트가 아니며/);
  assert.match(draft, /- 핵심 성격: 이 인물의 판단과 감정에 드러나는 성격은 다음과 같습니다\. \{\}/);
  assert.match(draft, /1\. 설정된 성격이나 말버릇은 대화 맥락에 자연스럽게 반영합니다\./);
  assert.match(draft, /User: \{\}\r?\nAssistant: \{\}/);
  assert.doesNotMatch(draft, /테스트친구/);
  writeFileSync(draftPath(),"- 표시 이름: 취소한인물");
  assert.equal((await post("persona/rollback",{editId:first.personaEditId})).status,200);
  await stateWhen(s=>!s.preparing && s.characterName==="테스트친구");
  assert.equal((await post("persona/reset",{confirm:true})).status,200);
  const second=await stateWhen(s=>s.personaEditId);
  assert.equal((await post("persona/finish",{editId:first.personaEditId})).status,409);
  writeFileSync(draftPath(), draft.replace("{유하루}", "{새친구}").replace("당신은 {}", "당신은 {동네 친구}"));
  assert.equal((await post("persona/finish",{editId:second.personaEditId})).status,200);
  await stateWhen(s=>!s.preparing && s.characterName==="새친구");
  assert.match(readFileSync(files.persona,"utf8"),/- 이름: \{새친구\}/);
  assert.ok(calls.some(call => call.messages.some(message => message.content.includes("당신은 {동네 친구}입니다."))));
  hold();
  assert.equal((await post("persona/import",archive)).status,200);
  await stateWhen(s=>s.preparing && s.chat.some(m=>m.body==="저장된 대화"));
  assert.equal((await post("chat",{body:"아직 준비 중"})).status,409);
  unlock();
  const final=await stateWhen(s=>!s.preparing);
  assert.equal(final.characterName,"테스트친구");
  assert.ok(final.life.plan.blocks.length);
  assert.equal(final.chat.length,1);
  const stopped=once(proc,"exit"); proc.kill(); await stopped;
  const beforeRestart=calls.length;
  hold();
  proc=startServer();
  const resumed=await stateWhen(s=>!s.preparing && s.characterName==="테스트친구");
  assert.deepEqual(resumed.life.plan, final.life.plan);
  assert.deepEqual(resumed.chat, final.chat);
  assert.equal(calls.length,beforeRestart);
  const isPlan=call=>call.messages[0].content.includes("일일 타임테이블 생성기");
  assert.ok(calls.some(isPlan));
  assert.ok(calls.some(call=>!isPlan(call)));
  for(const call of calls){
    const isTalk=call.messages[0].content.includes("모든 채팅에서 각 문장의 청자");
    assert.equal(call.enable_thinking,isPlan(call) || isTalk);
    assert.equal(call.chat_template_kwargs.enable_thinking,isPlan(call) || isTalk);
  }
});
