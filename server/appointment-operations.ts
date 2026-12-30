import {authorizeAdmin, requireAdminRole, type AdminAuthorizationDependencies} from "./admin-auth.ts";
import type {AdminAuditCommand} from "./postgres.ts";
import {isOperationDay, operationFilters, operationsPageSize, parseOperationPage,
  type OperationFilter, type OperationQuery} from "../src/appointmentOperations.ts";

// 앱의 모의 결제 기한을 조회 시점에만 반영한다. V33 이전 행에는 기한 열이 없다.
export const previewExpiredSql = `(a.status = 'REQUESTED' and left(a.payment_status_code, 8) = 'PREVIEW_'
  and coalesce((to_jsonb(a)->>'preview_payment_until')::timestamptz <= statement_timestamp(), true))`;

// 목록과 상세는 같은 예약(a)과 동행 세션(s)을 기준으로 단계를 계산한다.
export const operationPhaseSql = `case
  when ${previewExpiredSql} then 'expired'
  when a.status = 'CANCELED' then 'canceled'
  when a.status = 'COMPLETED' then 'completed'
  when a.status = 'IN_PROGRESS' and s.current_status = 'CARE_ENDED' then 'closing'
  when a.status = 'IN_PROGRESS' and s.current_status in ('MEETING','WAITING','IN_TREATMENT','PAYMENT') then 'active'
  when a.status = 'MATCHED' and s.current_status = 'READY' then 'matched'
  when a.status <> 'REQUESTED' or a.manager_user_id is not null or s.id is not null then 'check'
  when a.payment_status_code in ('PREVIEW_MATCHING','PREVIEW_DEPOSIT_DUE') then 'preview'
  when left(a.payment_status_code, 8) = 'PREVIEW_' then 'check'
  when a.payment_method_code = 'BANK_TRANSFER' and a.payment_status_code = 'AWAITING_DEPOSIT' then 'deposit'
  when a.payment_method_code <> 'BANK_TRANSFER' or a.payment_status_code = 'DEPOSIT_CONFIRMED' then 'assign'
  else 'check'
end`;
export const stepTitleSql = `case when s.current_step_order > 0
  then s.guide_steps_snapshot -> (s.current_step_order - 1) ->> 'title' end`;

// 같은 스냅샷에서 집계와 페이지를 얻고, 한 페이지에 해당하는 예약만 표시 정보와 결합한다.
export const operationPageSql = `
with classified as (
  select a.id, a.created_at, a.appointment_at,
    (a.appointment_at at time zone 'Asia/Seoul')::date as day,
    ${operationPhaseSql} as phase
  from bodeul.appointment_requests a
  left join bodeul.companion_sessions s on s.appointment_request_id = a.id
), context as (
  select (statement_timestamp() at time zone 'Asia/Seoul')::date as today
), filtered as (
  select id, created_at, appointment_at, phase
  from classified cross join context
  where ($1 = 'all' or phase = $1 or ($1 = 'canceled' and phase = 'expired')
    or ($1 = 'scheduled' and phase not in ('canceled','expired')))
    and ($2::text = '' or day = case when $2 = 'today' then today else nullif($2, '')::date end)
), totals as (
  select count(*) as total, least($3::int, greatest(1, (count(*) + $4::int - 1) / $4::int)) as page
  from filtered
), visible as (
  select *, row_number() over (order by
    case when $2 <> '' or $1 in ('active','assign','deposit','matched') then appointment_at end asc,
    created_at desc, id) as position
  from filtered
  order by position
  limit $4 offset (select (page - 1) * $4 from totals)
)
select jsonb_build_object(
  'asOf', statement_timestamp(), 'today', today, 'page', page, 'total', total,
  'counts', (select jsonb_build_object(
    'today', count(*) filter (where day = today and phase not in ('canceled','expired')),
    'assign', count(*) filter (where phase = 'assign'),
    'deposit', count(*) filter (where phase = 'deposit'),
    'active', count(*) filter (where phase = 'active')) from classified),
  'items', coalesce((select jsonb_agg(jsonb_build_object(
    'publicCode', a.public_code, 'appointmentAt', a.appointment_at,
    'hospitalAppointmentAt', (to_jsonb(a)->>'hospital_appointment_at')::timestamptz,
    'hospitalName', a.hospital_name,
    'phase', case when v.phase = 'expired' then 'canceled' else v.phase end,
    'paymentStatus', case when v.phase = 'expired' then 'PREVIEW_EXPIRED' else a.payment_status_code end,
    'step', case when v.phase = 'active' then ${stepTitleSql} end
    ) order by v.position)
    from visible v join bodeul.appointment_requests a on a.id = v.id
    left join bodeul.companion_sessions s on s.appointment_request_id = a.id), '[]'::jsonb)
) as result from totals cross join context`;

export function operationPageParams(query: OperationQuery) {
  return [query.filter, query.day, query.page, operationsPageSize];
}

function readQuery(params: URLSearchParams): OperationQuery | null {
  const filter = params.get("filter") ?? "all";
  const day = params.get("day") ?? "";
  const page = params.get("page") ?? "1";
  if (!Object.hasOwn(operationFilters, filter) || (day !== "" && day !== "today" && !isOperationDay(day))
    || !/^[1-9]\d{0,8}$/u.test(page)) return null;
  return {filter: filter as OperationFilter, day, page: Number(page)};
}

type Dependencies = AdminAuthorizationDependencies & {
  listAppointmentOperations: (query: OperationQuery) => Promise<unknown>;
  recordAdminAccessAudit: (command: AdminAuditCommand) => Promise<string>;
};

export async function handleAppointmentOperations(authorization: string | null, appCheck: string | null,
  params: URLSearchParams, dependencies: Dependencies) {
  const access = await authorizeAdmin(authorization, appCheck, dependencies);
  if (!access.ok) return access.failure;
  const audit = (outcome: AdminAuditCommand["outcome"], count?: number) =>
    dependencies.recordAdminAccessAudit({actorAdminUserId: access.actor.id, action: "VIEW",
      resourceType: "APPOINTMENT_OPERATIONS_LIST", resourceId: "all", reason: "", outcome,
      metadata: count === undefined ? {} : {count}});
  try {
    const denied = requireAdminRole(access.actor, ["SUPER_ADMIN", "OPERATIONS"]);
    if (denied) {
      await audit("DENIED");
      return denied;
    }
    const query = readQuery(params);
    if (!query) {
      await audit("FAILED");
      return {status: 400, body: {error: "invalid_operations_filter", message: "예약 상태와 날짜, 페이지를 확인해 주세요."}};
    }
    const body = parseOperationPage(await dependencies.listAppointmentOperations(query));
    await audit("ALLOWED", body.items.length);
    return {status: 200, body};
  } catch {
    await audit("FAILED").catch(() => undefined);
    return {status: 503, body: {error: "operations_unavailable", message: "예약·동행 목록을 불러오지 못했습니다."}};
  }
}
