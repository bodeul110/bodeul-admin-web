import {isOperationPhase, type OperationPhase} from "./appointmentOperations.ts";
import type {ManagerStatus} from "./managerQueue.ts";

export const memberRoles = {PATIENT: "환자", GUARDIAN: "보호자", MANAGER: "매니저"} as const;
export const activities = {all: "전체 활동", active: "동행 중", upcoming: "동행 예정", none: "예약 이력 없음"} as const;
export const memberSorts = {newest: "최근 등록순", oldest: "오래된 등록순", visits: "예약 많은 순"} as const;
export const memberPageSize = 10;
export type MemberRole = keyof typeof memberRoles;
export type MemberGroup = "people" | "managers";
export type MemberQuery = {
  group: MemberGroup;
  role: MemberRole | "ALL";
  activity: keyof typeof activities;
  sort: keyof typeof memberSorts;
  query: string;
  page: number;
  matchKeys: string[];
};
export type Member = {
  key: string;
  role: MemberRole;
  name: string;
  email: string;
  phone: string;
  createdAt: string;
  total: number;
  active: number;
  upcoming: number;
  completed: number;
  lastAt: string | null;
};
export type MemberPage = {
  asOf: string;
  counts: {patient: number; guardian: number; manager: number};
  total: number;
  page: number;
  items: Member[];
};
export type MemberVisit = {
  publicCode: string;
  appointmentAt: string;
  phase: OperationPhase;
  paymentStatus: string;
  participant: MemberRole | "REQUESTER";
};
export type MemberHistory = {member: Member; visits: MemberVisit[]};
export type LinkedReview = {
  id: string; memberKey: string; name: string; phone: string; email: string; status: ManagerStatus;
};
export type DirectoryFilter = Omit<MemberQuery, "matchKeys" | "group">;

export function defaultDirectoryFilter(group: MemberGroup): DirectoryFilter {
  return {role: group === "people" ? "ALL" : "MANAGER", activity: "all", sort: "newest", query: "", page: 1};
}

export function isMemberKey(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/u.test(value);
}

export function memberQuery(group: MemberGroup, filter: DirectoryFilter, reviews: readonly LinkedReview[]): MemberQuery {
  const normalize = (text: string) => text.toLowerCase().replace(/[\s-]/gu, "");
  const query = filter.query.trim();
  const term = normalize(query);
  const matchKeys = group === "managers" && term ? reviews.filter(review => isMemberKey(review.memberKey)
    && [review.name, review.email, review.phone].some(value => normalize(value).includes(term)))
    .map(review => review.memberKey) : [];
  return {...filter, group, query, matchKeys};
}

function invalid(): never {
  throw new Error("회원 조회 응답을 확인할 수 없습니다.");
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function count(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : invalid();
}

function instant(value: unknown) {
  return typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : invalid();
}

function role(value: unknown): MemberRole {
  return value === "PATIENT" || value === "GUARDIAN" || value === "MANAGER" ? value : invalid();
}

// 목록과 이력 모두 허용한 표시 필드만 전달한다. 마스킹이 빠진 값은 차단한다.
function parseMember(raw: unknown): Member {
  if (!record(raw) || !isMemberKey(raw.key)) return invalid();
  const {key, name, email, phone} = raw;
  if (typeof name !== "string" || (name && !/^(?:\*|.\*|.\*{1,3}.)$/su.test(name))
    || typeof email !== "string" || (email && !/^[^@\s]{1,2}\*{3}@[^@\s]+$/u.test(email))
    || typeof phone !== "string" || (phone && !/^\*{3}-\*{4}-\d{4}$/u.test(phone))) return invalid();
  return {key, role: role(raw.role), name, email, phone, createdAt: instant(raw.createdAt),
    total: count(raw.total), active: count(raw.active), upcoming: count(raw.upcoming), completed: count(raw.completed),
    lastAt: raw.lastAt === null ? null : instant(raw.lastAt)};
}

export function parseMemberPage(raw: unknown): MemberPage {
  if (!record(raw) || !record(raw.counts) || !Array.isArray(raw.items)) return invalid();
  const page = count(raw.page);
  const total = count(raw.total);
  if (!page || page > Math.max(1, Math.ceil(total / memberPageSize)) ||
    raw.items.length !== Math.min(memberPageSize, total - (page - 1) * memberPageSize)) return invalid();
  const {patient, guardian, manager} = raw.counts;
  return {asOf: instant(raw.asOf), counts: {patient: count(patient), guardian: count(guardian), manager: count(manager)},
    total, page, items: raw.items.map(parseMember)};
}

export function parseMemberHistory(raw: unknown, key: string): MemberHistory {
  if (!record(raw) || !Array.isArray(raw.visits) || raw.visits.length > 5) return invalid();
  const member = parseMember(raw.member);
  if (member.key !== key) return invalid();
  const visits = raw.visits.map((item: unknown): MemberVisit => {
    if (!record(item) || typeof item.publicCode !== "string" || !/^BD-[A-Z0-9]{6}$/u.test(item.publicCode)
      || !isOperationPhase(item.phase) || typeof item.paymentStatus !== "string") return invalid();
    return {publicCode: item.publicCode, appointmentAt: instant(item.appointmentAt), phase: item.phase,
      paymentStatus: item.paymentStatus, participant: item.participant === "REQUESTER" ? "REQUESTER" : role(item.participant)};
  });
  return {member, visits};
}
