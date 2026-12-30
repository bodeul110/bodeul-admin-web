import {Icon} from "./Icon";
import {normalizePublicCode} from "../appointmentSearch";
import {operationLabel} from "../appointmentOperations";
import {useEffect, useRef, useState} from "react";
import type {FormEvent} from "react";
import type {User as FirebaseUser} from "firebase/auth";
import {AdminPaymentPanel} from "./AdminPaymentPanel";
import {AdminCompanionAssignmentPanel} from "./AdminCompanionAssignmentPanel";
import {
  appointmentPaymentLabel, assignedManagerLabel, formatAppointmentTime,
  hasAdminPaymentLedger, isPreviewPayment, paymentMethodLabel,
} from "../adminAssignment";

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
  readonly initialCode?: string;
  readonly onProcessing: (busy: boolean) => void;
};

export function AppointmentPublicCodeSearchPanel({
  currentUser,
  dataBackend,
  apiBaseUrl,
  initialCode = "",
  onProcessing,
}: AppointmentPublicCodeSearchPanelProps) {
  const [publicCode, setPublicCode] = useState(initialCode);
  const initialSearchStarted = useRef(false);
  const [item, setItem] = useState<AppointmentPublicCodeSearchItem | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [assigning, setAssigning] = useState(false);
  const [searchRevision, setSearchRevision] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const [paymentBusy, setPaymentBusy] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const locked = isLoading || assigning || paymentBusy;
  const isApiMode = dataBackend === "api";

  useEffect(() => {
    const processing = assigning || paymentBusy;
    onProcessing(processing);
    if (!processing) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [assigning, paymentBusy, onProcessing]);

  useEffect(() => {
    if (!initialCode || !currentUser || !isApiMode || initialSearchStarted.current) return;
    // 목록에서 열어도 수동 검색과 동일한 감사 경로를 쓰고, 개발 모드의 이중 실행을 막는다.
    initialSearchStarted.current = true;
    input.current?.form?.requestSubmit();
  }, [initialCode, currentUser, isApiMode]);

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
    setRefreshFailed(false);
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

  async function refreshAfterChange() {
    if (!currentUser || !item) return;
    // 입금 처리도 예약 버전을 바꾸므로 이전 응답으로 다음 배정을 허용하지 않는다.
    try {
      setItem(await fetchAppointmentByPublicCode(currentUser, item.publicCode, {baseUrl: apiBaseUrl}));
    } catch {
      setRefreshFailed(true);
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
              {operationLabel(item)}{item.step && ` · ${item.step}`}
            </span>
          </div>
          <dl className="grid gap-4 px-4 py-4 sm:grid-cols-2">
            <ResultField label="병원" value={`${item.hospitalName} · ${item.departmentName}`} />
            <ResultField label="배정 매니저" value={assignedManagerLabel(item)} />
            <ResultField label="만남 시간 (한국 시간)" value={formatAppointmentTime(item.appointmentAt)} />
            <ResultField label="병원 예약 시간 (한국 시간)" value={formatAppointmentTime(item.hospitalAppointmentAt)} />
            <ResultField label="환자" value={item.patientName || "-"} />
            <ResultField label="보호자" value={item.guardianName || "-"} />
            <ResultField label="결제 수단" value={paymentMethodLabel(item.paymentMethod)} />
            <ResultField label="결제 상태" value={appointmentPaymentLabel(item.paymentStatus, item.phase)} />
          </dl>
          {isPreviewPayment(item.paymentStatus) && (
            <p className="mx-4 mb-4 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
              모의 결제 예약입니다. 실제 결제나 입금이 발생하지 않으며 입금 확인과 환불 처리 대상에서 제외됩니다.
            </p>
          )}
          <p className="break-all border-t border-gray-100 px-4 py-3 text-xs text-gray-500">내부 예약 ID · {item.id}</p>
        </section>
      )}
      {item && refreshFailed && <p role="alert" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
        최신 예약 정보를 불러오지 못했습니다. 다음 작업 전에 예약 코드를 다시 검색해 주세요.
      </p>}
      {item && currentUser && isApiMode && (
        <fieldset className="min-w-0" disabled={paymentBusy || refreshFailed}>
          <AdminCompanionAssignmentPanel key={`${currentUser.uid}:${item.id}:${apiBaseUrl}:${searchRevision}`}
            currentUser={currentUser} item={item} apiBaseUrl={apiBaseUrl} onBusyChange={setAssigning}
            onAssigned={refreshAfterChange} />
        </fieldset>
      )}
      {item && currentUser && isApiMode && hasAdminPaymentLedger(item) && (
        <fieldset className="min-w-0" disabled={assigning || refreshFailed}>
          <AdminPaymentPanel key={`${currentUser.uid}:${item.id}:${apiBaseUrl}`} currentUser={currentUser}
            appointmentRequestId={item.id} apiBaseUrl={apiBaseUrl} onBusyChange={setPaymentBusy}
            onChanged={refreshAfterChange} />
        </fieldset>
      )}
    </div>
  );
}

function ResultField({label, value}: {label: string; value: string}) {
  return (
    <div className="min-w-0">
      <dt className="text-xs font-medium text-gray-500">{label}</dt>
      <dd className="mt-1 break-words text-sm text-gray-900">{value}</dd>
    </div>
  );
}

function resolveErrorMessage(error: unknown): string {
  if (error instanceof BodeulApiError) {
    return error.message;
  }
  return "예약 코드 검색 중 알 수 없는 오류가 발생했습니다.";
}
