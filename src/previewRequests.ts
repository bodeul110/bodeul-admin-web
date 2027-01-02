export const queues = {
  QUALIFICATION: "선택 자격",
  WITHDRAWAL: "탈퇴 검토",
  CLIENT: "환자·보호자 문의",
  MANAGER: "매니저 문의",
} as const;
export type Queue = keyof typeof queues;
export const proofs = {CARE: "요양보호사 자격증", PRIVATE: "간병사 자격증", DEMENTIA: "치매교육 수료증"} as const;
export type Proof = keyof typeof proofs;
export const decisions = {CHECKED: "승인", UNREADABLE: "반려 · 식별 불가", WRONG_KIND: "반려 · 서류 종류 불일치"} as const;
export type Decision = keyof typeof decisions;
export const roles = {PATIENT: "환자", GUARDIAN: "보호자", MANAGER: "매니저"} as const;

export type RequestRow = {
  key: string;
  kind: Proof | "WITHDRAWAL" | "INQUIRY";
  role: keyof typeof roles;
  date: string;
  version: string;
  answered: boolean;
};
export type RequestPage = {view: "list"; items: RequestRow[]; more: boolean; support: boolean; omitted?: true; replies?: true};
export type RequestDetail = {view: "inspect"; image: string; title: string; body: string; response: string; invalidPhoto: boolean; receipt?: string};
export type RequestResult = RequestPage | RequestDetail | {view: "review"} | {view: "reply"};
export type PreviewCommand =
  | {view: "list"; queue: Queue; page: number; after?: string}
  | {view: "inspect"; queue: "QUALIFICATION"; key: string; kind: Proof; version: string}
  | {view: "review"; queue: "QUALIFICATION"; key: string; kind: Proof; version: string; reason: Decision}
  | {view: "inspect"; queue: "CLIENT" | "MANAGER"; key: string; version: string; reason: string}
  | {view: "reply"; queue: "CLIENT" | "MANAGER"; key: string; version: string; receipt: string; answer: string};

export function validReceipt(value: unknown): value is string {
  return typeof value === "string" && /^\d{13}\.[A-Za-z0-9_-]{43}$/u.test(value);
}

export function validAnswer(value: unknown): value is string {
  return typeof value === "string" && value.length <= 1000 && value.trim().length > 0
    && !/[\p{Cc}\p{Cs}]/u.test(value.replace(/\n/g, ""));
}

export function isSupport(queue: Queue): queue is "CLIENT" | "MANAGER" {
  return queue === "CLIENT" || queue === "MANAGER";
}

export function validVersion(value: unknown): value is string {
  return typeof value === "string" && /^[1-9][0-9]{0,18}$/u.test(value) && BigInt(value) < 9223372036854775807n;
}

export function validRow(value: unknown, queue: Queue): value is RequestRow {
  if (typeof value !== "object" || !value || Array.isArray(value)) return false;
  const row = value as Partial<RequestRow>;
  if (typeof row.key !== "string" || typeof row.kind !== "string" || typeof row.role !== "string"
    || !Object.hasOwn(roles, row.role) || typeof row.date !== "string" || !Number.isFinite(Date.parse(row.date))
    || !validVersion(row.version) || typeof row.answered !== "boolean") return false;
  if (isSupport(queue)) return row.kind === "INQUIRY" && /^[a-zA-Z0-9]{20}$/u.test(row.key)
    && (queue === "MANAGER") === (row.role === "MANAGER");
  return /^[a-f0-9]{64}$/u.test(row.key) && (queue === "WITHDRAWAL" ? row.kind === "WITHDRAWAL"
    : row.role === "MANAGER" && Object.hasOwn(proofs, row.kind));
}

export function parseRequestResult(value: unknown, command: PreviewCommand): RequestResult {
  if (value && typeof value === "object" && "view" in value && value.view === command.view) {
    const result = value as RequestResult;
    if (result.view === "review") return {view: "review"};
    if (result.view === "reply") return {view: "reply"};
    if (result.view === "list" && Array.isArray(result.items) && result.items.length <= 25
      && result.items.every(item => validRow(item, command.queue))
      && (result.omitted === undefined || (isSupport(command.queue) && result.omitted === true))
      && (result.replies === undefined || (isSupport(command.queue) && result.replies === true && result.support))
        && typeof result.more === "boolean" && typeof result.support === "boolean") return result;
    if (result.view === "inspect" && typeof result.image === "string" && result.image.length <= 550000
      && (result.image === "" || /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+=*$/u.test(result.image))
      && (command.queue !== "QUALIFICATION" || result.image.startsWith("data:image/png;base64,"))
      && (result.receipt === undefined || (isSupport(command.queue) && !result.response && validReceipt(result.receipt)))
        && typeof result.invalidPhoto === "boolean" && typeof result.title === "string"
      && typeof result.body === "string" && typeof result.response === "string") return result;
  }
  throw new Error("검수 결과를 확인할 수 없습니다.");
}
