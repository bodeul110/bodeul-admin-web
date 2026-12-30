import assert from "node:assert/strict";
import test from "node:test";

import {handleAppointmentOperations, operationPageParams} from "./appointment-operations.ts";
import type {AdminDetailRole} from "./admin-auth.ts";
import type {AdminAuditCommand} from "./postgres.ts";
import {
  allOperations, todayOperations, operationLabel, operationsPageSize, parseOperationPage,
  type OperationPage, type OperationQuery,
} from "../src/appointmentOperations.ts";

const page: OperationPage = {
  asOf: "2028-02-28T15:01:00Z", today: "2028-02-29",
  counts: {today: 2, assign: 1, deposit: 3, active: 1},
  page: 1, total: 2,
  items: [
    {publicCode: "BD-A00001", appointmentAt: "2028-02-29T08:00:00+09:00",
      hospitalAppointmentAt: "2028-02-29T09:00:00+09:00", hospitalName: "가상병원",
      phase: "active", paymentStatus: "DEPOSIT_CONFIRMED", step: "병원 이동"},
    {publicCode: "BD-A00002", appointmentAt: "2028-02-29T11:00:00+09:00",
      hospitalAppointmentAt: null, hospitalName: "가상병원",
      phase: "preview", paymentStatus: "PREVIEW_MATCHING", step: null},
  ],
};

type Dependencies = Parameters<typeof handleAppointmentOperations>[3];
const actorId = "5f0dcf7a-a842-4b79-985d-f94cf880db4a";

test("모의 결제·취소·동행 종료 후 일지 대기를 목록과 상세에서 동일하게 구분한다", () => {
  assert.equal(operationLabel({phase: "preview", paymentStatus: "PREVIEW_MATCHING"}), "모의 매칭 대기");
  assert.equal(operationLabel({phase: "preview", paymentStatus: "PREVIEW_DEPOSIT_DUE"}), "모의 입금 대기");
  assert.equal(operationLabel({phase: "canceled", paymentStatus: "PREVIEW_EXPIRED"}), "만료");
  assert.equal(operationLabel({phase: "canceled", paymentStatus: "CANCELED"}), "취소");
  assert.equal(operationLabel({phase: "closing", paymentStatus: "AUTHORIZED"}), "일지 대기");
});

function fixture(role: AdminDetailRole = "OPERATIONS") {
  const queries: OperationQuery[] = [];
  const audits: AdminAuditCommand[] = [];
  const deps: Dependencies = {
    mode: "enforce", allowedAppIds: new Set(["admin-web"]), mfaMode: "enforce",
    async verifyIdToken() { return {uid: "admin-uid", mfaVerified: true}; },
    async verifyAppCheckToken() { return {status: "valid", identity: {appId: "admin-web"}}; },
    recordVerdict() {},
    async findAppUserByFirebaseUid() {
      return {id: actorId, role: "ADMIN", adminRole: role, breakGlassExpiresAt: null};
    },
    async listAppointmentOperations(query) { queries.push(query); return page; },
    async recordAdminAccessAudit(command) { audits.push(command); return "audit-id"; },
  };
  const request = (search = "", overrides: Partial<Dependencies> = {}) =>
    handleAppointmentOperations("Bearer test-token", "test-app-check", new URLSearchParams(search), {...deps, ...overrides});
  return {deps, request, queries, audits};
}

test("로그인·다중 인증·앱 확인과 관리자 자격 검증을 통과하기 전에는 목록을 조회하지 않는다", async () => {
  const {request, queries, audits, deps} = fixture();
  const params = new URLSearchParams();
  assert.equal((await handleAppointmentOperations(null, "test-app-check", params, deps)).status, 401);
  assert.equal((await request("", {async verifyIdToken() { return {uid: "admin-uid"}; }})).status, 401);
  assert.equal((await handleAppointmentOperations("Bearer test-token", null, params, deps)).status, 401);
  assert.equal((await request("", {async findAppUserByFirebaseUid() {
    return {id: "manager", role: "MANAGER", adminRole: null, breakGlassExpiresAt: null};
  }})).status, 403);
  assert.deepEqual(queries, []);
  assert.deepEqual(audits, []);
});

test("개발 관리자는 필터 검사 전에 거부하고 조회 거부 사실을 기록한다", async () => {
  const {request, queries, audits} = fixture("DEVELOPER");
  const result = await request("filter=invalid");
  assert.equal(result.status, 403);
  assert.deepEqual(queries, []);
  assert.deepEqual(audits.map(audit => audit.outcome), ["DENIED"]);
});

test("최고·운영 관리자에게 목록 필드만 반환하고 감사에는 해당 페이지의 건수만 남긴다", async () => {
  for (const role of ["SUPER_ADMIN", "OPERATIONS"] as const) {
    const {request, audits} = fixture(role);
    const result = await request("filter=scheduled&day=today", {
      async listAppointmentOperations() {
        return {...page, source: "서버 전용", counts: {...page.counts, hidden: 9},
          items: page.items.map(item => ({...item, id: "내부 식별자", patientName: "가상 환자",
            guardianName: "가상 보호자", managerUserId: "가상 매니저", phone: "연락처", departmentName: "진료과"}))};
      },
    });
    assert.deepEqual(result, {status: 200, body: page});
    assert.deepEqual(audits, [{
      actorAdminUserId: actorId, action: "VIEW", resourceType: "APPOINTMENT_OPERATIONS_LIST",
      resourceId: "all", reason: "", outcome: "ALLOWED", metadata: {count: 2},
    }]);
  }
});

test("기본 목록·오늘 일정·윤일과 요청 페이지를 정규화하여 고정 크기로 조회한다", async () => {
  const {request, queries} = fixture();
  for (const search of ["", "filter=scheduled&day=today", "filter=active&day=2028-02-29&page=3"]) {
    assert.equal((await request(search)).status, 200);
  }
  assert.deepEqual(queries, [allOperations, todayOperations, {filter: "active", day: "2028-02-29", page: 3}]);
  assert.deepEqual(operationPageParams(queries[2]), ["active", "2028-02-29", 3, operationsPageSize]);
});

test("미지원 상태·잘못된 달력 날짜·범위 밖 페이지는 조회하지 않고 실패를 기록한다", async () => {
  const {request, queries, audits} = fixture();
  const invalid = ["filter=unknown", "filter=__proto__", "filter=constructor", "day=0000-01-01", "day=2027-02-29",
    "day=2028-04-31", "day=2028-13-01", "day=2028-1-1", "day=2028-01-01T00:00:00Z",
    "page=0", "page=-1", "page=1.5", "page=1e3", "page=1000000000"];
  for (const query of invalid) {
    const result = await request(query);
    assert.equal(result.status, 400, query);
    assert.equal("error" in result.body && result.body.error, "invalid_operations_filter", query);
  }
  assert.deepEqual(queries, []);
  assert.deepEqual(audits.map(audit => audit.outcome), invalid.map(() => "FAILED"));
});

test("조회 실패·손상된 응답·감사 저장 실패 모두 내부 사유와 예약 정보를 노출하지 않는다", async () => {
  const {request, audits} = fixture();
  const results = [
    await request("", {async listAppointmentOperations() { throw new Error("내부 조회 오류"); }}),
    await request("", {async listAppointmentOperations() { return {...page, total: 0}; }}),
    await request("", {async recordAdminAccessAudit(command) {
      audits.push(command);
      throw new Error("내부 감사 오류");
    }}),
  ];
  for (const result of results) {
    assert.equal(result.status, 503);
    assert.deepEqual(result.body, {error: "operations_unavailable", message: "예약·동행 목록을 불러오지 못했습니다."});
  }
  assert.deepEqual(audits.map(audit => audit.outcome), ["FAILED", "FAILED", "ALLOWED", "FAILED"]);
});

test("조회 결과가 비었거나 마지막 페이지가 일부만 찬 경우에도 전체 현황 집계값을 유지한다", async () => {
  const empty = {...page, total: 0, items: []};
  const last = {...page, total: operationsPageSize + 2, page: 2};
  assert.deepEqual(parseOperationPage(last), last);
  const {request, audits} = fixture();
  const result = await request("filter=closing", {async listAppointmentOperations() { return empty; }});
  assert.deepEqual(result, {status: 200, body: empty});
  assert.deepEqual(audits[0].metadata, {count: 0});
});

test("목록 응답의 집계·페이지·일시·표시 필드가 잘못되면 전체 응답을 거부한다", () => {
  for (const invalid of [
    null, [], {...page, asOf: "오류"}, {...page, today: "2028-02-30"}, {...page, counts: null},
    {...page, counts: {...page.counts, today: -1}}, {...page, counts: {...page.counts, assign: 0.1}},
    {...page, counts: {...page.counts, deposit: "0"}}, {...page, counts: {...page.counts, active: 2 ** 53}},
    {...page, page: 0}, {...page, page: 2}, {...page, total: 3}, {...page, items: null},
  ]) assert.throws(() => parseOperationPage(invalid));
  for (const change of [
    {publicCode: "BD-ABC1234"}, {phase: "__proto__"}, {phase: "unknown"}, {appointmentAt: null},
    {hospitalAppointmentAt: "미등록"}, {hospitalName: 9}, {paymentStatus: null}, {step: {}},
  ]) {
    const items = [page.items[0], {...page.items[1], ...change}];
    assert.throws(() => parseOperationPage({...page, items}));
  }
});
