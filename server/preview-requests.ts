import {authorizeAdmin, requireAdminRole, type AdminAuthorizationDependencies} from "./admin-auth.ts";
import {assertDeploymentBoundary} from "./deployment-boundary.ts";
import type {AdminAuditCommand} from "./postgres.ts";
import {decisions, isSupport, proofs, queues, validRow, validVersion, type PreviewCommand, type Queue,
  type RequestDetail, type RequestRow} from "../src/previewRequests.ts";

type Environment = Readonly<Record<string, string | undefined>>;
type Inspect = Extract<PreviewCommand, {view: "inspect"; queue: "QUALIFICATION"}>;
type Items = {items: RequestRow[]; more: boolean; omitted?: boolean};
type Review = Extract<PreviewCommand, {view: "review"}>;
type Support = Extract<PreviewCommand, {view: "inspect"; queue: "CLIENT" | "MANAGER"}>;

export type PreviewDependencies = AdminAuthorizationDependencies & {
  list: (admin: string, queue: "QUALIFICATION" | "WITHDRAWAL", page: number) => Promise<Items>;
  inspect: (admin: string, request: Inspect) => Promise<string | null>;
  review: (admin: string, request: Review) => Promise<boolean>;
  listSupport: (queue: "CLIENT" | "MANAGER", after?: string) => Promise<Items | null>;
  readSupport: (request: Support) => Promise<RequestDetail | null>;
  recordAdminAccessAudit: (command: AdminAuditCommand) => Promise<string>;
};

function failure(status: number, message: string) {
  return {status, body: {error: "preview_request_error", message}};
}

function parse(input: unknown): PreviewCommand | null {
  if (typeof input !== "object" || !input || Array.isArray(input)) return null;
  const {view, queue, page, after, key, version, kind, reason} = input as Record<string, unknown>;
  const count = Object.keys(input).length;
  if (typeof queue !== "string" || !Object.hasOwn(queues, queue)) return null;
  if (view === "list") {
    if (typeof page !== "number" || !Number.isInteger(page) || page < 1 || page > 100000) return null;
    if ((queue === "CLIENT" || queue === "MANAGER") && page > 1) {
      return count === 4 && typeof after === "string" && /^[a-zA-Z0-9]{20}$/u.test(after)
        ? {view, queue, page, after} : null;
    }
    return count === 3 ? {view, queue: queue as Queue, page} : null;
  }
  if (typeof key !== "string" || !validVersion(version)) return null;
  if (view === "inspect" && (queue === "CLIENT" || queue === "MANAGER")) {
    if (count !== 5 || !/^[a-zA-Z0-9]{20}$/u.test(key) || typeof reason !== "string"
      || Array.from(reason.trim()).length < 10 || reason.length > 200 || /\p{Cc}/u.test(reason)) return null;
    return {view, queue, key, version, reason: reason.trim()};
  }
  if (queue !== "QUALIFICATION" || !/^[a-f0-9]{64}$/u.test(key) || typeof kind !== "string"
    || !Object.hasOwn(proofs, kind)) return null;
  if (view === "inspect" && count === 5) return {view, queue, key, kind: kind as Inspect["kind"], version};
  if (view === "review" && count === 6 && typeof reason === "string" && Object.hasOwn(decisions, reason)) {
    return {view, queue, key, kind: kind as Review["kind"], version, reason: reason as Review["reason"]};
  }
  return null;
}

export async function handlePreviewRequests(authorization: string | null, appCheck: string | null,
  input: unknown, deps: PreviewDependencies, env: Environment) {
  const closed = failure(404, "개발 검수 환경에서만 사용할 수 있습니다.");
  if (env.VERCEL !== "1" || env.VERCEL_ENV !== "preview" || env.VERCEL_GIT_COMMIT_REF !== "dev") return closed;
  try { assertDeploymentBoundary(env); } catch { return closed; }

  const access = await authorizeAdmin(authorization, appCheck, deps);
  if (!access.ok) return access.failure;
  const admin = access.actor.id;
  const audit = (outcome: AdminAuditCommand["outcome"], item?: Support, resource = "queue") =>
    deps.recordAdminAccessAudit({actorAdminUserId: admin, outcome, metadata: {},
      action: item ? "RAW_VIEW" : "VIEW", resourceType: item ? "PREVIEW_SUPPORT" : "PREVIEW_REQUESTS",
      resourceId: item ? item.queue + ":" + item.key : resource, reason: item?.reason ?? ""});
  const stale = failure(409, "이미 처리됐거나 내용이 변경됐습니다. 목록을 새로고침해 주세요.");
  try {
    const denied = requireAdminRole(access.actor, ["SUPER_ADMIN", "OPERATIONS"]);
    if (denied) { await audit("DENIED"); return denied; }
    const request = parse(input);
    if (!request) return failure(400, "요청 내용과 열람 사유를 확인해 주세요.");
    const support = env.PREVIEW_SUPPORT_READ_ENABLED === "true" && env.MANAGER_LIST_AUTH_MODE === "vercel-oidc";
    if (isSupport(request.queue) && !support) return closed;
    if (request.view === "list") {
      const {queue, page} = request;
      const result = isSupport(queue) ? await deps.listSupport(queue, request.after) : await deps.list(admin, queue, page);
      if (!result) { await audit("FAILED", undefined, queue); return stale; }
      const {items, more} = result;
      if (items.length > 25 || !items.every(item => validRow(item, queue))) throw new Error("잘못된 검수 목록");
      if (isSupport(queue)) await audit("ALLOWED", undefined, queue);
      const skipped = isSupport(queue) && result.omitted === true;
      return {status: 200, body: {view: "list", items, more, support, ...(skipped && {omitted: true})}};
    }
    if (request.view === "review") {
      const ok = await deps.review(admin, request);
      if (!ok) { await audit("FAILED"); return stale; }
      return {status: 200, body: {view: "review"}};
    }
    if (request.queue === "QUALIFICATION") {
      const image = await deps.inspect(admin, request);
      if (!image) return stale;
      return {status: 200, body: {view: "inspect", title: proofs[request.kind],
        body: "", response: "", image, invalidPhoto: false}};
    }
    const detail = await deps.readSupport(request);
    await audit(detail ? "ALLOWED" : "FAILED", request);
    return detail ? {status: 200, body: detail} : stale;
  } catch {
    await audit("FAILED").catch(() => undefined);
    return failure(503, "검수 요청을 확인하지 못했습니다. 잠시 후 목록을 다시 확인해 주세요.");
  }
}
