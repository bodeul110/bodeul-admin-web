import type {ManagerStatus} from "./managerQueue.ts";

type Submission = {
  readonly status: ManagerStatus;
  readonly submissionRevision: string;
  readonly documentSummary: string;
};

type Preview = {
  readonly status: string;
  readonly evidenceToken: string;
  readonly downloadUrl: string;
};

// 서버에서 PENDING_REVIEW로 내려온 건만 검토중으로 매핑된다.
function submissionBlockReason(manager: Submission): string {
  if (manager.status === "승인됨") return "이미 승인한 신청입니다. 승인 결과를 다시 변경할 수 없습니다.";
  if (manager.status === "반려") return "이미 반려한 신청입니다. 매니저가 서류를 다시 제출하면 심사할 수 있습니다.";
  if (manager.status !== "검토중") return "아직 심사 요청이 접수되지 않았습니다. 매니저가 서류를 제출하면 심사할 수 있습니다.";
  if (!/^ts:[0-9]{1,12}:[0-9]{9}$/u.test(manager.submissionRevision)) {
    return "서류 제출 시각을 확인할 수 없습니다. 목록을 새로고침한 뒤 다시 열어 주세요.";
  }
  return "";
}

export function canPreviewManagerDocuments(manager: Submission): boolean {
  return !submissionBlockReason(manager);
}

export function managerReviewReadOnlyReason(manager: Submission): string {
  return submissionBlockReason(manager)
    || (manager.documentSummary.trim() ? "" : "제출된 서류 요약이 없어 승인하거나 반려할 수 없습니다.");
}

function previewBlockReason(previews: readonly Preview[]): string {
  if (previews.length === 0) return "제출된 자격 증빙이 없어 승인할 수 없습니다.";
  if (previews.length !== 1) return "승인하려면 자격 증빙이 한 건만 있어야 합니다.";
  const preview = previews[0]!;
  if (preview.status === "loading" || preview.status === "idle") return "보호 미리보기를 준비하고 있습니다.";
  if (preview.status !== "ready" || !preview.downloadUrl) return "보호 미리보기를 표시할 수 없어 승인할 수 없습니다.";
  const evidence = preview.evidenceToken.trim();
  if (!evidence || evidence.length > 4096) return "문서 확인 정보가 유효하지 않습니다. 심사를 다시 열어 주세요.";
  return "";
}

// 반려에는 승인용 증빙을 보내지 않는다. 제출 상태와 증빙의 최종 일치 여부는 서버가 재검증한다.
export function managerReviewEligibility(
  manager: Submission, previews: readonly Preview[], allDocsChecked: boolean, rejectReason: string,
) {
  const readOnlyReason = managerReviewReadOnlyReason(manager);
  const checkBlock = readOnlyReason || previewBlockReason(previews);
  const reason = rejectReason.trim();
  return {
    readOnlyReason,
    canCheckDocument: !checkBlock,
    approvalReason: checkBlock || (allDocsChecked ? "" : "보호 미리보기와 제출 요약을 확인한 뒤 체크해 주세요."),
    rejectionReason: readOnlyReason || (!reason ? "반려하려면 사유를 입력해 주세요."
      : reason.length > 500 ? "반려 사유는 500자 이내로 입력해 주세요." : ""),
  };
}
