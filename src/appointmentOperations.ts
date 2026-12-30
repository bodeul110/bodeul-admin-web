export const phaseLabels = {
  assign: "배정 대기", deposit: "입금 대기", preview: "모의 매칭·입금 대기",
  matched: "동행 예정", active: "동행 중", closing: "일지 대기", completed: "완료",
  canceled: "취소·만료", check: "확인 필요",
} as const;
export const operationFilters = {all: "전체", scheduled: "취소·만료 제외", ...phaseLabels};
export type OperationPhase = keyof typeof phaseLabels;
export function isOperationPhase(value: unknown): value is OperationPhase {
  return typeof value === "string" && Object.hasOwn(phaseLabels, value);
}

export function operationLabel({phase, paymentStatus}: Pick<OperationItem, "phase" | "paymentStatus">) {
  if (phase === "canceled") return paymentStatus === "PREVIEW_EXPIRED" ? "만료" : "취소";
  if (phase === "preview") return paymentStatus === "PREVIEW_DEPOSIT_DUE" ? "모의 입금 대기" : "모의 매칭 대기";
  return phaseLabels[phase];
}

export type OperationFilter = keyof typeof operationFilters;
export type OperationQuery = {filter: OperationFilter; day: string; page: number};
export const allOperations: OperationQuery = {filter: "all", day: "", page: 1};
export const todayOperations: OperationQuery = {filter: "scheduled", day: "today", page: 1};
export const operationsPageSize = 10;

export type OperationItem = {
  publicCode: string;
  appointmentAt: string;
  hospitalAppointmentAt: string | null;
  hospitalName: string;
  phase: OperationPhase;
  paymentStatus: string;
  step: string | null;
};
export type OperationPage = {
  asOf: string;
  today: string;
  counts: {today: number; assign: number; deposit: number; active: number};
  items: OperationItem[];
  total: number;
  page: number;
};

export function isOperationDay(day: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(day) || day.startsWith("0000")) return false;
  const date = new Date(day);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === day;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isTime(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

export function parseOperationPage(data: unknown): OperationPage {
  const invalid = () => new Error("예약 목록 응답을 확인할 수 없습니다. 다시 불러와 주세요.");
  if (!isRecord(data) || !isTime(data.asOf) || typeof data.today !== "string" || !isOperationDay(data.today)
    || !isCount(data.total) || !isCount(data.page) || data.page < 1
    || data.page > Math.max(1, Math.ceil(data.total / operationsPageSize))
    || !Array.isArray(data.items) || data.items.length !== Math.min(operationsPageSize, data.total - (data.page - 1) * operationsPageSize)
    || !isRecord(data.counts)) throw invalid();
  const {today, assign, deposit, active} = data.counts;
  if (!isCount(today) || !isCount(assign) || !isCount(deposit) || !isCount(active)) throw invalid();
  const items = data.items.map((item: unknown) => {
    if (!isRecord(item) || typeof item.publicCode !== "string" || !/^BD-[A-Z0-9]{6}$/u.test(item.publicCode)
      || !isTime(item.appointmentAt) || !(item.hospitalAppointmentAt === null || isTime(item.hospitalAppointmentAt))
      || typeof item.hospitalName !== "string" || typeof item.paymentStatus !== "string"
      || !isOperationPhase(item.phase)
      || !(item.step === null || typeof item.step === "string")) throw invalid();
    return {publicCode: item.publicCode, appointmentAt: item.appointmentAt, hospitalAppointmentAt: item.hospitalAppointmentAt,
      hospitalName: item.hospitalName, paymentStatus: item.paymentStatus, phase: item.phase, step: item.step};
  });
  return {asOf: data.asOf, today: data.today, counts: {today, assign, deposit, active}, items,
    total: data.total, page: data.page};
}
