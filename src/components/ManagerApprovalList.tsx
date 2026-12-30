import type { ReactNode } from "react";
import {initialFilter, managerQueue, managerLabels, pageOf, reviewRestriction,
  type ManagerFilter, type ManagerStatus} from "../managerQueue";
import {Icon} from "./Icon";

type ManagerListItem = {
  id: string;
  name: string;
  email: string;
  phone: string;
  date: string;
  joinedAt: number;
  status: ManagerStatus;
  submissionRevision: string;
  documentSummary: string;
  reviewNote: string;
  documentFiles: Record<string, {fullPath: string} | undefined>;
};

type Props<T extends ManagerListItem> = {
  managers: T[];
  overview: boolean;
  filter: ManagerFilter;
  onFilter: (filter: ManagerFilter) => void;
  onOpenManagerReview: (manager: T) => void;
  getUploadedDocumentLabels: (manager: T) => string[];
};

const statuses = Object.keys(managerLabels) as ManagerStatus[];
const groups = ["심사 준비", "서류 미비"] as const;
const statusIcons = {
  대기: "clock-3", 검토중: "clipboard-list", 승인됨: "circle-check-big", 반려: "circle-x",
} as const;
const statusBadgeClass = {
  대기: "bg-amber-50 text-amber-900", 검토중: "bg-blue-50 text-blue-800",
  승인됨: "bg-emerald-50 text-emerald-800", 반려: "bg-rose-50 text-rose-800",
};

function Empty({children}: {children: ReactNode}) {
  return <div className="flex flex-col items-center gap-3 border-y border-gray-200 py-14 text-center text-gray-600">
    <Icon name="clipboard-list" size={26} className="text-gray-400" />{children}
  </div>;
}

export function ManagerApprovalList<T extends ManagerListItem>({
  managers, overview, filter, onFilter, onOpenManagerReview, getUploadedDocumentLabels,
}: Props<T>) {
  const {items, statuses: counts, reviewGroups, documents} = managerQueue(managers, overview ? initialFilter : filter);
  if (overview) {
    return <section aria-labelledby="manager-summary" className="rounded-xl border border-slate-200 bg-white px-4 pt-3 pb-1 sm:px-5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-3">
          <h2 className="text-base font-semibold" id="manager-summary">매니저 심사</h2>
          <span className="text-xs text-slate-600">미접수 {counts.대기}명 · 검토 중 {counts.검토중}명</span>
        </div>
        <button type="button" className="inline-flex min-h-10 shrink-0 items-center gap-1 text-sm font-semibold text-blue-700 hover:underline"
          onClick={() => onFilter(initialFilter)}>전체 목록<Icon name="arrow-right" size={16} /></button>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:gap-3">
        {groups.map(group => (
          <button type="button" key={group} onClick={() => onFilter({...initialFilter, reviewGroup: group})}
            className="group flex flex-col items-start justify-between gap-1.5 rounded-lg bg-slate-50 px-3 py-2.5 text-left transition hover:bg-blue-50 sm:flex-row sm:items-center sm:px-4">
            <span className="flex flex-col gap-0.5">
              <span className="text-sm font-semibold text-slate-900">{group}</span>
              <span className="text-xs text-slate-600">{group === "심사 준비" ? "접수 완료·요약 및 증빙 제출" : "미접수·제출 정보 누락 포함"}</span>
            </span>
            <span className="flex w-full items-center justify-between gap-1 text-sm font-semibold tabular-nums sm:w-auto">
              <span className={group === "심사 준비" ? "text-blue-700" : "text-amber-800"}>{reviewGroups[group]}명</span>
              <Icon name="chevron-right" size={15} className="text-slate-500 group-hover:text-blue-700" />
            </span>
          </button>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-2 gap-x-1 sm:grid-cols-4">
        {statuses.map(status => (
          <button type="button" key={status} onClick={() => onFilter({...initialFilter, status})}
            className="flex min-h-10 items-center justify-center gap-1.5 rounded-md text-xs text-slate-700 hover:bg-slate-50 hover:text-blue-700 sm:text-sm">
            <Icon name={statusIcons[status]} size={15} className="text-slate-500" />{managerLabels[status]}
            <span className="font-semibold tabular-nums">{counts[status]}명</span>
          </button>
        ))}
      </div>
    </section>;
  }

  const page = pageOf(items, filter.page);
  function change(values: Partial<ManagerFilter>) {
    onFilter({...filter, page: 1, ...values});
    if (values.page) window.scrollTo(0, 0);
  }
  return <div className="space-y-5">
    <div className="grid grid-cols-5 border-b border-gray-200 sm:flex sm:gap-x-6" role="group" aria-label="심사 상태">
      {(["전체", ...statuses] as const).map(status => (
        <button type="button" key={status} onClick={() => change({status})} aria-pressed={filter.status === status}
          className="flex min-h-11 flex-col items-center justify-center gap-1 border-b-2 border-transparent pb-2 text-xs font-medium text-gray-600 hover:text-blue-700 aria-pressed:border-blue-600 aria-pressed:font-semibold aria-pressed:text-blue-700 sm:flex-row sm:gap-1.5 sm:pb-0 sm:text-sm">
          {status === "전체" ? status : managerLabels[status]}
          <span className="text-xs tabular-nums">{counts[status]}</span>
        </button>
      ))}
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <div role="group" aria-label="미접수·검토 중 서류 분류" className="flex flex-wrap items-center gap-2">
        <span className="w-full text-xs font-medium text-slate-600 sm:mr-1 sm:w-auto">미접수·검토 중</span>
        {groups.map(group => {
          const selected = filter.reviewGroup === group;
          return <button type="button" key={group} aria-pressed={selected}
            onClick={() => change({reviewGroup: selected ? undefined : group})}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 hover:border-blue-400 aria-pressed:border-blue-600 aria-pressed:bg-blue-50 aria-pressed:text-blue-800">
            {group}<span className="font-semibold tabular-nums">{reviewGroups[group]}명</span>
            {selected && <Icon name="x" size={15} />}
          </button>;
        })}
      </div>
      {filter.memberId !== undefined && (
        <button type="button" aria-label="선택한 매니저 필터 해제" onClick={() => change({memberId: undefined})}
          className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-blue-50 px-3 text-sm font-semibold text-blue-800 hover:bg-blue-100">
          선택한 매니저<Icon name="x" size={15} />
        </button>
      )}
    </div>
    <div className="grid grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)_40px] items-center gap-2 sm:grid-cols-[minmax(0,1fr)_auto_auto_40px]">
      <div className="relative col-span-full min-w-0 sm:col-span-1">
        <Icon name="search" className="absolute top-3 left-3 text-gray-500" size={16} />
        <input type="text" aria-label="매니저 이름 또는 연락처 검색" autoComplete="off" value={filter.query}
          onChange={(e) => change({query: e.target.value})} maxLength={100}
          className="admin-field w-full px-10" placeholder="이름 또는 연락처 검색" aria-describedby="manager-search-tip" />
        {filter.query && <button type="button" title="검색어 지우기" aria-label="검색어 지우기"
          className="icon-button absolute top-0 right-0" onClick={() => change({query: ""})}><Icon name="x" size={16} /></button>}
      </div>
      <select aria-label="서류 상태" className="admin-field min-w-0 px-1 text-sm sm:px-2" value={filter.documents}
        onChange={(e) => change({documents: e.target.value as ManagerFilter["documents"]})}>
        <option value="전체">서류 전체 ({documents.전체})</option>
        <option value="요약">요약 제출 ({documents.요약})</option>
        <option value="증빙">증빙 제출 ({documents.증빙})</option>
        <option value="미제출">증빙 미제출 ({documents.미제출})</option>
        <option value="메모">검토 메모 ({documents.메모})</option>
      </select>
      <select aria-label="목록 정렬" className="admin-field min-w-0 px-1 text-sm sm:px-2" value={filter.sort}
        onChange={(e) => change({sort: e.target.value as ManagerFilter["sort"]})}>
        <option value="심사">심사 우선순</option>
        <option value="최신">최근 가입순</option>
        <option value="과거">오래된 가입순</option>
        <option value="이름">이름순</option>
      </select>
      <button type="button" title="필터 초기화" aria-label="필터 초기화" className="icon-button border border-gray-200 bg-white"
        onClick={() => onFilter(initialFilter)}><Icon name="rotate-ccw" size={16} /></button>
    </div>
    <p id="manager-search-tip" className="-mt-3 text-xs text-slate-600">화면에 보이는 이름·이메일 일부 또는 전화번호 끝 4자리로 검색하세요.</p>
    <p role="status" className="text-sm text-gray-600">검색 결과 <strong className="text-gray-900">{items.length}명</strong></p>
    {page.items.length === 0 ? (
      <Empty>{!managers.length ? "등록된 매니저가 없습니다." : <>
          <p>조건에 맞는 매니저가 없습니다.</p>
          <button type="button" className="font-medium text-blue-700 underline" onClick={() => onFilter(initialFilter)}>전체 목록 보기</button>
        </>}</Empty>
    ) : (
      <table className="review-list w-full table-fixed border-separate border-spacing-0 text-left text-sm" aria-label="매니저 심사 목록">
        <thead><tr>
          <th scope="col" className="w-[25%]">매니저</th><th scope="col">제출 정보</th>
          <th scope="col" className="w-[18%]">자격 증빙</th><th scope="col" className="w-28">상태</th>
          <th scope="col" className="w-28"><span className="sr-only">관리</span></th>
        </tr></thead>
        <tbody>{page.items.map(manager => {
          const docs = getUploadedDocumentLabels(manager);
          const restriction = reviewRestriction(manager);
          return <tr key={manager.id}>
            <td>
              <p className="font-semibold">{manager.name || "이름 미등록"}</p>
              <p className="mt-1 text-xs break-all text-gray-600">{manager.email || "-"}</p>
              <p className="mt-0.5 text-xs text-gray-600">{manager.phone || "-"}</p>
            </td>
            <td>
              <p className="line-clamp-2 text-gray-700">{manager.documentSummary.trim() || "요약 미제출"}</p>
              {restriction && <p className="mt-1 text-xs font-medium leading-5 text-amber-800">{restriction}</p>}
              <p className="mt-1 text-xs text-gray-600">가입일 {manager.date || "-"}
                {manager.reviewNote.trim() && <span className="ml-2 text-amber-800">검토 메모 있음</span>}
              </p>
            </td>
            <td className="text-gray-700">
              {docs.length ? <span className="flex items-start gap-1.5">
                <Icon name="file-check-2" size={16} className="mt-0.5 text-emerald-700" />{docs.join(", ")}
              </span> : <span className="text-amber-800">증빙 미제출</span>}
            </td>
            <td><span className={`inline-flex whitespace-nowrap rounded-md px-2 py-1 text-xs font-semibold ${statusBadgeClass[manager.status]}`}>
              {managerLabels[manager.status]}
            </span></td>
            <td className="text-right">
              <button type="button" onClick={() => onOpenManagerReview(manager)}
                aria-label={`${manager.name} 상세 보기`} className="inline-flex min-h-10 items-center justify-center gap-1 whitespace-nowrap font-semibold text-blue-700 hover:underline">
                상세 보기<Icon name="chevron-right" size={15} />
              </button>
            </td>
          </tr>;
        })}</tbody>
      </table>
    )}
    {page.pages > 1 && (
      <nav className="flex items-center justify-center gap-4" aria-label="심사 목록 페이지">
        <button type="button" className="icon-button border border-gray-200 bg-white" disabled={page.page === 1}
          title="이전 페이지" aria-label="이전 페이지" onClick={() => change({page: page.page - 1})}><Icon name="chevron-left" /></button>
        <span className="tabular-nums" aria-live="polite">{page.page} / {page.pages}</span>
        <button type="button" className="icon-button border border-gray-200 bg-white" disabled={page.page === page.pages}
          title="다음 페이지" aria-label="다음 페이지" onClick={() => change({page: page.page + 1})}><Icon name="chevron-right" /></button>
      </nav>
    )}
  </div>;
}
