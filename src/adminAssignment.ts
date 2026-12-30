import {PAYMENT_LABELS} from "./adminPayment.ts";
import type {OperationPhase} from "./appointmentOperations.ts";

export type AssignmentManager = {readonly id: string; readonly name: string; readonly email: string};
export type AssignmentManagerPage = {readonly items: readonly AssignmentManager[]; readonly hasMore: boolean};

type PaymentInfo = {readonly paymentMethod: string; readonly paymentStatus: string};
type AssignmentInfo = PaymentInfo & {readonly status: string; readonly managerUserId: string; readonly version: number;
  readonly phase?: string};

const scheduleFormat = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

export function formatAppointmentTime(value: string | null): string {
  if (!value) return "미등록";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "시간 확인 필요" : scheduleFormat.format(date);
}

const methodLabels: Record<string, string> = {
  CARD: "카드", EASY_PAY: "간편 결제", ON_SITE: "현장 결제", BANK_TRANSFER: "무통장입금",
};
const paymentLabels: Record<string, string> = {
  ...PAYMENT_LABELS,
  PENDING: "결제 대기", AUTHORIZED: "결제 승인", DEFERRED: "현장 결제 예정",
  PREVIEW_MATCHING: "모의 결제 · 매칭 대기", PREVIEW_DEPOSIT_DUE: "모의 결제 · 입금 대기",
  PREVIEW_CARD_SIMULATED: "모의 결제 · 카드 체험 완료", PREVIEW_DEPOSIT_SIMULATED: "모의 결제 · 입금 체험 완료",
  PREVIEW_EXPIRED: "모의 결제 · 기한 만료",
};

export function paymentMethodLabel(method: string): string {
  return methodLabels[method] || "결제 수단 확인 필요";
}

export function appointmentPaymentLabel(status: string, phase?: OperationPhase): string {
  // 앱에서 취소해도 모의 결제의 마지막 상태는 원본에 남는다.
  if (phase === "canceled" && (status === "PREVIEW_MATCHING" || status === "PREVIEW_DEPOSIT_DUE")) {
    return "모의 결제 · 예약 취소";
  }
  return paymentLabels[status] || (isPreviewPayment(status) ? "모의 결제" : "결제 상태 확인 필요");
}

export function isPreviewPayment(status: string): boolean {
  return status.startsWith("PREVIEW_");
}

export function hasAdminPaymentLedger(item: PaymentInfo): boolean {
  return item.paymentMethod === "BANK_TRANSFER" && !isPreviewPayment(item.paymentStatus);
}

export function appointmentVersion(value: unknown): number {
  if (!Number.isSafeInteger(value) || Number(value) < 0) throw new Error("예약 버전이 올바르지 않습니다.");
  return Number(value);
}

export function assignmentBlockReason(item: AssignmentInfo): string {
  if (item.paymentStatus === "PREVIEW_EXPIRED") return "모의 결제 기한이 지나 배정할 수 없습니다.";
  if (item.status === "CANCELED") return "취소된 예약은 배정할 수 없습니다.";
  if (isPreviewPayment(item.paymentStatus)) return "모의 결제 예약은 앱에서 매칭하며 관리자가 직접 배정할 수 없습니다.";
  if (item.status !== "REQUESTED" || item.managerUserId) return "현재 예약은 신규 배정 대상이 아닙니다.";
  if (!Number.isSafeInteger(item.version) || item.version < 0) return "최신 예약 정보를 다시 조회해 주세요.";
  if (hasAdminPaymentLedger(item) && item.paymentStatus !== "DEPOSIT_CONFIRMED") {
    return item.paymentStatus === "AWAITING_DEPOSIT" || item.paymentStatus === "REVIEW_REQUIRED"
      ? "무통장입금 확인을 마치면 매니저를 배정할 수 있습니다."
      : "현재 결제 상태에서는 매니저를 배정할 수 없습니다.";
  }
  if (item.phase && item.phase !== "assign") return "예약과 동행 상태를 다시 확인해 주세요.";
  return "";
}

export function canAssignManager(item: AssignmentInfo): boolean {
  return !assignmentBlockReason(item);
}

export function assignmentManagerLabel(manager: AssignmentManager): string {
  return manager.name ? `${manager.name}${manager.email ? ` (${manager.email})` : ` · ${manager.id}`}`
    : manager.email || `이름 미등록 · ${manager.id}`;
}

export function assignedManagerLabel(item: {managerUserId: string; managerName: string}): string {
  return item.managerUserId ? item.managerName || `이름 확인 필요 · ${item.managerUserId}` : "미배정";
}

export function parseAssignmentManagers(value: unknown): AssignmentManagerPage {
  if (!value || typeof value !== "object" || !("items" in value) || !Array.isArray(value.items)
    || !("hasMore" in value) || typeof value.hasMore !== "boolean" || value.items.length > 50) {
    throw new Error("매니저 목록 형식이 올바르지 않습니다.");
  }
  const items = value.items.map((item: unknown) => {
    if (!item || typeof item !== "object" || !("id" in item) || typeof item.id !== "string"
      || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu.test(item.id)
      || !("name" in item) || typeof item.name !== "string"
      || !("email" in item) || typeof item.email !== "string") throw new Error("매니저 목록 형식이 올바르지 않습니다.");
    return {id: item.id, name: item.name, email: item.email};
  });
  return {items, hasMore: value.hasMore};
}
