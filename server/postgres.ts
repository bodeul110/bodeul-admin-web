import "server-only";

import {Pool, type PoolConfig} from "pg";
import type {PreviewDependencies} from "./preview-requests.ts";
import type {RequestRow} from "../src/previewRequests.ts";

import type {AdminDetailRole, AppUserIdentity, AppUserRole} from "./admin-auth";
import type {CompanionAssignmentCommand} from "./admin-companion-assignments";
import type {HospitalGuideItem} from "./admin-hospital-guides";
import {operationPageParams, operationPageSql, operationPhaseSql, previewExpiredSql, stepTitleSql} from "./appointment-operations";
import type {OperationPhase, OperationQuery} from "../src/appointmentOperations";
import type {MemberQuery} from "../src/members";
import {memberPageSql, memberHistorySql, memberPageParams, memberHistoryParams} from "./member-directory-sql";
import type {
  AppointmentPublicCodeLookup,
  AppointmentPublicCodeSearchItem,
} from "./admin-appointment-search";
import {SUPABASE_ROOT_CA} from "./supabase-root-ca";
import {assertAdminDatabaseBoundary} from "./deployment-boundary";
import {parseAdminPayment, type AdminPayment, type PaymentCommand} from "../src/adminPayment";
import {runAdminPaymentTransition} from "./admin-payment-transaction";
import {appointmentVersion, type AssignmentManagerPage} from "../src/adminAssignment";
import {buildAssignmentManagerPage, type ManagerDirectoryRecord, type ManagerDisplayProfile} from "./assignment-manager-directory";

type HospitalGuideRow = {
  readonly id: string;
  readonly hospital_name: string;
  readonly department_name: string;
  readonly steps: unknown;
  readonly created_at: Date | string;
  readonly updated_at: Date | string;
};

type AppUserRow = {
  readonly app_user_id: string;
  readonly app_role: unknown;
  readonly admin_role: unknown;
  readonly break_glass_expires_at: Date | string | null;
};

type AppointmentPublicCodeSearchRow = {
  readonly phase: OperationPhase | "expired";
  readonly step: string | null;
  readonly lookup_status: "FOUND" | "NOT_FOUND" | "RATE_LIMITED";
  readonly appointment_request_id: string | null;
  readonly public_code: string | null;
  readonly appointment_status: string | null;
  readonly appointment_at: Date | string | null;
  readonly hospital_appointment_at: Date | string | null;
  readonly hospital_name: string | null;
  readonly department_name: string | null;
  readonly patient_name: string | null;
  readonly guardian_name: string | null;
  readonly manager_user_id: string | null;
  readonly manager_name: string | null;
  readonly version?: string | number;
  readonly payment_method?: string;
  readonly payment_status?: string;
  readonly manager_firebase_uid?: string | null;
};

const globalForPostgres = globalThis as typeof globalThis & {
  bodeulAdminPool?: Pool;
};

export async function findAppUserByFirebaseUid(firebaseUid: string): Promise<AppUserIdentity | null> {
  const result = await getAdminPool().query<AppUserRow>(
    [
      "select app_user_id, app_role, admin_role, break_glass_expires_at",
      "from bodeul.resolve_admin_authorization($1::text)",
    ].join(" "),
    [firebaseUid],
  );

  const row = result.rows[0];
  return row && isAppUserRole(row.app_role)
    ? {
        id: String(row.app_user_id),
        role: row.app_role,
        adminRole: isAdminDetailRole(row.admin_role) ? row.admin_role : null,
        breakGlassExpiresAt: row.break_glass_expires_at
          ? toTimestampString(row.break_glass_expires_at)
          : null,
      }
    : null;
}

export const listPreviewRequests: PreviewDependencies["list"] = async (admin, queue, page) => {
  const {rows} = await getAdminPool().query<{
    key: string; role: RequestRow["role"]; kind: RequestRow["kind"]; version: string; date: Date; total: string;
  }>(
    `select member_key as key, member_role as role, kind, version::text, submitted_at as date, total
       from bodeul.list_preview_member_requests($1::uuid,$2::text,$3::integer)`, [admin, queue, page],
  );
  return {items: rows.map(({key, role, kind, version, date}) =>
    ({key, role, kind, version, date: toTimestampString(date), answered: false})),
    more: Number(rows[0]?.total) > page * 25};
};

export async function inspectPendingQualification(admin: string, key: string, kind: string, version: string) {
  const {rows} = await getAdminPool().query<{pixels: Buffer | null}>(
    "select bodeul.inspect_pending_qualification($1::uuid,$2::text,$3::text,$4::bigint) as pixels",
    [admin, key, kind, version],
  );
  return rows[0]?.pixels ?? null;
}

export const reviewPendingQualification: PreviewDependencies["review"] = async (admin, request) => {
  const {rows} = await getAdminPool().query<{changed: boolean}>(
    `select bodeul.review_preview_qualification($1::uuid,id,$3::text,$4::bigint,$5::text,$6::text) as changed
       from bodeul.app_users where role='MANAGER'
       and encode(sha256(convert_to('bodeul-member:' || firebase_uid,'UTF8')),'hex')=$2::text`,
    [admin, request.key, request.kind, request.version,
      request.reason === "CHECKED" ? "APPROVED" : "REJECTED", request.reason],
  );
  return rows.length === 1 && rows[0].changed;
};

export type AdminAuditCommand = {
  readonly actorAdminUserId: string;
  readonly action:
    | "VIEW"
    | "RAW_VIEW"
    | "DOWNLOAD"
    | "UPDATE"
    | "DELETE"
    | "ROLE_CHANGE"
    | "BREAK_GLASS_GRANT"
    | "BREAK_GLASS_REVOKE";
  readonly resourceType: string;
  readonly resourceId: string;
  readonly reason: string;
  readonly outcome: "ALLOWED" | "DENIED" | "FAILED";
  readonly metadata?: Readonly<Record<string, unknown>>;
  readonly operationId?: string;
};

export async function recordAdminAccessAudit(command: AdminAuditCommand): Promise<string> {
  const result = await getAdminPool().query<{readonly audit_id: string}>(
    [
      "select bodeul.record_admin_access_audit(",
      "$1::uuid, $2::text, $3::text, $4::text, $5::text, $6::text, $7::jsonb, $8::uuid",
      ") as audit_id",
    ].join(" "),
    [
      command.actorAdminUserId,
      command.action,
      command.resourceType,
      command.resourceId,
      command.reason,
      command.outcome,
      JSON.stringify(command.metadata || {}),
      command.operationId || null,
    ],
  );
  const auditId = result.rows[0]?.audit_id;
  if (!auditId) {
    throw new Error("관리자 감사 함수가 ID를 반환하지 않았습니다.");
  }
  return String(auditId);
}

export type AdminRoleAssignmentItem = {
  readonly adminUserId: string;
  readonly adminRole: AdminDetailRole;
  readonly grantedAt: string;
  readonly revokedAt: string | null;
  readonly breakGlassGrantId: string | null;
  readonly breakGlassExpiresAt: string | null;
};

type AdminRoleAssignmentRow = {
  readonly admin_user_id: string;
  readonly admin_role: unknown;
  readonly granted_at: Date | string;
  readonly revoked_at: Date | string | null;
  readonly break_glass_grant_id: string | null;
  readonly break_glass_expires_at: Date | string | null;
};

export async function listAdminRoleAssignments(
  actorAdminUserId: string,
): Promise<readonly AdminRoleAssignmentItem[]> {
  const result = await getAdminPool().query<AdminRoleAssignmentRow>(
    "select * from bodeul.list_admin_role_assignments($1::uuid)",
    [actorAdminUserId],
  );
  return result.rows.flatMap((row) => isAdminDetailRole(row.admin_role) ? [{
    adminUserId: String(row.admin_user_id),
    adminRole: row.admin_role,
    grantedAt: toTimestampString(row.granted_at),
    revokedAt: row.revoked_at ? toTimestampString(row.revoked_at) : null,
    breakGlassGrantId: row.break_glass_grant_id ? String(row.break_glass_grant_id) : null,
    breakGlassExpiresAt: row.break_glass_expires_at
      ? toTimestampString(row.break_glass_expires_at)
      : null,
  }] : []);
}

export async function setAdminRoleAssignment(
  targetAdminUserId: string,
  adminRole: AdminDetailRole,
  actorAdminUserId: string,
  reason: string,
): Promise<void> {
  await getAdminPool().query(
    "select bodeul.set_admin_role_assignment($1::uuid, $2::text, $3::uuid, $4::text)",
    [targetAdminUserId, adminRole, actorAdminUserId, reason],
  );
}

export async function revokeAdminRoleAssignment(
  targetAdminUserId: string,
  actorAdminUserId: string,
  reason: string,
): Promise<void> {
  await getAdminPool().query(
    "select bodeul.revoke_admin_role_assignment($1::uuid, $2::uuid, $3::text)",
    [targetAdminUserId, actorAdminUserId, reason],
  );
}

export async function grantAdminBreakGlass(
  targetAdminUserId: string,
  actorAdminUserId: string,
  reason: string,
  durationMinutes: number,
): Promise<string> {
  const result = await getAdminPool().query<{readonly grant_id: string}>(
    "select bodeul.grant_admin_break_glass($1::uuid, $2::uuid, $3::text, $4::integer) as grant_id",
    [targetAdminUserId, actorAdminUserId, reason, durationMinutes],
  );
  const grantId = result.rows[0]?.grant_id;
  if (!grantId) {
    throw new Error("긴급 접근 승인 함수가 ID를 반환하지 않았습니다.");
  }
  return String(grantId);
}

export async function revokeAdminBreakGlass(
  grantId: string,
  actorAdminUserId: string,
  reason: string,
): Promise<boolean> {
  const result = await getAdminPool().query<{readonly revoked: boolean}>(
    "select bodeul.revoke_admin_break_glass($1::uuid, $2::uuid, $3::text) as revoked",
    [grantId, actorAdminUserId, reason],
  );
  return result.rows[0]?.revoked === true;
}

export type AdminAuditItem = {
  readonly id: string;
  readonly actorAdminUserId: string;
  readonly actorAdminRole: AdminDetailRole;
  readonly action: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly reason: string;
  readonly outcome: string;
  readonly createdAt: string;
};

type AdminAuditRow = {
  readonly audit_id: string;
  readonly audited_actor_admin_user_id: string;
  readonly audited_actor_admin_role: unknown;
  readonly audited_action: string;
  readonly audited_resource_type: string;
  readonly audited_resource_id: string;
  readonly audited_reason: string;
  readonly audited_outcome: string;
  readonly audited_at: Date | string;
};

export async function listAdminAccessAudits(
  actorAdminUserId: string,
  limit: number,
): Promise<readonly AdminAuditItem[]> {
  const result = await getAdminPool().query<AdminAuditRow>(
    "select * from bodeul.list_admin_access_audits($1::uuid, $2::integer)",
    [actorAdminUserId, limit],
  );
  return result.rows.flatMap((row) => isAdminDetailRole(row.audited_actor_admin_role) ? [{
    id: String(row.audit_id),
    actorAdminUserId: String(row.audited_actor_admin_user_id),
    actorAdminRole: row.audited_actor_admin_role,
    action: String(row.audited_action),
    resourceType: String(row.audited_resource_type),
    resourceId: String(row.audited_resource_id),
    reason: String(row.audited_reason),
    outcome: String(row.audited_outcome),
    createdAt: toTimestampString(row.audited_at),
  }] : []);
}

export async function assignCompanionSession(command: CompanionAssignmentCommand): Promise<string> {
  const result = await getAdminPool().query<{readonly session_id: string}>(
    [
      "select bodeul.assign_companion_session(",
      "$1::uuid, $2::uuid, $3::uuid, $4::bigint, $5::text",
      ") as session_id",
    ].join(" "),
    [
      command.appointmentRequestId,
      command.managerUserId,
      command.actorAdminUserId,
      command.expectedAppointmentVersion,
      command.reason,
    ],
  );

  const sessionId = result.rows[0]?.session_id;
  if (!sessionId) {
    throw new Error("배정 함수가 세션 ID를 반환하지 않았습니다.");
  }
  return String(sessionId);
}

export async function findAppointmentByPublicCode(
  actorAdminUserId: string,
  publicCode: string,
  readProfiles?: (uids: readonly string[]) => Promise<ReadonlyMap<string, ManagerDisplayProfile>>,
): Promise<AppointmentPublicCodeLookup> {
  const result = await getAdminPool().query<AppointmentPublicCodeSearchRow>(
    "select * from bodeul.search_appointment_by_public_code($1::uuid, $2::text)",
    [actorAdminUserId, publicCode],
  );
  const lookup = result.rows[0];
  if (!lookup || lookup.lookup_status !== "FOUND") {
    return {
      status: lookup?.lookup_status === "RATE_LIMITED" ? "RATE_LIMITED" : "NOT_FOUND",
      item: null,
    };
  }

  // 감사·횟수 제한을 통과한 예약만 읽고, 상태와 낙관적 잠금 버전을 같은 스냅샷으로 반환한다.
  // V30 이전에는 병원 예약 시각 열이 없어도 만남 시각으로 대체하지 않고 미입력으로 표시한다.
  const current = await getAdminPool().query<AppointmentPublicCodeSearchRow>(
    `select a.id as appointment_request_id, a.public_code,
      ${operationPhaseSql} as phase, ${stepTitleSql} as step,
      case when ${previewExpiredSql} then 'CANCELED' else a.status end as appointment_status,
      a.appointment_at, a.hospital_name, a.department_name, a.patient_name, a.guardian_name,
      (to_jsonb(a)->>'hospital_appointment_at')::timestamptz as hospital_appointment_at,
      a.manager_user_id, m.name as manager_name, m.firebase_uid as manager_firebase_uid,
      a.version, a.payment_method_code as payment_method,
      case when ${previewExpiredSql} then 'PREVIEW_EXPIRED' else a.payment_status_code end as payment_status
    from bodeul.appointment_requests a left join bodeul.app_users m on m.id = a.manager_user_id
    left join bodeul.companion_sessions s on s.appointment_request_id = a.id
    where a.id = $1::uuid`, [lookup.appointment_request_id],
  );
  const row = current.rows[0];
  if (!row) return {status: "NOT_FOUND", item: null};
  let managerName = row.manager_name || "";
  if (!managerName && row.manager_firebase_uid && readProfiles) {
    try { managerName = (await readProfiles([row.manager_firebase_uid])).get(row.manager_firebase_uid)?.name || ""; }
    catch { /* 표시 이름 조회 장애가 예약의 확정 상태 조회를 막지는 않는다. */ }
  }

  const item: AppointmentPublicCodeSearchItem = {
    phase: row.phase === "expired" ? "canceled" : row.phase,
    step: row.phase === "active" ? row.step : null,
    id: requiredDatabaseText(row.appointment_request_id, "appointment_request_id"),
    publicCode: requiredDatabaseText(row.public_code, "public_code"),
    status: requiredDatabaseText(row.appointment_status, "appointment_status"),
    appointmentAt: toTimestampString(row.appointment_at),
    hospitalAppointmentAt: row.hospital_appointment_at ? toTimestampString(row.hospital_appointment_at) : null,
    hospitalName: requiredDatabaseText(row.hospital_name, "hospital_name"),
    departmentName: requiredDatabaseText(row.department_name, "department_name"),
    patientName: row.patient_name || "",
    guardianName: row.guardian_name || "",
    managerUserId: row.manager_user_id || "",
    managerName,
    version: appointmentVersion(row.version === undefined ? undefined : Number(row.version)),
    paymentMethod: requiredDatabaseText(row.payment_method ?? null, "payment_method"),
    paymentStatus: requiredDatabaseText(row.payment_status ?? null, "payment_status"),
  };
  return {status: "FOUND", item};
}

export async function listAssignmentManagers(query: string, readProfiles:
  (uids: readonly string[]) => Promise<ReadonlyMap<string, ManagerDisplayProfile>>,
): Promise<AssignmentManagerPage> {
  const result = await getAdminPool().query<ManagerDirectoryRecord>(
    `select id, name, email, firebase_uid as "firebaseUid" from bodeul.app_users
    where role = 'MANAGER' order by id limit 1001`,
  );
  return buildAssignmentManagerPage(result.rows, query, readProfiles);
}

export async function listHospitalGuides(limit: number): Promise<readonly HospitalGuideItem[]> {
  const result = await getAdminPool().query<HospitalGuideRow>(
    [
      "select id, hospital_name, department_name, steps, created_at, updated_at",
      "from bodeul.hospital_guides",
      "order by updated_at desc, hospital_name asc, department_name asc",
      "limit $1",
    ].join(" "),
    [limit],
  );

  return result.rows.map((row) => ({
    id: String(row.id),
    hospitalName: String(row.hospital_name),
    departmentName: String(row.department_name),
    steps: Array.isArray(row.steps) ? row.steps : [],
    createdAt: toTimestampString(row.created_at),
    updatedAt: toTimestampString(row.updated_at),
  }));
}

export async function readAdminPayment(actorAdminUserId: string, appointmentRequestId: string): Promise<AdminPayment> {
  const result = await getAdminPool().query<{payment: unknown}>(
    "select bodeul.get_admin_bank_transfer_payment($1::uuid, $2::uuid) as payment",
    [actorAdminUserId, appointmentRequestId],
  );
  return parseAdminPayment(result.rows[0]?.payment);
}

export async function transitionAdminPayment(
  actorAdminUserId: string, appointmentRequestId: string, command: PaymentCommand,
): Promise<AdminPayment> {
  const client = await getAdminPool().connect();
  try {
    return await runAdminPaymentTransition((sql, values) => client.query(sql, values),
      actorAdminUserId, appointmentRequestId, command);
  } finally {
    client.release();
  }
}

export async function listAppointmentOperations(query: OperationQuery): Promise<unknown> {
  const {rows} = await getAdminPool().query<{result: unknown}>(operationPageSql, operationPageParams(query));
  return rows[0]?.result;
}

export async function readMemberPage(query: MemberQuery): Promise<unknown> {
  const {rows} = await getAdminPool().query<{result: unknown}>(memberPageSql, memberPageParams(query));
  return rows[0]?.result;
}

export async function readMemberHistory(key: string): Promise<unknown> {
  const {rows} = await getAdminPool().query<{result: unknown}>(memberHistorySql, memberHistoryParams(key));
  return rows[0]?.result ?? null;
}

function getAdminPool(): Pool {
  if (!globalForPostgres.bodeulAdminPool) {
    globalForPostgres.bodeulAdminPool = new Pool(createPoolConfig());
  }

  return globalForPostgres.bodeulAdminPool;
}

function createPoolConfig(): PoolConfig {
  const connectionString = process.env.ADMIN_DATABASE_URL?.trim();
  if (!connectionString) {
    throw new Error("ADMIN_DATABASE_URL이 설정되지 않았습니다.");
  }

  assertAdminDatabaseBoundary(connectionString, process.env);

  const hostname = new URL(connectionString).hostname.toLowerCase();
  const isLocalDatabase = hostname === "localhost" || hostname === "127.0.0.1";

  return {
    connectionString,
    application_name: "bodeul-admin-web",
    max: 1,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 5_000,
    allowExitOnIdle: true,
    ssl: isLocalDatabase
      ? false
      : {
          ca: SUPABASE_ROOT_CA,
          rejectUnauthorized: true,
        },
  };
}

function isAppUserRole(value: unknown): value is AppUserRole {
  return value === "PATIENT" || value === "GUARDIAN" || value === "MANAGER" || value === "ADMIN";
}

function isAdminDetailRole(value: unknown): value is AdminDetailRole {
  return value === "SUPER_ADMIN" || value === "OPERATIONS" || value === "DEVELOPER";
}

function toTimestampString(value: Date | string | null): string {
  if (value === null) {
    return "";
  }
  return value instanceof Date ? value.toISOString() : String(value);
}

function requiredDatabaseText(value: string | null, fieldName: string): string {
  const normalized = value?.trim() || "";
  if (!normalized) {
    throw new Error(`예약 코드 검색 응답에 ${fieldName} 값이 없습니다.`);
  }
  return normalized;
}
