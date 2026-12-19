import test from "node:test";
import assert from "node:assert/strict";
import { Friend } from "../dist/core/friend.js";
import { runTalkQuery } from "../dist/core/talk-queries.js";

test("Talk는 지도 내용을 미리 전달하지 않고 선택한 DB 항목만 직접 조회한다", async t => {
  let checked = false;
  const friend = new Friend(":memory:", async (messages, options) => {
    assert.ok(!JSON.stringify(messages).includes("검증용 정류장"));
    assert.match(runTalkQuery(options.queries, "query_db", { section: "map" }), /검증용 정류장/);
    assert.match(runTalkQuery(options.queries, "query_db", { section: "map.md" }), /지원되지 않는/);
    checked = true;
    return "확인했어요.";
  }, undefined, undefined, undefined, undefined, async () => "{}");
  t.after(async () => { await friend.pauseForSave(); friend.db.close(); });
  friend.db.prepare("INSERT INTO places(name, created_at) VALUES(?,?)").run("검증용 정류장", "2026-12-04");
  await friend.respond("지도에 어떤 정류장이 있어?");
  assert.ok(checked, friend.error);
});
