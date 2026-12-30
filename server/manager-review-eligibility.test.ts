import assert from "node:assert/strict";
import test from "node:test";
import {
  canPreviewManagerDocuments, managerReviewEligibility, managerReviewReadOnlyReason,
} from "../src/managerReviewEligibility.ts";

const submission = {
  status: "검토중", submissionRevision: "ts:1787961600:000000000", documentSummary: "가상 증빙 제출",
} as const;
const preview = {status: "ready", downloadUrl: "blob:example", evidenceToken: "test-evidence"};

test("이미 심사한 신청과 미제출 회원은 증빙 확인 기록이 있어도 조회만 가능하다", () => {
  for (const status of ["승인됨", "반려", "대기"] as const) {
    const manager = {...submission, status};
    const result = managerReviewEligibility(manager, [preview], true, "테스트 사유");
    assert.equal(canPreviewManagerDocuments(manager), false);
    assert.equal(result.canCheckDocument, false);
    assert.match(result.readOnlyReason, status === "승인됨" ? /이미 승인/u : status === "반려" ? /이미 반려/u : /접수되지/u);
    assert.equal(result.approvalReason, result.readOnlyReason);
    assert.equal(result.rejectionReason, result.readOnlyReason);
  }
});

test("제출 시각 식별자가 없거나 서버 형식과 다르면 보호 미리보기와 처리를 막는다", () => {
  for (const submissionRevision of ["", " ", "ts:1:0", "ts:1234567890123:000000000", "ts:-1:000000000", "ts:1:00000000a"]) {
    const manager = {...submission, submissionRevision};
    assert.equal(canPreviewManagerDocuments(manager), false);
    const result = managerReviewEligibility(manager, [preview], true, "가상 사유");
    assert.match(result.approvalReason, /제출 시각/u);
    assert.match(result.rejectionReason, /제출 시각/u);
  }
});

test("서류 요약이 비어 있으면 보호 미리보기 권한은 유지하고 승인과 반려를 막는다", () => {
  const manager = {...submission, documentSummary: "  "};
  assert.equal(canPreviewManagerDocuments(manager), true);
  const result = managerReviewEligibility(manager, [preview], true, "가상 사유");
  assert.equal(result.readOnlyReason, managerReviewReadOnlyReason(manager));
  assert.match(result.approvalReason, /요약/u);
  assert.match(result.rejectionReason, /요약/u);
});

test("자격 증빙 한 건과 유효한 미리보기가 없으면 승인만 차단한다", () => {
  for (const previews of [
    [], [preview, preview], [{...preview, status: "loading"}], [{...preview, status: "missing"}],
    [{...preview, status: "error"}], [{...preview, downloadUrl: ""}],
    [{...preview, evidenceToken: "  "}], [{...preview, evidenceToken: "x".repeat(4097)}],
  ]) {
    const result = managerReviewEligibility(submission, previews, true, "서류를 다시 제출해 주세요.");
    assert.equal(result.readOnlyReason, "");
    assert.equal(result.canCheckDocument, false);
    assert.ok(result.approvalReason);
    assert.equal(result.rejectionReason, "");
  }
});

test("보호 미리보기만 준비된 경우 승인에는 담당자 확인이 필요하고 반려에는 사유가 필요하다", () => {
  const unchecked = managerReviewEligibility(submission, [preview], false, "   ");
  assert.equal(unchecked.canCheckDocument, true);
  assert.match(unchecked.approvalReason, /확인/u);
  assert.match(unchecked.rejectionReason, /사유/u);
  const checked = managerReviewEligibility(submission, [preview], true, "가".repeat(501));
  assert.equal(checked.approvalReason, "");
  assert.match(checked.rejectionReason, /500자/u);
  assert.equal(managerReviewEligibility(submission, [preview], false, "가".repeat(500)).rejectionReason, "");
});
