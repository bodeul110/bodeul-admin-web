import {memberPageSize, type MemberQuery} from "../src/members.ts";
import {operationPhaseSql} from "./appointment-operations.ts";

// 검색과 화면 응답 모두 가린 값만 사용한다. 원본 식별자는 DB 안에서 참여 이력을 연결할 때만 쓴다.
const directorySql = `
directory as (
  select u.id, u.role, u.created_at,
    encode(sha256(convert_to('bodeul-member:' || u.firebase_uid, 'UTF8')), 'hex') as key,
    case char_length(p.name)
      when 0 then ''
      when 1 then '*'
      when 2 then left(p.name, 1) || '*'
      else left(p.name, 1) || repeat('*', least(char_length(p.name) - 2, 3)) || right(p.name, 1)
    end as name,
    case when p.email ~ '^[^@[:space:]]+@[^@[:space:]]+$'
      then left(split_part(p.email, '@', 1), 2) || '***@' || split_part(p.email, '@', 2)
      else '' end as email,
    case when char_length(p.phone) >= 7 then '***-****-' || right(p.phone, 4) else '' end as phone
  from bodeul.app_users u
  cross join lateral (
    select btrim(u.name) as name, btrim(u.email) as email, regexp_replace(u.phone, '[^0-9]', '', 'g') as phone
  ) p
  where u.role in ('PATIENT', 'GUARDIAN', 'MANAGER')
)`;

// 목록은 예약마다 중복을 제거한 뒤 회원과 동등 조인한다. 단건은 회원 한 명의 참여 조건으로 좁힌다.
const pageParticipationSql = `
  from bodeul.appointment_requests a
  cross join lateral (
    select distinct member_id
    from (values (a.patient_user_id), (a.guardian_user_id), (a.manager_user_id), (a.requester_user_id)) p(member_id)
    where member_id is not null
  ) participant
  join members m on m.id = participant.member_id`;
const historyParticipationSql = `
  from members m
  join bodeul.appointment_requests a
    on m.id in (a.patient_user_id, a.guardian_user_id, a.manager_user_id, a.requester_user_id)`;

// 신청자와 참여자가 겹치면 참여 역할을 우선한다. 모의 입금의 임시 점유는 배정이 아니다.
const activitySql = (scope: "page" | "history") => `
visits as (
  select m.id as member_id, a.public_code, a.appointment_at, a.payment_status_code,
    case m.id when a.patient_user_id then 'PATIENT' when a.guardian_user_id then 'GUARDIAN'
      when a.manager_user_id then 'MANAGER' else 'REQUESTER' end as participant,
    ${operationPhaseSql} as phase,
    row_number() over (partition by m.id order by a.created_at desc, a.id) as position
  ${scope === "page" ? pageParticipationSql : historyParticipationSql}
  left join bodeul.companion_sessions s on s.appointment_request_id = a.id
), activity as (
  select member_id, count(*) as total,
    count(*) filter (where phase = 'active') as active,
    count(*) filter (where phase = 'matched') as upcoming,
    count(*) filter (where phase = 'completed') as completed,
    max(appointment_at) filter (where position = 1) as last_at
  from visits group by member_id
), summary as (
  select m.*, coalesce(v.total, 0) as total, coalesce(v.active, 0) as active,
    coalesce(v.upcoming, 0) as upcoming, coalesce(v.completed, 0) as completed, v.last_at
  from members m left join activity v on v.member_id = m.id
)`;

const memberJsonSql = `jsonb_build_object(
  'key', m.key, 'role', m.role, 'name', m.name, 'email', m.email, 'phone', m.phone,
  'createdAt', m.created_at, 'total', m.total, 'active', m.active, 'upcoming', m.upcoming,
  'completed', m.completed, 'lastAt', m.last_at
)`;

export const memberPageSql = `
with ${directorySql}, members as (
  select d.* from directory d
  where (($1 = 'people' and d.role in ('PATIENT', 'GUARDIAN')) or ($1 = 'managers' and d.role = 'MANAGER'))
    and ($2 = 'ALL' or d.role = $2)
    and ($3::text = ''
      or strpos(lower(regexp_replace(d.name, '[-[:space:]]', '', 'g')), $3) > 0
      or strpos(lower(replace(d.email, '-', '')), $3) > 0
      or strpos(replace(d.phone, '-', ''), $3) > 0
      or strpos(left(d.key, 8), $3) > 0
      or (d.role = 'MANAGER' and d.key = any($4::text[])))
), ${activitySql("page")}, filtered as (
  select * from summary
  where $5 = 'all' or ($5 = 'active' and active > 0)
    or ($5 = 'upcoming' and upcoming > 0) or ($5 = 'none' and total = 0)
), totals as (
  select count(*) as total, least($7::int, greatest(1, (count(*) + $8::int - 1) / $8::int)) as page from filtered
), visible as (
  select *, row_number() over (order by
    case when $6 = 'visits' then total end desc,
    case when $6 = 'oldest' then created_at end asc,
    created_at desc, id) as position
  from filtered order by position limit $8 offset (select (page - 1) * $8 from totals)
)
select jsonb_build_object(
  'asOf', statement_timestamp(), 'page', page, 'total', total,
  'counts', (select jsonb_build_object(
    'patient', count(*) filter (where role = 'PATIENT'),
    'guardian', count(*) filter (where role = 'GUARDIAN'),
    'manager', count(*) filter (where role = 'MANAGER')) from directory),
  'items', coalesce((select jsonb_agg(${memberJsonSql} order by m.position) from visible m), '[]'::jsonb)
) as result from totals`;

export const memberHistorySql = `
with ${directorySql}, members as (
  select * from directory where key = $1
), ${activitySql("history")}
select jsonb_build_object(
  'member', ${memberJsonSql},
  'visits', coalesce((select jsonb_agg(jsonb_build_object(
    'publicCode', public_code, 'appointmentAt', appointment_at, 'participant', participant,
    'phase', case when phase = 'expired' then 'canceled' else phase end,
    'paymentStatus', case when phase = 'expired' then 'PREVIEW_EXPIRED' else payment_status_code end
  ) order by position) from visits where member_id = m.id and position <= 5), '[]'::jsonb)
) as result from summary m`;

export function memberPageParams(q: MemberQuery) {
  const query = q.query.toLowerCase().replace(/[\s-]/gu, "");
  return [q.group, q.role, query, query && q.group === "managers" ? q.matchKeys : [],
    q.activity, q.sort, q.page, memberPageSize];
}

export function memberHistoryParams(key: string) {
  return [key];
}
