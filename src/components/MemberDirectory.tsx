import {useEffect, useMemo, useState} from "react";
import type {User} from "firebase/auth";
import {formatAppointmentTime} from "../adminAssignment";
import {operationLabel} from "../appointmentOperations";
import {BodeulApiError, fetchMemberHistory, fetchMembers} from "../bodeulApi";
import {managerLabels} from "../managerQueue";
import {
  activities, defaultDirectoryFilter, memberPageSize, memberQuery, memberRoles, memberSorts,
  type DirectoryFilter, type LinkedReview, type Member, type MemberGroup, type MemberHistory, type MemberPage,
} from "../members";
import {AdminDialog} from "./AdminDialog";
import type {ManagerListLoadState} from "./AdminShell";
import {Icon} from "./Icon";

type Props = {
  user: User;
  group: MemberGroup;
  filter: DirectoryFilter;
  onFilter: (value: DirectoryFilter) => void;
  selectedKey: string;
  onSelect: (key: string) => void;
  onAppointment: (code: string) => void;
  reviews: readonly LinkedReview[];
  reviewState?: ManagerListLoadState;
  onRefreshReviews: () => void;
  onReview: (id: string) => void;
};

const date = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit",
});
const clock = new Intl.DateTimeFormat("ko-KR", {
  timeZone: "Asia/Seoul", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const noReviews: readonly LinkedReview[] = [];

function errorMessage(error: unknown) {
  return error instanceof BodeulApiError ? error.message : "회원 정보를 불러오지 못했습니다.";
}

function Retry({message, onRetry}: {message: string; onRetry: () => void}) {
  return <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-red-50 px-4 py-3 text-red-800">
    {message}<button type="button" onClick={onRetry} className="min-h-9 font-semibold underline">다시 불러오기</button>
  </div>;
}

function Identity({member, review}: {member: Member; review?: LinkedReview}) {
  return <span className="flex flex-col gap-1">
    <span className="flex flex-wrap items-center gap-2">
      <strong>{member.name || review?.name || "이름 미등록"}</strong>
      <span className={member.role === "GUARDIAN" ? "text-xs font-semibold text-violet-700" : "text-xs font-semibold text-blue-700"}>
        {memberRoles[member.role]}
      </span>
    </span>
    <span className="font-mono text-xs text-slate-500"><span className="sr-only">회원 코드 </span>{member.key.slice(0, 8)}</span>
  </span>;
}

function Contact({member, review}: {member: Member; review?: LinkedReview}) {
  const phone = member.phone || review?.phone;
  const email = member.email || review?.email;
  return <span className="flex min-w-0 flex-col gap-1 break-all text-[13px] text-slate-700">
    <span>{phone && phone !== "-" ? phone : "연락처 미등록"}</span>
    <span className="text-xs text-slate-500">{email && email !== "-" ? email : "이메일 미등록"}</span>
  </span>;
}

function ReviewStatus({review, state}: {review?: LinkedReview; state?: ManagerListLoadState}) {
  if (state !== "ready") return <span>{state === "error" ? "심사 조회 실패" : "심사 조회 중"}</span>;
  if (!review) return <span>심사 기록 없음</span>;
  const color = {승인됨: "text-teal-700", 대기: "text-amber-800", 검토중: "text-blue-700", 반려: "text-rose-700"};
  return <span className={color[review.status]}>{managerLabels[review.status]}</span>;
}

function MemberDetail({user, selectedKey, onSelect, onAppointment, review, reviewState, onReview}:
  Pick<Props, "user" | "selectedKey" | "onSelect" | "onAppointment" | "reviewState" | "onReview"> & {review?: LinkedReview}) {
  const [history, setHistory] = useState<MemberHistory>();
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    void fetchMemberHistory(user, selectedKey, signal).then(value => {
      if (!signal.aborted) setHistory(value);
    }).catch(error => {
      if (!signal.aborted) setError(errorMessage(error));
    });
    return () => controller.abort();
  }, [user, selectedKey, retry]);

  const member = history?.member;
  const linked = member?.role === "MANAGER" && reviewState === "ready" ? review : undefined;
  return <AdminDialog title="회원 상세" onClose={() => onSelect("")}>
    <div className="space-y-5 p-5">
      {error ? <Retry message={error} onRetry={() => { setError(""); setRetry(retry + 1); }} />
        : !history || !member ? <p role="status">회원 정보를 불러오는 중입니다.</p> : <>
          <div className="flex flex-wrap justify-between gap-3">
            <Identity member={member} review={linked} /><Contact member={member} review={linked} />
          </div>
          <p className="text-xs text-slate-600">서비스 등록일 {date.format(new Date(member.createdAt))}</p>
          {member.role === "MANAGER" && reviewState && <div className="flex flex-wrap items-center justify-between gap-2 border-y border-slate-100 py-2">
            <span className="font-semibold">가입 심사 · <ReviewStatus review={linked} state={reviewState} /></span>
            {linked && <button type="button" className="secondary-action" onClick={() => onReview(linked.id)}>
              가입 심사 보기<Icon name="arrow-right" size={15} />
            </button>}
          </div>}
          <dl className="grid grid-cols-4 divide-x divide-slate-200 rounded-lg bg-slate-50 py-3 text-center">
            {([["전체 예약", member.total], ["동행 중", member.active], ["동행 예정", member.upcoming], ["완료", member.completed]] as const)
              .map(([label, count]) => <div key={label}>
                <dt className="text-xs text-slate-600">{label}</dt>
                <dd className="mt-1 text-base font-bold tabular-nums">{count}</dd>
              </div>)}
          </dl>
          <div>
            <h3 className="mb-2 flex flex-wrap items-center justify-between gap-1 font-semibold">
              최근 예약<span className="text-xs font-normal text-slate-500">접수순 최대 5건 · 만남 시각</span>
            </h3>
            {!history.visits.length && <p className="py-4 text-center text-slate-600">예약 참여 이력이 없습니다.</p>}
            <ul className="divide-y divide-slate-100">{history.visits.map(visit =>
              <li key={visit.publicCode}>
                <button type="button" onClick={() => onAppointment(visit.publicCode)}
                  className="flex w-full items-center gap-2 rounded-md py-3 text-left hover:bg-blue-50 hover:text-blue-700">
                  <span className="flex flex-1 flex-col gap-1">
                    <strong className="text-[13px]">{formatAppointmentTime(visit.appointmentAt)}</strong>
                    <span className="text-xs text-slate-600">{visit.publicCode} · {visit.participant === "REQUESTER" ? "신청자" : memberRoles[visit.participant]}</span>
                  </span>
                  <span className="text-xs font-semibold">{operationLabel(visit)}</span>
                  <Icon name="chevron-right" size={16} className="text-slate-400" />
                </button>
              </li>)}</ul>
          </div>
          {member.role !== "MANAGER" && <p className="text-xs leading-relaxed text-slate-600">
            예약 참여 이력만 표시합니다. 보호자 연결과 정보 공유 동의 여부는 앱에서 확인해 주세요.
          </p>}
        </>}
    </div>
  </AdminDialog>;
}

export function MemberDirectory(props: Props) {
  const {user, group, filter, onFilter, onSelect, selectedKey, reviewState, onRefreshReviews} = props;
  const managers = group === "managers";
  const reviews = managers && reviewState === "ready" ? props.reviews : noReviews;
  const byKey = useMemo(() => new Map(reviews.map(item => [item.memberKey, item])), [reviews]);
  const [revision, setRevision] = useState(0);
  const searchReviews = filter.query.trim() ? reviews : noReviews;
  const request = useMemo(() => ({query: memberQuery(group, filter, searchReviews), revision}), [filter, group, searchReviews, revision]);
  const [response, setResponse] = useState<{request: typeof request; page?: MemberPage; error?: string}>();
  const page = response?.request === request ? response.page : undefined;
  const error = response?.request === request ? response.error : undefined;
  const loading = !page && !error;
  const pages = Math.max(1, Math.ceil((page?.total ?? 0) / memberPageSize));
  const counts = response?.page?.counts;

  useEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    const timer = window.setTimeout(() => {
      void fetchMembers(user, request.query, signal).then(page => {
        if (!signal.aborted) setResponse({request, page});
      }).catch(error => {
        if (!signal.aborted) setResponse({request, error: errorMessage(error)});
      });
    }, request.query.query ? 250 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [request, user]);

  function change(values: Partial<DirectoryFilter>) {
    onFilter({...filter, page: 1, ...values});
    if (values.page) window.scrollTo(0, 0);
  }
  function refresh() {
    setRevision(n => n + 1);
    if (managers && reviewState) onRefreshReviews();
  }
  const reset = () => onFilter(defaultDirectoryFilter(group));
  return <section aria-label={managers ? "매니저 목록" : "환자·보호자 목록"} className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      {managers ? <h2 className="font-semibold">서비스 등록 매니저 <span className="text-blue-700">{counts ? counts.manager + "명" : "…"}</span></h2>
        : <div role="group" aria-label="회원 구분" className="flex flex-wrap gap-1.5">
          {(["ALL", "PATIENT", "GUARDIAN"] as const).map(role =>
            <button type="button" key={role} aria-pressed={filter.role === role} onClick={() => change({role})}
              className="flex min-h-9 items-center gap-1 rounded-full border border-slate-200 bg-white px-2 text-xs font-medium text-slate-600 hover:border-blue-300 aria-pressed:border-blue-200 aria-pressed:bg-blue-50 aria-pressed:text-blue-800 sm:gap-1.5 sm:px-3 sm:text-sm">
              {role === "ALL" ? "전체" : memberRoles[role]}
              <span className="text-xs tabular-nums">{!counts ? "…" : role === "ALL" ? counts.patient + counts.guardian : role === "PATIENT" ? counts.patient : counts.guardian}</span>
            </button>)}
        </div>}
      <div className="ml-auto flex items-center gap-2">
        {page && <span className="hidden text-xs tabular-nums text-slate-500 sm:inline">{clock.format(new Date(page.asOf))} 기준</span>}
        <button type="button" className="icon-button border border-slate-200 bg-white" aria-label="회원 목록 새로고침"
          disabled={loading} onClick={refresh} title="회원 목록 새로고침">
          <Icon name="refresh-cw" size={16} className={loading ? "motion-safe:animate-spin" : ""} />
        </button>
      </div>
    </div>
    {managers && reviewState === "error" && <Retry message="가입 심사 정보를 불러오지 못했습니다." onRetry={onRefreshReviews} />}
    <div className="flex flex-wrap gap-2">
      <label className="relative min-w-0 basis-full sm:flex-1">
        <Icon name="search" size={17} className="absolute top-3 left-3 text-slate-400" />
        <input type="search" aria-label="회원 검색" className="admin-field w-full pl-9" maxLength={80}
          autoComplete="off" value={filter.query} onChange={e => change({query: e.target.value})}
          placeholder="회원 코드, 이름, 끝 4자리, 이메일" />
      </label>
      <select value={filter.activity} aria-label="예약 활동" className="admin-field min-w-0 flex-1 sm:flex-none"
        onChange={e => change({activity: e.target.value as DirectoryFilter["activity"]})}>
        {Object.entries(activities).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      <select value={filter.sort} aria-label="회원 정렬" className="admin-field min-w-0 flex-1 sm:flex-none"
        onChange={e => change({sort: e.target.value as DirectoryFilter["sort"]})}>
        {Object.entries(memberSorts).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
      <button type="button" className="icon-button border border-slate-200 bg-white" aria-label="회원 필터 초기화" title="회원 필터 초기화" onClick={reset}>
        <Icon name="rotate-ccw" size={16} />
      </button>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-1 text-xs text-slate-600">
      <span role="status" className="text-sm font-semibold text-slate-900">{page ? page.total + "명" : loading ? "회원 조회 중…" : "조회 실패"}</span>
      <span>{managers ? "서비스 등록 전 신청은 가입 심사에서 확인하세요." : "서비스 등록 기준 · 표시된 정보로 검색하세요."}</span>
    </div>
    {error && <Retry message={error} onRetry={refresh} />}
    {page && <div className="member-list overflow-hidden rounded-lg border border-slate-200 bg-white">
      <div aria-hidden="true" className="member-head">
        <span>회원 / 코드</span><span>연락처 / 이메일</span><span>예약 참여</span><span>등록일{managers && reviewState && " / 심사"}</span>
      </div>
      {!page.items.length && <div className="flex flex-col items-center gap-3 py-12 text-slate-600">
        <Icon name="users-round" size={28} className="text-slate-400" />조건에 맞는 회원이 없습니다.
        <button type="button" className="secondary-action" onClick={reset}>전체 회원 보기</button>
      </div>}
      <ul>{page.items.map(member => {
        const review = byKey.get(member.key);
        return <li key={member.key} className="border-t border-slate-100">
          <button type="button" className="member-row" onClick={() => onSelect(member.key)}>
            <Identity member={member} review={review} />
            <Contact member={member} review={review} />
            <span className="member-activity flex flex-col gap-1">
              <span className="font-medium">예약 {member.total}건</span>
              <span className="text-xs text-slate-600">{member.active || member.upcoming ?
                <span className="font-medium text-teal-700">동행 중 {member.active} · 예정 {member.upcoming}</span>
                : member.lastAt ? "최근 예약 " + date.format(new Date(member.lastAt)) : "참여 이력 없음"}</span>
            </span>
            <span className="member-date flex flex-col gap-1 text-[13px] text-slate-700">
              <span><span className="member-date-label">등록 </span>{date.format(new Date(member.createdAt))}</span>
              {managers && reviewState && <span className="text-xs font-semibold"><ReviewStatus review={review} state={reviewState} /></span>}
            </span>
            <Icon name="chevron-right" className="member-arrow text-slate-400" size={17} />
          </button>
        </li>;
      })}</ul>
      {pages > 1 && <div className="flex items-center justify-center gap-4 border-t border-slate-100 py-2">
        <button type="button" aria-label="이전 회원 페이지" className="icon-button" disabled={page.page <= 1}
          onClick={() => change({page: page.page - 1})}><Icon name="chevron-left" /></button>
        <span className="tabular-nums">{page.page} / {pages}</span>
        <button type="button" aria-label="다음 회원 페이지" className="icon-button" disabled={page.page >= pages}
          onClick={() => change({page: page.page + 1})}><Icon name="chevron-right" /></button>
      </div>}
    </div>}
    {selectedKey && <MemberDetail key={selectedKey} {...props} review={byKey.get(selectedKey)} />}
  </section>;
}
