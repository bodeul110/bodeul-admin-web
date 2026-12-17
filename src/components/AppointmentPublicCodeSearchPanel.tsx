import {Icon} from "./Icon";
import {normalizePublicCode} from "../appointmentSearch";
import {useRef, useState} from "react";
import type {FormEvent} from "react";
import type {User as FirebaseUser} from "firebase/auth";
import {AdminPaymentPanel} from "./AdminPaymentPanel";
import {AdminCompanionAssignmentPanel} from "./AdminCompanionAssignmentPanel";
import {assignedManagerLabel} from "../adminAssignment";

import {
  BodeulApiError,
  fetchAppointmentByPublicCode,
  type AppointmentPublicCodeSearchItem,
  type BodeulDataBackend,
} from "../bodeulApi";

type AppointmentPublicCodeSearchPanelProps = {
  readonly currentUser: FirebaseUser | null;
  readonly dataBackend: BodeulDataBackend;
  readonly apiBaseUrl: string;
};

export function AppointmentPublicCodeSearchPanel({
  currentUser,
  dataBackend,
  apiBaseUrl,
}: AppointmentPublicCodeSearchPanelProps) {
  const [publicCode, setPublicCode] = useState("");
  const [item, setItem] = useState<AppointmentPublicCodeSearchItem | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [assigning, setAssigning] = useState(false);
  const [searchRevision, setSearchRevision] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const locked = isLoading || assigning || paymentBusy;
  const isApiMode = dataBackend === "api";

  function changeCode(code: string) {
    if (locked) return;
    setPublicCode(code);
    setItem(null);
    setMessage("");
  }

  async function search(event: FormEvent) {
    event.preventDefault();
    if (!currentUser || !isApiMode || locked) {
      return;
    }

    const normalizedCode = normalizePublicCode(publicCode);
    if (!normalizedCode) {
      setItem(null);
      setMessage("예약 코드는 영문 또는 숫자 6자리입니다. 예: BD-ABC123 또는 ABC123");
      input.current?.focus();
      return;
    }

    setIsLoading(true);
    setSearchRevision((value) => value + 1);
    setItem(null);
    setMessage("");
    try {
      const result = await fetchAppointmentByPublicCode(currentUser, normalizedCode, {baseUrl: apiBaseUrl});
      setPublicCode(normalizedCode);
      setItem(result);
    } catch (error) {
      setItem(null);
      setMessage(resolveErrorMessage(error));
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-5">
      <form onSubmit={search} className="max-w-xl">
        <label htmlFor="public-code" className="mb-2 block font-medium">예약 코드</label>
        <div className="flex gap-2">
          <div className="relative min-w-0 flex-1">
            <input id="public-code" ref={input} disabled={locked} value={publicCode} spellCheck={false}
              onChange={(event) => changeCode(event.target.value)}
              placeholder="BD-ABC123" autoComplete="off" autoCapitalize="characters"
              aria-describedby={message ? "code-message" : undefined}
              className="admin-field block w-full pr-10 uppercase" />
            {publicCode && <button type="button" className="icon-button absolute top-0 right-0"
              disabled={locked} aria-label="예약 코드 지우기" title="예약 코드 지우기"
              onClick={() => { changeCode(""); input.current?.focus(); }}><Icon name="x" size={16} /></button>}
          </div>
          <button type="submit" disabled={!currentUser || !isApiMode || locked}
            className="primary-action min-w-20">
            <Icon name={isLoading ? "loader-circle" : "search"} size={16} className={isLoading ? "motion-safe:animate-spin" : ""} />
            {isLoading ? "검색 중" : "검색"}
          </button>
        </div>
      </form>

      {!isApiMode && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
          현재 환경에서는 예약을 검색할 수 없습니다.
        </p>
      )}
      {message && (
        <p id="code-message" role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
          {message}
        </p>
      )}

      {item && (
        <section aria-label="예약 정보" className="overflow-hidden rounded-lg border border-gray-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-4 py-3">
            <div>
              <p className="text-xs font-medium text-gray-500">예약 코드</p>
              <p role="status" className="mt-1 text-lg font-semibold text-gray-900">{item.publicCode}</p>
            </div>
            <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-medium text-blue-700">
              {statusLabel(item.status)}
            </span>
          </div>
          <dl className="grid gap-4 px-4 py-4 sm:grid-cols-2">
            <ResultField label="병원" value={`${item.hospitalName} · ${item.departmentName}`} />
            <ResultField label="예약 일시" value={formatDateTime(item.appointmentAt)} />
            <ResultField label="환자" value={item.patientName || "-"} />
            <ResultField label="보호자" value={item.guardianName || "-"} />
            <ResultField label="배정 매니저" value={assignedManagerLabel(item)} />
            <ResultField label="내부 예약 ID" value={item.id} breakAll />
          </dl>
        </section>
      )}
      {item && currentUser && isApiMode && (
        <AdminCompanionAssignmentPanel key={`${currentUser.uid}:${item.id}:${apiBaseUrl}:${searchRevision}`}
          currentUser={currentUser} item={item} apiBaseUrl={apiBaseUrl} onBusyChange={setAssigning}
          onAssigned={async () => {
            setItem(await fetchAppointmentByPublicCode(currentUser, item.publicCode, {baseUrl: apiBaseUrl}));
          }} />
      )}
      {item && currentUser && isApiMode && item.paymentMethod === "BANK_TRANSFER" && (
        <AdminPaymentPanel key={`${currentUser.uid}:${item.id}:${apiBaseUrl}`} currentUser={currentUser}
          appointmentRequestId={item.id} apiBaseUrl={apiBaseUrl} onBusyChange={setPaymentBusy} />
      )}
    </div>
  );
}

function ResultField({label, value, breakAll = false}: {label: string; value: string; breakAll?: boolean}) {
  return (
    <div>
      <dt className="text-xs font-medium text-gray-500">{label}</dt>
      <dd className={`mt-1 text-sm text-gray-900 ${breakAll ? "break-all" : ""}`}>{value}</dd>
    </div>
  );
}

function resolveErrorMessage(error: unknown): string {
  if (error instanceof BodeulApiError) {
    return error.message;
  }
  return "예약 코드 검색 중 알 수 없는 오류가 발생했습니다.";
}

function formatDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString("ko-KR");
}

function statusLabel(status: string): string {
  const labels: Record<string, string> = {
    REQUESTED: "매칭 대기",
    MATCHED: "매칭 완료",
    IN_PROGRESS: "동행 중",
    COMPLETED: "완료",
    CANCELED: "취소",
  };
  return labels[status] || status;
}
