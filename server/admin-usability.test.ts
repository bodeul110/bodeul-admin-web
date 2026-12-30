import assert from "node:assert/strict";
import test from "node:test";
import {initialFilter, managerQueue, pageOf, type ManagerStatus} from "../src/managerQueue.ts";
import {normalizePublicCode} from "../src/appointmentSearch.ts";

function manager(name: string, status: ManagerStatus, joinedAt: number, uploaded = true) {
  return {
    name, status, joinedAt, email: "Ab***@example.test", phone: "010-****-1234",
    documentSummary: "제출된 심사 정보", reviewNote: "",
    documentFiles: {license: uploaded ? {fullPath: "example"} : undefined},
  };
}

test("심사 우선순은 서류를 갖춘 대기·검토 건을 오래된 가입일 순으로 보여 주고 원본은 바꾸지 않는다", () => {
  const rows = [
    manager("가", "승인됨", 1),
    manager("나", "대기", 2, false),
    manager("다", "검토중", 9),
    manager("라", "대기", 3),
    {...manager("마", "대기", 4), documentSummary: " "},
  ];
  const {items, statuses} = managerQueue(rows, initialFilter);
  assert.deepEqual(items.map(item => item.name), ["라", "다", "나", "마", "가"]);
  assert.deepEqual(statuses, {전체: 5, 대기: 3, 검토중: 1, 승인됨: 1, 반려: 0});
  assert.deepEqual(rows.map(item => item.name), ["가", "나", "다", "라", "마"]);
});

test("대시보드 심사 준비와 서류 미비 집계는 대기·검토 중인 매니저만 나눠서 목록으로 연결한다", () => {
  const rows = [
    manager("가", "승인됨", 1),
    manager("나", "대기", 2, false),
    manager("다", "검토중", 3),
    {...manager("라", "검토중", 4), documentSummary: " "},
    manager("마", "반려", 5, false),
    manager("바", "대기", 6),
    {...manager("사", "대기", 7, false), documentSummary: ""},
  ];
  const summary = managerQueue(rows, initialFilter);
  const ready = managerQueue(rows, {...initialFilter, status: "심사 준비"});
  const missing = managerQueue(rows, {...initialFilter, status: "서류 미비"});
  assert.deepEqual(ready.items, [rows[2], rows[5]]);
  assert.deepEqual(missing.items, [rows[1], rows[3], rows[6]]);
  assert.deepEqual(summary.reviewGroups, {"심사 준비": ready.items.length, "서류 미비": missing.items.length});
  assert.equal(summary.statuses.대기 + summary.statuses.검토중, ready.items.length + missing.items.length);
  assert.deepEqual(missing.documents, {전체: 3, 요약: 1, 증빙: 1, 미제출: 2, 메모: 0});
  assert.deepEqual(managerQueue(rows, {...initialFilter, status: "서류 미비", query: "라", documents: "증빙"}).items, [rows[3]]);
  assert.deepEqual(managerQueue([], initialFilter).reviewGroups, {"심사 준비": 0, "서류 미비": 0});
});

test("이름과 마스킹된 연락처로만 검색하고 서류 본문·메모·숨은 전화번호는 검색하지 않는다", () => {
  const rows = [{...manager("김보들", "대기", 3), reviewNote: "반려사유"}];
  for (const query of ["김 보들", "ab***", "010****1234", "1234"]) {
    assert.equal(managerQueue(rows, {...initialFilter, query}).items.length, 1);
  }
  for (const query of ["심사 정보", "반려사유", "01000001234"]) {
    assert.equal(managerQueue(rows, {...initialFilter, query}).items.length, 0);
  }
});

test("심사 상태와 서류 필터의 개수는 검색어와 다른 필터를 유지한 결과를 반영한다", () => {
  const rows = [
    {...manager("김하나", "반려", 1), reviewNote: "재제출"},
    manager("김하늘", "반려", 2, false),
    manager("김해준", "대기", 3, false),
    manager("이하늘", "반려", 4, false),
  ];
  const result = managerQueue(rows, {...initialFilter, query: "김", status: "반려", documents: "미제출"});
  assert.deepEqual(result.items, [rows[1]]);
  assert.deepEqual(result.documents, {전체: 2, 요약: 2, 증빙: 1, 미제출: 1, 메모: 1});
  assert.deepEqual(result.statuses, {전체: 2, 대기: 1, 검토중: 0, 승인됨: 0, 반려: 1});
});

test("가입일이 누락되면 두 방향 모두 끝에 정렬하고 새로고침으로 줄어든 페이지를 보정한다", () => {
  const rows = [manager("나", "대기", 0), manager("다", "검토중", 2), manager("가", "대기", 1)];
  assert.deepEqual(managerQueue(rows, {...initialFilter, sort: "최신"}).items, [rows[1], rows[2], rows[0]]);
  assert.deepEqual(managerQueue(rows, {...initialFilter, sort: "과거"}).items, [rows[2], rows[1], rows[0]]);
  assert.deepEqual(managerQueue(rows, {...initialFilter, sort: "이름"}).items, [rows[2], rows[0], rows[1]]);
  assert.deepEqual(pageOf(rows, 5, 2), {page: 2, pages: 2, items: [rows[2]]});
  assert.deepEqual(pageOf([], 5), {page: 1, pages: 1, items: []});
});

test("예약 코드는 정확한 6자리만 처리하고 긴 문자열을 앞에서 잘라 검색하지 않는다", () => {
  for (const text of ["abc123", " bdABC123 ", "BD-abc123"]) {
    assert.equal(normalizePublicCode(text), "BD-ABC123");
  }
  assert.equal(normalizePublicCode("bd1234"), "BD-BD1234");
  for (const text of ["", "12345", "BD-ABC1234", "ABC 123", "BD--ABC123", "BD-12345한", "ß1234"]) {
    assert.equal(normalizePublicCode(text), null);
  }
});
