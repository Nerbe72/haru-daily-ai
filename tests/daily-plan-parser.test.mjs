import assert from "node:assert/strict";
import test from "node:test";
import { parseGeneratedPlan, reservePreviousSleep, shouldDeferNightSleep } from "../dist/core/life.js";

const parse = blocks => parseGeneratedPlan(JSON.stringify({theme: "테스트", blocks}));
test("심야 일정과 취침의 2시간 경계에서 수면 순서를 정한다", () => {
  assert.equal(shouldDeferNightSleep(-60, 59), true);
  assert.equal(shouldDeferNightSleep(-60, 60), false);
  assert.equal(shouldDeferNightSleep(1410, 1500), true);
  const previous = {start:"23:00",end:"07:20",title:"수면",detail:"",can_reply:false,busy_reason:"",is_sleep:true};
  const activities = parse(["01:00-02:00|예약|약속|1||free|0|집"]).blocks;
  const carried = reservePreviousSleep(activities, previous, 60)[0];
  assert.deepEqual([carried.start,carried.end,carried.day_offset],["23:00","01:00",-1]);
});
test("객체 형식에서 준비와 이동의 출발지·도착지를 읽는다", () => {
  const prepare = {kind:"preparation",start:"08:00",end:"08:20",title:"가방 챙기기",location:"집",destination:""};
  const travel = {kind:"travel",start:"08:20",end:"09:00",title:"버스 이용",location:"집",destination:"학교"};
  const school = {kind:"activity",start:"09:00",end:"10:00",title:"수업",location:"학교",destination:""};
  assert.equal(parse([prepare, travel, school]).blocks[1].location,"집→학교");
  assert.equal(parse([prepare,{...travel,destination:""},school]).blocks[1].location,"집");
});
test("세부 일정에 들어온 수면 플래그와 실제 장소를 구분한다", () => {
  const block = "09:00-10:00|수업|학교 일과|0|수업 중|hard_fixed|0|학교";
  const classPeriod = "09:00-09:50|수업|국어|0|수업 중|hard_fixed|학교";
  const recess = "09:50-10:00|휴식|쉬는 중|1||free";
  const rows = sub => parse([{block, sub_blocks:[classPeriod, sub]}]).blocks[0].sub_blocks;
  assert.equal(rows(recess + "|0|학교")[1].location, "학교");
  assert.equal(rows(recess + "|학교")[1].location, "학교");
  assert.throws(() => rows(recess + "|0"), /장소 칸/);
});
test("첫 외출 준비와 장소를 잇는 이동을 각각 확인한다", () => {
  const breakfast = "07:00-08:00|식사|아침|1||free|0|집";
  const preparation = "08:00-08:20|외출 준비|가방 챙기기|1||free|0|집";
  const travel = "08:20-09:00|출근|버스로 이동|1||free|0|집→회사";
  const work = "09:00-12:00|업무|근무|1||hard_fixed|0|회사";
  assert.equal(parse([breakfast, travel, work]).blocks.length, 3);
  const repaired = parseGeneratedPlan(JSON.stringify({blocks:[breakfast, travel, work]}), true).blocks;
  assert.deepEqual(repaired.slice(0, 2).map(b=>[b.title,b.start,b.end]),
    [["식사","07:00","08:00"],["출근","08:20","09:00"]]);
  assert.equal(parse([breakfast, preparation, work]).blocks.length, 3);
  assert.equal(parse([breakfast, preparation, travel, work]).blocks.length, 4);
  assert.equal(parse([breakfast]).blocks.length, 1);
});
test("일정 파서는 time에 담긴 활동을 읽고 제목 누락과 시간 중복을 거부한다", () => {
  const encoded = "09:00-10:00|수업|독해|0|수업 중|hard_fixed|0|학교";
  assert.equal(parse([{time:encoded, sub_blocks:[]}]).blocks[0].title, "수업");
  assert.equal(parse([{time:"09:00-10:00", title:"수업"}]).blocks[0].start, "09:00");
  assert.throws(() => parse([{time:"09:00-10:00",sub_blocks:[]}]), /제목/);
  assert.equal(parse([encoded, encoded]).blocks.length, 1);
  assert.throws(() => parseGeneratedPlan('{"blocks":["'+encoded+'"'), /완전한 JSON/);
});

test("같은 장소에서 겹쳐 나온 수면을 한 구간으로 합친다", () => {
  const blocks = [
    "23:00-07:30|수면|전날부터|0|수면|free|1|집",
    "00:00-07:30|수면|중복|0|수면|free|1|집",
    "07:30-08:00|아침 식사|식사|1||free|0|집",
  ];
  const result = parseGeneratedPlan(JSON.stringify({blocks}), true);
  assert.deepEqual(result.blocks.map(block=>[block.start,block.end,block.title]),
    [["23:00","07:30","수면"],["07:30","08:00","아침 식사"]]);
});
