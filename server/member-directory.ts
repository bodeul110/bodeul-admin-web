import {createHash} from "node:crypto";
import {authorizeAdmin, requireAdminRole, type AdminAuthorizationDependencies} from "./admin-auth.ts";
import type {AdminAuditCommand} from "./postgres.ts";
import {
  activities, isMemberKey, memberSorts, parseMemberHistory, parseMemberPage, type MemberQuery,
} from "../src/members.ts";

export type MemberDependencies = AdminAuthorizationDependencies & {
  readMemberPage: (query: MemberQuery) => Promise<unknown>;
  readMemberHistory: (key: string) => Promise<unknown>;
  recordAdminAccessAudit: (command: AdminAuditCommand) => Promise<string>;
};

// 서비스 계정과 심사 문서를 UID로만 대조한다. 이름이나 연락처가 같아도 합치지 않는다.
export function memberKeyForUid(uid: string) {
  return createHash("sha256").update("bodeul-member:" + uid).digest("hex");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readList(body: Record<string, unknown>): MemberQuery | null {
  const {group, role, activity, sort, page, query, matchKeys} = body;
  if ((group !== "people" && group !== "managers")
    || (role !== "PATIENT" && role !== "GUARDIAN" && role !== "ALL" && role !== "MANAGER")
    || (group === "managers") !== (role === "MANAGER")
    || typeof activity !== "string" || !Object.hasOwn(activities, activity)
    || typeof sort !== "string" || !Object.hasOwn(memberSorts, sort)
    || typeof page !== "number" || !Number.isSafeInteger(page) || page < 1 || page > 10000000
    || typeof query !== "string" || query.length > 80 || query.includes("\u0000")
    || !Array.isArray(matchKeys) || matchKeys.length > 1000 || !matchKeys.every(isMemberKey)
    || (matchKeys.length > 0 && (group !== "managers" || !query.trim()))) return null;
  return {group, role, page, query: query.trim(), matchKeys,
    activity: activity as keyof typeof activities, sort: sort as keyof typeof memberSorts};
}

export async function handleMemberDirectory(authorization: string | null, appCheck: string | null,
  body: unknown, deps: MemberDependencies) {
  const access = await authorizeAdmin(authorization, appCheck, deps);
  if (!access.ok) return access.failure;
  const history = isRecord(body) && body.view === "history";
  const audit = (outcome: AdminAuditCommand["outcome"], count?: number) =>
    deps.recordAdminAccessAudit({actorAdminUserId: access.actor.id, action: "VIEW",
      resourceType: history ? "MEMBER_VISITS" : "MEMBER_LIST", resourceId: history ? "member" : "all",
      reason: "", outcome, metadata: count === undefined ? {} : {count}});
  try {
    const denied = requireAdminRole(access.actor, ["SUPER_ADMIN", "OPERATIONS"]);
    if (denied) {
      await audit("DENIED");
      return denied;
    }
    if (history && isMemberKey(body.key)) {
      const result = await deps.readMemberHistory(body.key);
      if (!result) {
        await audit("FAILED");
        return {status: 404, body: {error: "member_not_found", message: "회원 정보를 찾을 수 없습니다. 목록을 새로고침해 주세요."}};
      }
      const item = parseMemberHistory(result, body.key);
      await audit("ALLOWED", item.visits.length);
      return {status: 200, body: item};
    }
    const query = isRecord(body) && body.view === "list" ? readList(body) : null;
    if (!query) {
      await audit("FAILED");
      return {status: 400, body: {error: "invalid_member_query", message: "회원과 검색 조건을 확인해 주세요."}};
    }
    const page = parseMemberPage(await deps.readMemberPage(query));
    if (page.items.some(member => query.role === "ALL" ? member.role === "MANAGER" : member.role !== query.role)) {
      throw new Error("요청한 회원 구분과 조회 결과가 일치하지 않습니다.");
    }
    await audit("ALLOWED", page.items.length);
    return {status: 200, body: page};
  } catch {
    await audit("FAILED").catch(() => undefined);
    return {status: 503, body: {error: "members_unavailable", message: "회원 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요."}};
  }
}
