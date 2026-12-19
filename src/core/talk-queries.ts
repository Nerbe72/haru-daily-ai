const sections = ["state", "schedule", "map", "relationship", "details", "promises", "people", "memory", "journal"] as const;
type Section = typeof sections[number];

export type TalkQueries = Record<Section | "userProfile", () => string>;

export const talkTools = [
  { type: "function", function: {
    name: "query_db",
    description: "페르소나 DB에서 필요한 자료를 조회한다. state 현재 상태, schedule 일정, map 장소·경로, relationship 사용자와의 관계, details 취향·과거사, promises 약속, people 주변 인물, memory 현재 화제 관련 장기기억, journal 최근 일상 기록.",
    parameters: { type: "object", properties: { section: { type: "string", enum: sections } }, required: ["section"], additionalProperties: false },
  } },
  { type: "function", function: {
    name: "read_user_profile", description: "사용자가 실제 user.md에 작성한 프로필과 호칭을 확인한다.",
    parameters: { type: "object", properties: {}, additionalProperties: false },
  } },
];

export function runTalkQuery(queries: TalkQueries, name: string, args: Record<string, unknown>): string {
  if (name === "read_user_profile") return queries.userProfile() || "기록 없음";
  const section = sections.find(key => key === args.section);
  if (name !== "query_db" || !section) return "지원되지 않는 조회입니다. 도구 정의의 section을 확인하세요.";
  return queries[section]().trim() || "기록 없음";
}
