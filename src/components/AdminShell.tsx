import type {ReactNode} from "react";
import {AdminEnvironmentBanner} from "./AdminEnvironmentBanner";
import {Icon} from "./Icon";
import {clientEnv} from "../clientEnv";

const tabs = {
  dashboard: ["대시보드", "홈", "layout-dashboard"],
  appointmentSearch: ["예약·동행 관리", "예약", "calendar-days"],
  members: ["회원 관리", "회원", "users-round"],
  hospitalGuides: ["병원 가이드", "병원", "hospital"],
  security: ["권한과 감사", "권한", "shield-check"],
} as const;
const memberMenus = {members: "환자·보호자", managers: "매니저 관리", approval: "가입 심사", requests: "요청 검수"} as const;
export type MenuKey = keyof typeof tabs | keyof typeof memberMenus;
export type ManagerListLoadState = "idle" | "loading" | "ready" | "error";

type AdminShellProps = {
  adminName: string;
  adminRole: "SUPER_ADMIN" | "OPERATIONS" | "DEVELOPER";
  canReviewManagers: boolean;
  canViewHospitalGuides: boolean;
  canManageRoles: boolean;
  currentMenu: MenuKey;
  managerLoadError: string;
  managerLoadState: ManagerListLoadState;
  pendingReviews: number;
  refreshedAt: string;
  onRetryManagers: () => void;
  onMenuChange: (menu: MenuKey) => void;
  onLogout: () => void;
  operations?: ReactNode;
  onCodeSearch: () => void;
  viewingDetail: boolean;
  children: ReactNode;
};

export function AdminShell({
  adminName, adminRole, canReviewManagers, canViewHospitalGuides, canManageRoles, currentMenu,
  managerLoadError, managerLoadState, refreshedAt, onRetryManagers, onMenuChange, onLogout, children,
  operations, onCodeSearch, viewingDetail, pendingReviews,
}: AdminShellProps) {
  const roleLabel = {
    SUPER_ADMIN: "최고 관리자", OPERATIONS: "운영 관리자", DEVELOPER: "개발 관리자",
  }[adminRole];
  const allowed = {
    dashboard: true, members: canViewHospitalGuides || canReviewManagers, appointmentSearch: canViewHospitalGuides,
    hospitalGuides: canViewHospitalGuides, security: canManageRoles,
  };
  const showReviews = canReviewManagers && (currentMenu === "dashboard" || currentMenu === "approval");
  const showRequests = clientEnv.previewRequestDesk && canReviewManagers && canViewHospitalGuides;
  const loading = managerLoadState === "loading" || managerLoadState === "idle";
  const active = currentMenu === "managers" || currentMenu === "approval" || currentMenu === "requests"
    ? "members" : currentMenu;

  function navigate(key: MenuKey) {
    if (key === currentMenu && !viewingDetail) return;
    onMenuChange(key);
  }

  return (
    <div className="admin-shell min-h-dvh text-sm text-gray-900 antialiased">
      <AdminEnvironmentBanner />
      <div className="admin-frame">
        <aside className="admin-rail">
          <div className="flex items-center gap-2">
            <img src="/bodeul-mark.png" alt="" width={40} height={40} />
            <span className="text-xl font-bold">보들 <span className="text-sm font-medium text-gray-600">관리자</span></span>
          </div>
          <nav aria-label="관리 메뉴" className="admin-nav">
            {(Object.keys(tabs) as (keyof typeof tabs)[]).filter((key) => allowed[key]).map((key) => {
              const [label, shortLabel, icon] = tabs[key];
              return <button type="button" key={key} aria-label={label}
                aria-current={key === active ? "page" : undefined}
                onClick={() => navigate(key === "members" && !canViewHospitalGuides ? "approval" : key)}>
                <Icon name={icon} size={19} />
                <span className="hidden sm:inline">{label}</span>
                <span className="sm:hidden">{shortLabel}</span>
              </button>;
            })}
          </nav>
          <div className="admin-identity">
            <div className="min-w-0">
              <p className="truncate font-semibold" title={adminName}>{adminName}</p>
              <p className="text-xs text-gray-600">{roleLabel}</p>
            </div>
            <button type="button" className="icon-button" title="로그아웃" aria-label="로그아웃" onClick={onLogout}>
              <Icon name="log-out" />
            </button>
          </div>
        </aside>
        <main className="admin-content">
          <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h1 className="text-xl font-bold sm:text-2xl">{tabs[active][0]}</h1>
            <div className="flex items-center gap-3">
              {showReviews && currentMenu === "approval" && <>
                {managerLoadState === "ready" && refreshedAt &&
                  <span className="hidden text-xs tabular-nums text-gray-600 sm:inline">{refreshedAt} 기준</span>}
                <button type="button" className="icon-button border border-gray-200 bg-white" disabled={loading}
                  onClick={onRetryManagers} title="심사 목록 새로고침" aria-label="심사 목록 새로고침">
                  <Icon name="refresh-cw" size={16} className={loading ? "motion-safe:animate-spin" : ""} />
                </button>
              </>}
              {(currentMenu === "dashboard" || currentMenu === "appointmentSearch") && !viewingDetail && canViewHospitalGuides && <button type="button"
                className="primary-action max-sm:px-3" aria-label="예약 코드 검색" onClick={onCodeSearch}>
                <Icon name="search" size={16} /><span className="hidden sm:inline">예약 코드 검색</span><span className="sm:hidden">코드 검색</span>
              </button>}
            </div>
          </header>
          {active === "members" && <nav aria-label="회원 관리 메뉴"
            className={`mb-5 w-full gap-1 rounded-lg bg-slate-200/65 p-1 sm:w-fit ${showRequests
              ? "grid grid-cols-2 sm:flex" : "flex flex-wrap"}`}>
            {(Object.keys(memberMenus) as (keyof typeof memberMenus)[])
              .filter(key => key === "requests" ? showRequests
                : key === "approval" ? canReviewManagers : canViewHospitalGuides)
              .map(key => <button key={key} type="button" aria-label={memberMenus[key]}
                aria-current={key === currentMenu ? "page" : undefined} onClick={() => navigate(key)}
                className="flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-md px-1 text-xs font-semibold whitespace-nowrap text-slate-600 hover:text-blue-800 aria-[current=page]:bg-white aria-[current=page]:text-blue-700 aria-[current=page]:shadow-sm sm:px-5 sm:text-sm">
                {memberMenus[key]}
                {key === "approval" && managerLoadState === "ready" && pendingReviews > 0 &&
                  <span title="검토 중" className="rounded-full bg-blue-600 px-1.5 text-xs leading-5 text-white">{pendingReviews}</span>}
              </button>)}
          </nav>}
          {operations}
          {showReviews && managerLoadState === "error" && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-red-200 bg-red-50 p-4 text-red-800">
              <p>{managerLoadError}</p>
              <button type="button" onClick={onRetryManagers} className="font-semibold underline">다시 불러오기</button>
            </div>
          )}
          {showReviews && loading && <p role="status" className="py-4 text-gray-600">심사 목록을 불러오는 중입니다.</p>}
          {currentMenu === "dashboard" && !canReviewManagers && !canViewHospitalGuides && (
            <div className="divide-y divide-gray-200 border-y border-gray-200">
              {(["appointmentSearch", "hospitalGuides", "security"] as const).filter(key => allowed[key]).map(key =>
                <button type="button" key={key} onClick={() => navigate(key)}
                  className="flex w-full items-center gap-3 py-5 font-medium hover:text-blue-700">
                  <Icon name={tabs[key][2]} />{tabs[key][0]}<Icon name="chevron-right" className="ml-auto" />
                </button>)}
              {!canViewHospitalGuides && !canManageRoles && <p className="py-5 text-gray-600">현재 역할에 허용된 관리 메뉴가 없습니다.</p>}
            </div>
          )}
          {children}
        </main>
      </div>
    </div>
  );
}
