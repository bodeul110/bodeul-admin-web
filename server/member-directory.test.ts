import assert from "node:assert/strict";
import test from "node:test";
import type {AdminDetailRole} from "./admin-auth.ts";
import {handleMemberDirectory, memberKeyForUid, type MemberDependencies} from "./member-directory.ts";
import type {AdminAuditCommand} from "./postgres.ts";
import {
  defaultDirectoryFilter, isMemberKey, memberPageSize, memberQuery, parseMemberHistory, parseMemberPage,
  type LinkedReview, type Member, type MemberHistory, type MemberPage, type MemberQuery,
} from "../src/members.ts";

const uid = "sample-review-id";
const key = memberKeyForUid(uid);
const otherKey = memberKeyForUid("other-review-id");
const manager: Member = {
  key, role: "MANAGER", name: "김*민", email: "ab***@example.test", phone: "***-****-2397",
  createdAt: "2026-12-21T04:00:00Z", total: 1, active: 0, upcoming: 0, completed: 1,
  lastAt: "2026-12-22T03:30:00Z",
};
const page: MemberPage = {
  asOf: "2026-12-30T00:00:00Z", counts: {patient: 4, guardian: 2, manager: 2},
  total: 1, page: 1, items: [manager],
};
const history: MemberHistory = {
  member: manager,
  visits: [{publicCode: "BD-T00001", appointmentAt: "2026-12-22T03:30:00Z",
    phase: "completed", paymentStatus: "DEPOSIT_CONFIRMED", participant: "MANAGER"}],
};
const review: LinkedReview = {
  id: uid, memberKey: key, name: manager.name, email: manager.email, phone: manager.phone, status: "승인됨",
};
const managers = defaultDirectoryFilter("managers");
const people = defaultDirectoryFilter("people");
const list = {view: "list", ...memberQuery("managers", {...managers, query: "2397"}, [review])};
const detail = {view: "history", key};

function fixture(role: AdminDetailRole = "OPERATIONS") {
  const queries: MemberQuery[] = [];
  const keys: string[] = [];
  const audits: AdminAuditCommand[] = [];
  const deps: MemberDependencies = {
    mode: "enforce", allowedAppIds: new Set(["admin-web"]), mfaMode: "enforce",
    async verifyIdToken() { return {uid: "admin-uid", mfaVerified: true}; },
    async verifyAppCheckToken() { return {status: "valid", identity: {appId: "admin-web"}}; },
    recordVerdict() {},
    async findAppUserByFirebaseUid() {
      return {id: "admin-id", role: "ADMIN", adminRole: role, breakGlassExpiresAt: null};
    },
    async readMemberPage(query) { queries.push(query); return page; },
    async readMemberHistory(value) { keys.push(value); return history; },
    async recordAdminAccessAudit(command) { audits.push(command); return "audit-id"; },
  };
  const request = (body: unknown, overrides: Partial<MemberDependencies> = {}) =>
    handleMemberDirectory("Bearer test-token", "test-app-check", body, {...deps, ...overrides});
  return {request, deps, queries, keys, audits};
}

test("심사 연결에는 일관된 회원 키를 사용하고 원문 심사 ID를 검색하거나 전송하지 않는다", () => {
  assert.ok(isMemberKey(key));
  assert.equal(memberKeyForUid(uid), key);
  assert.notEqual(key, otherKey);
  assert.equal(isMemberKey(uid), false);
  const reviews = [review, {...review, memberKey: uid}, {...review, memberKey: otherKey,
    name: "박*준", phone: "010-****-0055", email: "xy***@example.test"}];
  for (const query of [" 김 ", "AB***", "23-97"]) {
    const result = memberQuery("managers", {...managers, query}, reviews);
    assert.equal(result.query, query.trim());
    assert.deepEqual(result.matchKeys, [key]);
    assert.ok(!JSON.stringify(result).includes(uid));
    assert.deepEqual(memberQuery("people", {...people, query}, reviews).matchKeys, []);
  }
  for (const query of ["", "  - ", "김가민", "01000002397", uid, key, "승인됨"]) {
    assert.deepEqual(memberQuery("managers", {...managers, query}, reviews).matchKeys, []);
  }
});

test("로그인·다중 인증·앱 확인·관리자 검증을 통과하지 못하면 목록과 이력을 조회하지 않는다", async () => {
  const {request, queries, keys, deps} = fixture();
  assert.equal((await handleMemberDirectory(null, "test-app-check", list, deps)).status, 401);
  assert.equal((await handleMemberDirectory("Bearer test-token", null, detail, deps)).status, 401);
  assert.equal((await request(list, {async verifyIdToken() { return {uid: "admin-uid"}; }})).status, 401);
  assert.equal((await request(detail, {async findAppUserByFirebaseUid() {
    return {id: "patient", role: "PATIENT", adminRole: null, breakGlassExpiresAt: null};
  }})).status, 403);
  assert.deepEqual([queries, keys], [[], []]);
});

test("개발 관리자의 회원 목록과 이력 조회는 거부하고 감사에 기록한다", async () => {
  const {request, queries, keys, audits} = fixture("DEVELOPER");
  for (const body of [list, detail]) assert.equal((await request(body)).status, 403);
  assert.deepEqual([queries, keys], [[], []]);
  assert.deepEqual(audits.map(item => item.outcome), ["DENIED", "DENIED"]);
});

test("최고·운영 관리자에게 마스킹된 표시 필드만 반환하고 검색어나 회원 식별자를 감사에 남기지 않는다", async () => {
  const privateMember = {...manager, id: "private-id", firebaseUid: uid, note: "비공개 메모"};
  for (const role of ["SUPER_ADMIN", "OPERATIONS"] as const) {
    const {request, queries, keys, audits, deps} = fixture(role);
    const result = await request(list, {async readMemberPage(query) {
      await deps.readMemberPage(query);
      return {...page, counts: {...page.counts, admin: 19}, items: [privateMember], query: list.query};
    }});
    assert.deepEqual(result, {status: 200, body: page});
    assert.deepEqual(queries, [memberQuery("managers", {...managers, query: "2397"}, [review])]);
    const visits = await request(detail, {async readMemberHistory(value) {
      await deps.readMemberHistory(value);
      return {member: privateMember, visits: [{...history.visits[0], hospitalName: "비공개 병원", note: "서류"}]};
    }});
    assert.deepEqual(visits, {status: 200, body: history});
    assert.deepEqual(keys, [key]);
    const base = {actorAdminUserId: "admin-id", action: "VIEW", reason: "", outcome: "ALLOWED", metadata: {count: 1}};
    assert.deepEqual(audits, [
      {...base, resourceType: "MEMBER_LIST", resourceId: "all"},
      {...base, resourceType: "MEMBER_VISITS", resourceId: "member"},
    ]);
  }
});

test("환자·보호자는 역할 필터별로 조회하고 다른 역할의 응답은 차단한다", async () => {
  const {request, queries} = fixture();
  const patient = {...manager, key: otherKey, role: "PATIENT", name: "", email: "", phone: "", total: 0, completed: 0, lastAt: null};
  const guardian = {...patient, key, role: "GUARDIAN"};
  const body = {view: "list", group: "people", ...people, matchKeys: []};
  const result = {...page, total: 2, items: [patient, guardian]};
  assert.deepEqual(await request(body, {async readMemberPage() { return result; }}), {status: 200, body: result});
  assert.equal((await request({...body, role: "GUARDIAN", query: "  2397  "},
    {async readMemberPage(query) { queries.push(query); return {...page, items: [guardian]}; }})).status, 200);
  assert.deepEqual(queries, [{group: "people", ...people, role: "GUARDIAN", query: "2397", matchKeys: []}]);
  assert.equal((await request(body)).status, 503);
  assert.equal((await request({...body, role: "PATIENT"}, {async readMemberPage() { return result; }})).status, 503);
});

test("허용하지 않는 조회 종류·그룹·역할·필터·페이지·회원 키는 조회 전에 차단한다", async () => {
  const {request, queries, keys, audits} = fixture();
  const invalid = [
    null, [], {}, {view: "delete"}, {...detail, key: uid}, {...detail, key: key.slice(0, 63)},
    {...list, group: "staff"}, {...list, role: "ADMIN"}, {...list, role: "PATIENT"},
    {...list, group: "people", role: "MANAGER", matchKeys: []}, {...list, activity: "constructor"},
    {...list, sort: "__proto__"}, {...list, page: 0}, {...list, page: 1.2}, {...list, page: "1"},
    {...list, page: 10000001}, {...list, query: null}, {...list, query: "김".repeat(81)}, {...list, query: "\u0000"},
    {...list, matchKeys: [uid]}, {...list, query: " "}, {...list, matchKeys: Array(1001).fill(key)},
    {...list, matchKeys: key}, {...list, group: "people", role: "ALL"},
  ];
  for (const body of invalid) assert.equal((await request(body)).status, 400, JSON.stringify(body));
  assert.deepEqual([queries, keys], [[], []]);
  assert.deepEqual(audits.map(item => item.outcome), invalid.map(() => "FAILED"));
});

test("조회 대상이 없으면 다른 회원의 이력을 대신 반환하지 않는다", async () => {
  const {request, audits} = fixture();
  const result = await request(detail, {async readMemberHistory() { return null; }});
  assert.equal(result.status, 404);
  assert.deepEqual(audits.map(item => item.outcome), ["FAILED"]);
  assert.ok(!JSON.stringify(result.body).includes(key));
});

test("조회 오류·응답 불일치·감사 기록 실패 모두 회원 데이터를 차단한다", async () => {
  const {request, audits} = fixture();
  async function fail(): Promise<never> { throw new Error("내부 조회 오류"); }
  const results = [
    await request(list, {readMemberPage: fail}),
    await request(detail, {readMemberHistory: fail}),
    await request(list, {async readMemberPage() { return {...page, total: 0}; }}),
    await request(detail, {async readMemberHistory() { return {...history, member: {...manager, key: otherKey}}; }}),
    await request(list, {recordAdminAccessAudit: fail}),
    await request(detail, {recordAdminAccessAudit: fail}),
  ];
  for (const result of results) {
    assert.equal(result.status, 503);
    assert.deepEqual(Object.keys(result.body).sort(), ["error", "message"]);
    assert.ok(!JSON.stringify(result.body).includes("내부 조회 오류"));
  }
  assert.deepEqual(audits.map(item => item.outcome), ["FAILED", "FAILED", "FAILED", "FAILED"]);
});

test("회원 목록에서 마지막 페이지와 빈 목록은 허용하며 잘못된 집계와 페이지는 거부한다", () => {
  const empty = {...page, total: 0, items: []};
  const last = {...page, total: memberPageSize + 1, page: 2};
  assert.deepEqual(parseMemberPage(empty), empty);
  assert.deepEqual(parseMemberPage(last), last);
  for (const invalid of [
    null, [], {...page, asOf: "날짜 아님"}, {...page, page: 0}, {...page, page: 2}, {...page, total: 2},
    {...page, counts: null}, {...page, counts: {...page.counts, patient: -1}},
    {...page, counts: {...page.counts, guardian: 0.5}}, {...page, counts: {...page.counts, manager: "1"}},
  ]) assert.throws(() => parseMemberPage(invalid));
});

test("목록과 이력에서 원문 개인정보·관리자 역할·잘못된 참여 건수를 거부한다", () => {
  for (const change of [
    {key: uid}, {role: "ADMIN"}, {name: "김가민"}, {phone: "01000002397"}, {email: "abc@example.test"},
    {name: "김가*민"}, {phone: "01000002397****"}, {email: "abc***@example.test"},
    {createdAt: null}, {lastAt: "미등록"}, {active: -1}, {upcoming: 0.5}, {completed: "1"}, {total: 2 ** 53},
  ]) {
    const member = {...manager, ...change};
    assert.throws(() => parseMemberPage({...page, items: [member]}));
    assert.throws(() => parseMemberHistory({...history, member}, key));
  }
});

test("이력은 요청한 회원의 최근 5건까지만 허용하며 참여 역할과 예약 표시 계약을 검사한다", () => {
  const visit = history.visits[0];
  const five = {...history, member: {...manager, total: 5, completed: 5}, visits: Array.from({length: 5}, (_, index) =>
    ({...visit, publicCode: "BD-T0000" + index, participant: "REQUESTER"}))};
  assert.deepEqual(parseMemberHistory(five, key), five);
  assert.throws(() => parseMemberHistory({...five, visits: [...five.visits, visit]}, key));
  assert.throws(() => parseMemberHistory(history, otherKey));
  for (const change of [
    {participant: "ADMIN"}, {phase: "__proto__"}, {phase: "unknown"}, {paymentStatus: 1},
    {publicCode: "BD-ABC12"}, {appointmentAt: "날짜 아님"},
  ]) assert.throws(() => parseMemberHistory({...history, visits: [{...visit, ...change}]}, key));
});
