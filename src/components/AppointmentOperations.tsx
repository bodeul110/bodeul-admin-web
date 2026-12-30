import {useEffect, useState} from "react";
import type {User} from "firebase/auth";
import {appointmentPaymentLabel} from "../adminAssignment";
import {
  allOperations, operationFilters, operationLabel, operationsPageSize, todayOperations,
  type OperationFilter, type OperationItem, type OperationPage, type OperationQuery,
} from "../appointmentOperations";
import {BodeulApiError, fetchAppointmentOperations} from "../bodeulApi";
import {Icon} from "./Icon";

type Props = {
  user: User;
  overview: boolean;
  recent: boolean;
  onRecent: (recent: boolean) => void;
  query: OperationQuery;
  onList: (query: OperationQuery) => void;
  onOpen: (code: string) => void;
  onRefreshReviews?: () => void;
};

const cards = [
  {id: "today", title: "오늘 예약", hint: "취소·만료 제외", icon: "calendar-days", color: "bg-blue-100 text-blue-700"},
  {id: "assign", title: "배정 대기", hint: "입금 대기·모의 제외", icon: "users-round", color: "bg-amber-100 text-amber-800"},
  {id: "deposit", title: "입금 대기", hint: "실제 무통장입금", icon: "clock-3", color: "bg-violet-100 text-violet-700"},
  {id: "active", title: "동행 중", hint: "일지 대기 제외", icon: "hospital", color: "bg-teal-100 text-teal-700"},
] as const;

const badgeColors = {
  assign: "bg-amber-50 text-amber-900", deposit: "bg-violet-50 text-violet-800",
  preview: "bg-slate-100 text-slate-700", matched: "bg-blue-50 text-blue-800",
  active: "bg-teal-50 text-teal-800", closing: "bg-indigo-50 text-indigo-800",
  completed: "bg-slate-100 text-slate-700", canceled: "bg-rose-50 text-rose-800",
  check: "bg-orange-50 text-orange-900",
};

const dateFormat = new Intl.DateTimeFormat("ko-KR", {timeZone: "Asia/Seoul", month: "long", day: "numeric", weekday: "short"});
const fullDate = new Intl.DateTimeFormat("ko-KR", {timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit"});
const clockFormat = new Intl.DateTimeFormat("ko-KR", {timeZone: "Asia/Seoul", hourCycle: "h23", hour: "2-digit", minute: "2-digit"});
const clock = (value: string) => clockFormat.format(new Date(value));
const date = (value: string) => dateFormat.format(new Date(value));

function OperationRows({items, onOpen, singleDay}: {
  items: OperationItem[]; onOpen: Props["onOpen"]; singleDay: boolean;
}) {
  return <div className="operation-rows">
    <div aria-hidden="true" className="operation-head">
      <span>만남 / 병원 예약</span><span>병원 / 예약 코드</span><span>진행 상태</span><span>결제 상태</span>
    </div>
    <ul>
      {items.map(item => (
        <li key={item.publicCode} className="border-t border-slate-100">
          <button type="button" onClick={() => onOpen(item.publicCode)} className="operation-row group">
            <span className="flex flex-col gap-1 tabular-nums">
              <span className="font-semibold text-slate-900">
                {!singleDay && <span className="mr-2 text-xs font-medium text-slate-600">{fullDate.format(new Date(item.appointmentAt))}</span>}
                <span className="sr-only">만남 </span>{clock(item.appointmentAt)}
              </span>
              <span className="text-xs text-slate-600">병원 예약 {item.hospitalAppointmentAt ? clock(item.hospitalAppointmentAt) : "시간 미등록"}</span>
            </span>
            <span className="operation-hospital flex flex-col gap-1">
              <span className="font-semibold text-slate-900 group-hover:text-blue-700">{item.hospitalName}</span>
              <span className="font-mono text-xs text-slate-600">{item.publicCode}</span>
            </span>
            <span className="operation-phase flex flex-col items-start gap-1">
              <span className={`rounded-md px-2 py-1 text-xs font-semibold ${badgeColors[item.phase]}`}>
                {operationLabel(item)}
              </span>
              {item.step && <span className="text-xs text-slate-600">{item.step}</span>}
            </span>
            <span className="operation-payment text-[13px] text-slate-700">{appointmentPaymentLabel(item.paymentStatus, item.phase)}</span>
            <span className="operation-arrow flex justify-end text-slate-400 group-hover:text-blue-700">
              <span className="sr-only">예약 상세 보기</span><Icon name="chevron-right" size={17} />
            </span>
          </button>
        </li>
      ))}
    </ul>
  </div>;
}

function ListFilters({query, onList}: Pick<Props, "query" | "onList">) {
  const select = (filter: OperationFilter) => onList({...query, page: 1, filter});
  return <div className="mb-4 flex flex-wrap items-end gap-3">
    <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-xs font-medium text-slate-600 sm:max-w-56">
      진행 상태
      <select className="admin-field w-full" value={query.filter} onChange={e => select(e.target.value as OperationFilter)}>
        {Object.entries(operationFilters).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </label>
    <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-xs font-medium text-slate-600 sm:max-w-48">
      만남 날짜
      <input type="date" className="admin-field w-full min-w-0" value={query.day} min="0001-01-01" max="9999-12-31"
        onChange={e => onList({...query, day: e.target.value, page: 1})} />
    </label>
    <button type="button" className="secondary-action max-sm:w-full"
      disabled={!query.day && query.filter === "all" && query.page === 1} onClick={() => onList(allOperations)}>
      <Icon name="rotate-ccw" size={15} />전체 보기
    </button>
  </div>;
}

function Summary({data, onList}: {data: OperationPage; onList: Props["onList"]}) {
  return <section aria-label="예약·동행 현황" className="mb-5 grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
    {cards.map(({id, title, icon, color, hint}) => (
      <button type="button" key={id}
        onClick={() => onList(id === "today" ? {...todayOperations, day: data.today} : {...allOperations, filter: id})}
        className={`group rounded-xl border p-3 text-left transition hover:border-blue-400 hover:shadow-sm sm:p-4 ${id === "today" ? "border-blue-200 bg-blue-50/70" : "border-slate-200 bg-white"}`}>
        <span className="flex items-center gap-2 text-sm font-semibold text-slate-800">
          <span className={`grid size-7 place-items-center rounded-lg ${color}`}><Icon name={icon} size={17} /></span>{title}
        </span>
        <span className="my-2 flex items-center justify-between">
          <span><strong className="mr-1 text-[28px] leading-9 tabular-nums">{data.counts[id].toLocaleString("ko-KR")}</strong>건</span>
          <Icon name="chevron-right" className="text-slate-400 group-hover:text-blue-700" size={17} />
        </span>
        <span className="block text-xs text-slate-600">{hint}</span>
      </button>
    ))}
  </section>;
}

export function AppointmentOperations({user, overview, query, recent, onRecent, onList, onOpen, onRefreshReviews}: Props) {
  const [revision, setRevision] = useState(0);
  const request = overview ? (recent ? allOperations : todayOperations) : query;
  const [result, setResult] = useState<{
    request: OperationQuery; revision: number; data?: OperationPage; error?: string;
  } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    const timer = window.setTimeout(() => {
      void fetchAppointmentOperations(user, request, signal).then(data => {
        if (!signal.aborted) setResult({request, revision, data});
      }).catch(error => {
        if (!signal.aborted) setResult({request, revision, error: error instanceof BodeulApiError
          ? error.message : "예약·동행 목록을 불러오지 못했습니다."});
      });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [user, request, revision]);

  const current = result?.request === request && result.revision === revision ? result : null;
  const filtered = !overview && Boolean(query.day || query.filter !== "all");
  const data = current?.data;
  function refresh() {
    setRevision(value => value + 1);
    onRefreshReviews?.();
  }
  const pages = data ? Math.ceil(data.total / operationsPageSize) : 0;
  return <div className={overview ? "mb-5" : ""}>
    {!overview && <ListFilters query={query} onList={onList} />}
    <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <h2 className="text-base font-semibold text-slate-900">
        {overview ? "예약·동행 현황" : "예약 목록"}
        {data && <span className="ml-2 text-sm font-medium text-slate-600">{overview ? date(data.asOf) : `${data.total.toLocaleString("ko-KR")}건`}</span>}
      </h2>
      <div className="flex items-center gap-1 text-xs text-slate-600">
        {data && <span>{clock(data.asOf)} 기준 · 한국 시간</span>}
        <button type="button" className="icon-button" title="새로고침" aria-label={overview ? "대시보드 새로고침" : "예약 목록 새로고침"}
          disabled={!current} onClick={refresh}><Icon name="refresh-cw" size={16} /></button>
      </div>
    </div>
    {!current && <div role="status" className="flex min-h-40 items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white text-slate-600">
      <Icon name="loader-circle" className="motion-safe:animate-spin" />예약과 동행 현황을 불러오는 중입니다.
    </div>}
    {current?.error && <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">
      {current.error}<button type="button" className="font-semibold underline" onClick={refresh}>다시 불러오기</button>
    </div>}
    {data && <>
      {overview && <Summary data={data} onList={onList} />}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white" aria-label="예약과 동행">
        {overview && <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
          <div role="group" aria-label="표시할 예약" className="flex gap-1">
            {["오늘 일정", "최근 접수"].map((title, index) => <button key={title} type="button"
              aria-pressed={recent === Boolean(index)} onClick={() => onRecent(Boolean(index))}
              className="min-h-9 rounded-lg px-2.5 font-semibold text-slate-600 hover:bg-slate-50 aria-pressed:bg-blue-50 aria-pressed:text-blue-700">
              {title}
            </button>)}
          </div>
          <button type="button" className="inline-flex min-h-9 items-center gap-1 font-semibold text-blue-700 hover:underline"
            onClick={() => onList(recent ? allOperations : {...todayOperations, day: data.today})}>
            목록 보기 <Icon name="arrow-right" size={16} />
          </button>
        </div>}
        {data.items.length > 0 ?
          <OperationRows items={overview ? data.items.slice(0, 5) : data.items} onOpen={onOpen} singleDay={Boolean(request.day)} />
          : <div className="flex min-h-40 flex-col items-center justify-center gap-2 border-t border-slate-100 px-4 py-6 text-center">
            <Icon name="calendar-days" className="text-slate-400" size={28} />
            <p role="status" className="text-slate-600">{overview && !recent ? "오늘 예정된 예약이 없습니다."
              : filtered ? "선택한 조건에 맞는 예약이 없습니다." : "접수된 예약이 없습니다."}</p>
            {(overview && !recent || filtered) &&
              <button type="button" className="min-h-9 font-semibold text-blue-700" onClick={() => onList(allOperations)}>모든 예약 보기</button>}
          </div>}
        {overview && data.total > 5 && <button type="button" className="min-h-11 w-full border-t border-slate-100 text-sm font-semibold text-blue-700 hover:bg-blue-50"
          onClick={() => onList(recent ? allOperations : {...todayOperations, day: data.today})}>{data.total.toLocaleString("ko-KR")}건 모두 보기</button>}
      </section>
      {!overview && pages > 1 && <nav className="mt-4 flex items-center justify-center gap-4" aria-label="예약 목록 페이지">
        <button type="button" className="secondary-action" disabled={data.page <= 1}
          onClick={() => onList({...query, page: data.page - 1})}><Icon name="chevron-left" size={16} />이전</button>
        <span role="status">{data.page} / {pages}</span>
        <button type="button" className="secondary-action" disabled={data.page >= pages}
          onClick={() => onList({...query, page: data.page + 1})}>다음<Icon name="chevron-right" size={16} /></button>
      </nav>}
    </>}
  </div>;
}
