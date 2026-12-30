import {managerReviewReadOnlyReason} from "./managerReviewEligibility.ts";

export const managerLabels = {
  대기: "미접수", 검토중: "검토 중", 승인됨: "승인 완료", 반려: "반려",
} as const;
export type ManagerStatus = keyof typeof managerLabels;
export type ReviewGroup = "심사 준비" | "서류 미비";
export type ManagerFilter = {
  status: ManagerStatus | "전체";
  reviewGroup?: ReviewGroup;
  memberId?: string;
  query: string;
  documents: "전체" | "요약" | "증빙" | "미제출" | "메모";
  sort: "심사" | "최신" | "과거" | "이름";
  page: number;
};

export const initialFilter: ManagerFilter = {
  status: "전체", query: "", documents: "전체", sort: "심사", page: 1,
};

type Row = {
  id: string;
  name: string;
  email: string;
  phone: string;
  status: ManagerStatus;
  submissionRevision: string;
  joinedAt: number;
  documentSummary: string;
  reviewNote: string;
  documentFiles: Record<string, {fullPath: string} | undefined>;
};

export function documentCount(manager: Row) {
  return Object.values(manager.documentFiles).filter((file) => file?.fullPath).length;
}

// 처리된 건은 상태로 표시하고, 대기·검토 중인 건은 상세 화면과 동일한 저장 제한을 먼저 안내한다.
export function reviewRestriction(manager: Row): string {
  if (manager.status === "승인됨" || manager.status === "반려") return "";
  const reason = managerReviewReadOnlyReason(manager);
  if (reason) return reason;
  const count = documentCount(manager);
  if (count === 0) return "자격 증빙이 없어 승인할 수 없습니다.";
  if (count > 1) return "자격 증빙이 여러 건이라 승인할 수 없습니다.";
  return "";
}

// 저장할 수 없는 미접수 건이나 제출 시각 누락 건은 서류가 남아 있어도 준비로 집계하지 않는다.
function reviewGroup(manager: Row, count = documentCount(manager)): ReviewGroup | null {
  if (manager.status !== "대기" && manager.status !== "검토중") return null;
  return count === 1 && !managerReviewReadOnlyReason(manager) ? "심사 준비" : "서류 미비";
}

function priority(manager: Row) {
  const group = reviewGroup(manager);
  return group === "심사 준비" ? 0 : group === "서류 미비" ? 1 : 2;
}

function compareDate(a: Row, b: Row, recentFirst: boolean) {
  if (!a.joinedAt || !b.joinedAt) return Number(!a.joinedAt) - Number(!b.joinedAt);
  return recentFirst ? b.joinedAt - a.joinedAt : a.joinedAt - b.joinedAt;
}

function searchKey(text: string) {
  return text.normalize("NFC").toLowerCase().replace(/\s+/gu, "");
}

export function managerQueue<T extends Row>(managers: T[], filter: ManagerFilter) {
  const query = searchKey(filter.query);
  const phone = query.replace(/-/g, "");
  const statuses = {전체: 0, 대기: 0, 검토중: 0, 승인됨: 0, 반려: 0};
  const reviewGroups = {"심사 준비": 0, "서류 미비": 0};
  const documents = {전체: 0, 요약: 0, 증빙: 0, 미제출: 0, 메모: 0};
  const items = managers.filter((manager) => {
    // 회원 목록에서 선택한 한 명만 연결한다. 이름이나 연락처로 대체 검색하지 않는다.
    if (filter.memberId !== undefined && manager.id !== filter.memberId) return false;
    // 검색 범위는 이름과 서버가 마스킹한 연락처에 한정한다.
    if (query && !searchKey(manager.name).includes(query) && !searchKey(manager.email).includes(query)
      && (!phone || !searchKey(manager.phone).replace(/-/g, "").includes(phone))) return false;

    const count = documentCount(manager);
    const flags = {
      전체: true, 요약: Boolean(manager.documentSummary.trim()), 증빙: count === 1,
      미제출: count === 0, 메모: Boolean(manager.reviewNote.trim()),
    };
    const group = reviewGroup(manager, count);
    const matchesStatus = filter.status === "전체" || manager.status === filter.status;
    const matchesGroup = !filter.reviewGroup || group === filter.reviewGroup;
    // 메뉴별 개수는 다른 필터를 유지한 채 해당 항목을 선택했을 때의 결과다.
    if (flags[filter.documents] && matchesGroup) {
      statuses.전체++;
      statuses[manager.status]++;
    }
    if (flags[filter.documents] && matchesStatus && group) reviewGroups[group]++;
    if (matchesStatus && matchesGroup) {
      for (const key of Object.keys(flags) as (keyof typeof flags)[]) {
        if (flags[key]) documents[key]++;
      }
    }
    return matchesStatus && matchesGroup && flags[filter.documents];
  });

  items.sort((a, b) => {
    if (filter.sort === "이름") return a.name.localeCompare(b.name, "ko");
    if (filter.sort === "심사") {
      const diff = priority(a) - priority(b);
      if (diff) return diff;
    }
    return compareDate(a, b, filter.sort === "최신");
  });
  return {items, statuses, reviewGroups, documents};
}

export function pageOf<T>(items: T[], requested: number, size = 10) {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const page = Math.max(1, Math.min(requested, pages));
  return {page, pages, items: items.slice((page - 1) * size, page * size)};
}
