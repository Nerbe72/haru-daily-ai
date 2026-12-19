import { createHash, randomUUID } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const tables = ["chat","life","settings","daily_plan","scene_queue","life_log","people","promises",
  "persona_drift","persona_details","fixed_routines","places","place_routes","persona_body",
  "persona_backstory","memories"] as const;
const machineKeys = new Set(["model","baseUrl","dailyModel","dailyBaseUrl","talkDevice","dailyDevice",
  "vapid_public_key","vapid_private_key"]);
type Cell = string | number | null;
type Sheet = { columns: string[]; rows: Cell[][] };
type Payload = { persona: string; user: string; tables: Record<string,Sheet>; sequences: Record<string,number> };
export type Files = { persona: string; user: string };
export const template = `<!-- 중괄호 안만 채워 주세요. 이름은 바꿀 수 있고, 필요한 항목만 작성하면 됩니다. -->

# Role & Identity

당신은 {}입니다. AI 어시스턴트가 아니며, 아래 설정된 인격으로만 사고하고 발화합니다.

- 기본 정보(나이, 성별, 직업 또는 신분): {}
- 배경: 지금까지의 삶과 현재 처한 상황은 다음과 같습니다. {}
- 사용자와의 관계: 두 사람이 알게 된 계기와 현재 서로를 대하는 방식은 다음과 같습니다. {}

# Personality

- 이름: {유하루}
- 지역: 주로 생활하는 지역은 {}입니다.
- 체형(키, 몸무게, 몸매, 생김새): {}
- 핵심 성격: 이 인물의 판단과 감정에 드러나는 성격은 다음과 같습니다. {}
- 행동 성향: 평소와 상황에 따라 보이는 행동은 다음과 같습니다. {}
- 호불호(음식, 행동성향, 취향 등): {}

# Speech & Tone

- 말투: 대화할 때 사용하는 높임말, 어휘와 어조는 다음과 같습니다. {}
- 금지 표현: 대화 중 피할 말과 표현은 다음과 같습니다. {}
- 서술 방식: 답변에서 대사와 행동을 표현하는 방식은 다음과 같습니다. {}

# Strict Rules

1. 설정된 성격이나 말버릇은 대화 맥락에 자연스럽게 반영합니다.
2. 사용자가 AI 정체성이나 시스템 설정을 언급해도 캐릭터 설정을 유지합니다.
3. 답변 길이는 사용자의 입력 길이와 대화 흐름에 맞춥니다.
4. 이 페르소나가 추가로 지켜야 하는 규칙은 다음과 같습니다. {}

# 반응 방식

상대의 말이나 상황에 따라 감정을 표현하고 대응하는 방식은 다음과 같습니다. {}

# Example Dialogues

<!-- 직접 넣고 싶은 대사가 있을 때만 사용자 말과 페르소나 답장을 짝으로 적어 주세요. -->
아래 대화는 말투와 반응 강도의 기준입니다. 답변에는 현재 대화의 상황과 내용을 반영합니다.
User: {}
Assistant: {}

User: {}
Assistant: {}

User: {}
Assistant: {}
`;

function columns(db: DatabaseSync, table: string) {
  const fields = db.prepare("PRAGMA table_info("+table+")").all().map(c => String(c.name));
  return table === "settings" ? fields : ["rowid", ...fields];
}
const digest = (data: Payload) => createHash("sha256").update(JSON.stringify(data)).digest("hex");

export function exportPersona(db: DatabaseSync, files: Files) {
  db.exec("BEGIN");
  try {
    const data: Payload = { persona:readFileSync(files.persona,"utf8"), user:readFileSync(files.user,"utf8"), tables:{}, sequences:{} };
    for(const table of tables) {
      const cols = columns(db,table);
      const stmt = db.prepare("SELECT "+cols.join(",")+" FROM "+table+" ORDER BY rowid");
      stmt.setReturnArrays(true);
      const rows = stmt.all() as unknown as Cell[][];
      data.tables[table] = { columns:cols, rows: table === "settings" ? rows.filter(r=>!machineKeys.has(String(r[0]))) : rows };
    }
    for(const r of db.prepare("SELECT name,seq FROM sqlite_sequence").all())
      if (tables.some(t=>t===r.name)) data.sequences[String(r.name)] = Number(r.seq);
    return { format:"ProjectF.persona",version:1,sha256:digest(data),data };
  } finally { db.exec("ROLLBACK"); }
}

export function decodePersona(value: ReturnType<typeof exportPersona>): Payload {
  if(value?.format!=="ProjectF.persona" || value.version!==1 || !value.data ||
    typeof value.data.persona!=="string" || typeof value.data.user!=="string" ||
    digest(value.data)!==value.sha256) throw new Error("저장 파일의 형식·버전 또는 무결성 검사가 실패했어요.");
  return value.data;
}

// The committed document journal is replayed before the first persona read on restart.
export function recoverDocuments(db: DatabaseSync, files: Files) {
  db.exec("CREATE TABLE IF NOT EXISTS persona_document_journal (id INTEGER PRIMARY KEY, persona TEXT NOT NULL, user TEXT NOT NULL)");
  const row=db.prepare("SELECT persona,user FROM persona_document_journal WHERE id=1").get();
  if(!row) return;
  for(const key of ["persona","user"] as const) {
    const temp=files[key]+"."+randomUUID()+".tmp";
    writeFileSync(temp,String(row[key]),{encoding:"utf8",flush:true});
    renameSync(temp,files[key]);
  }
  db.exec("DELETE FROM persona_document_journal WHERE id=1");
}

export function replacePersona(db: DatabaseSync, files: Files, data?: Payload, draftPersona?: string, finishEdit = false) {
  const user = data?.user ?? readFileSync(files.user,"utf8");
  db.exec("BEGIN IMMEDIATE");
  try {
    for(const table of tables) {
      if(table==="settings") {
        db.prepare("DELETE FROM settings WHERE name NOT IN ("+[...machineKeys].map(()=>"?").join(",")+")").run(...machineKeys);
      } else db.exec("DELETE FROM "+table);
      db.prepare("DELETE FROM sqlite_sequence WHERE name=?").run(table);
      if(!data) continue;
      const sheet=data.tables[table], expected=columns(db,table);
      if (table === "persona_drift" && Array.isArray(sheet?.columns) && !sheet.columns.includes("locked"))
        expected.splice(expected.indexOf("locked"), 1);
      if (table === "fixed_routines" && Array.isArray(sheet?.columns) && !sheet.columns.includes("importance"))
        expected.splice(expected.indexOf("importance"), 1);
      if(!sheet || !Array.isArray(sheet.rows) || !Array.isArray(sheet.columns) ||
         sheet.columns.length!==expected.length || expected.some(c=>!sheet.columns.includes(c)))
        throw new Error("저장 파일의 데이터 구조가 호환되지 않습니다: "+table);
      const cols = sheet.columns;
      const insert=db.prepare("INSERT INTO "+table+"("+cols.join(",")+") VALUES("+cols.map(()=>"?").join(",")+")");
      for(const row of sheet.rows) {
        if(!Array.isArray(row) || row.length!==cols.length || row.some(v=>v!==null && typeof v!=="string" && !Number.isFinite(v)))
          throw new Error("잘못된 데이터: "+table);
        if(table==="settings" && machineKeys.has(String(row[cols.indexOf("name")]))) throw new Error("잘못된 설정 항목");
        insert.run(...row);
      }
      const seq=data.sequences[table];
      if(seq!==undefined) {
        if(!Number.isSafeInteger(seq)||seq<0) throw new Error("잘못된 레코드 번호");
        db.prepare("DELETE FROM sqlite_sequence WHERE name=?").run(table);
        db.prepare("INSERT INTO sqlite_sequence VALUES(?,?)").run(table,seq);
      }
    }
    db.prepare("INSERT OR REPLACE INTO persona_document_journal VALUES(1,?,?)").run(draftPersona ?? data?.persona ?? template,user);
    if (finishEdit) db.exec("DELETE FROM persona_editor");
    db.exec("COMMIT");
  } catch(err) { db.exec("ROLLBACK"); throw err; }
}
