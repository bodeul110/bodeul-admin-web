import assert from "node:assert/strict";
import test from "node:test";
import sharp from "sharp";
import {canReply, receiptFor, replyOidcOptions} from "./preview-reply-policy.ts";
import {updateSupport} from "./preview-support-update.ts";
import {type Firestore, Timestamp} from "firebase-admin/firestore";
import type {AdminAuditCommand} from "./postgres.ts";
import {qualificationImage, supportImage} from "./preview-request-images.ts";
import {collectSupportPage} from "./preview-support-page.ts";
import {handlePreviewRequests, type PreviewDependencies} from "./preview-requests.ts";
import {parseRequestResult, type RequestRow} from "../src/previewRequests.ts";

const replies = {PREVIEW_SUPPORT_REPLY_ENABLED: "true", PREVIEW_SUPPORT_REPLY_SIGNING_KEY: "ab".repeat(32)};
const dev = {
  VERCEL: "1", VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "dev",
  FIREBASE_PROJECT_ID: "bodeul-dev", NEXT_PUBLIC_FIREBASE_PROJECT_ID: "bodeul-dev",
  NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: "533563500316", NEXT_PUBLIC_FIREBASE_APP_ID: "1:533563500316:web:test",
  NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: "bodeul-dev.firebasestorage.app",
  ADMIN_DATABASE_URL: "postgresql://bodeul_admin_service:test@db.parpdzttloacinyvhwmx.supabase.co:5432/postgres",
  MANAGER_LIST_AUTH_MODE: "vercel-oidc", PREVIEW_SUPPORT_READ_ENABLED: "true",
};
const row: RequestRow = {key: "a".repeat(64), role: "MANAGER", kind: "CARE", version: "10000000000000001",
  date: "2026-11-02T02:00:00Z", answered: false};
const list = {view: "list", queue: "QUALIFICATION", page: 1} as const;
const inspect = {view: "inspect", queue: "QUALIFICATION", key: row.key, version: row.version, kind: "CARE"} as const;
const review = {...inspect, view: "review", reason: "CHECKED"} as const;
const support = {view: "inspect", queue: "CLIENT", key: "c".repeat(20), version: "1893045798999211000",
  reason: "접수된 사진의 오표기 확인"} as const;

function fixture() {
  const audits: AdminAuditCommand[] = [];
  const calls: string[] = [];
  const deps: PreviewDependencies = {
    mode: "enforce", allowedAppIds: new Set(["admin-web"]), mfaMode: "enforce",
    async verifyIdToken() { return {uid: "admin-uid", mfaVerified: true}; },
    async verifyAppCheckToken() { return {status: "valid", identity: {appId: "admin-web"}}; },
    recordVerdict() {},
    async findAppUserByFirebaseUid() {
      return {id: "reviewer", role: "ADMIN", adminRole: "OPERATIONS", breakGlassExpiresAt: null};
    },
    async recordAdminAccessAudit(entry) { audits.push(entry); return "ok"; },
    async list(admin) { calls.push(admin); return {items: [row], more: true}; },
    async inspect(admin, args) { calls.push(admin, args.version); return "data:image/png;base64,AAAA"; },
    async review(admin, args) { calls.push(admin, args.version, args.reason); return true; },
    async listSupport(queue, after) { calls.push(queue, after ?? "start"); return {items: [], more: false}; },
    async replySupport(input) { calls.push(input.queue, input.key, input.answer); return true; },
    async readSupport(input) {
      calls.push(input.key);
      return {pending: true, view: "inspect", title: "문의", body: "비공개 본문", response: "", invalidPhoto: false, image: ""};
    },
  };
  return {audits, calls, deps, send: (command: unknown, env: Record<string, string | undefined> = {}) =>
    handlePreviewRequests("Bearer test-token", "test-check", command, deps, {...dev, ...env})};
}

test("개발 브랜치와 배포 리소스가 다르면 자료를 읽지 않는다", async () => {
  const {send, calls} = fixture();
  for (const env of [{VERCEL: "0"}, {VERCEL_ENV: "production"}, {VERCEL_GIT_COMMIT_REF: "feature"},
    {FIREBASE_PROJECT_ID: "other"}, {ADMIN_DATABASE_URL: ""}]) assert.equal((await send(list, env)).status, 404);
  assert.deepEqual(calls, []);
});

test("MFA·App Check·상세 역할을 검사하고 개발자 거부를 감사한다", async () => {
  const {send, calls, audits, deps} = fixture();
  assert.notEqual((await handlePreviewRequests("Bearer test", null, inspect, deps, dev)).status, 200);
  const missingMfa = {...deps, verifyIdToken: async () => ({uid: "uid"})};
  assert.equal((await handlePreviewRequests("Bearer test", "check", review, missingMfa, dev)).status, 401);
  const forbidden: PreviewDependencies = {...deps,
    async findAppUserByFirebaseUid() { return {id: "dev", role: "ADMIN", adminRole: "DEVELOPER", breakGlassExpiresAt: null}; }};
  assert.equal((await handlePreviewRequests("Bearer test", "check", review, forbidden, dev)).status, 403);
  assert.equal(audits.at(-1)?.outcome, "DENIED");
  assert.deepEqual(calls, []);
  assert.equal((await send(list)).status, 200);
});

test("원문 없이 목록을 받고 버전·검토자·처리 사유를 그대로 전달한다", async () => {
  const {send, calls, deps} = fixture();
  const page = parseRequestResult((await send(list)).body, list);
  assert.deepEqual(page, {view: "list", items: [row], more: true, support: true});
  assert.equal(parseRequestResult((await send(inspect)).body, inspect).view, "inspect");
  assert.equal((await send(review)).status, 200);
  assert.deepEqual(calls, ["reviewer", "reviewer", row.version, "reviewer", row.version, "CHECKED"]);
  deps.review = async () => false;
  deps.inspect = async () => null;
  assert.equal((await send(review)).status, 409);
  assert.equal((await send(inspect)).status, 409);
});

test("임의 경로와 사유, 탈퇴 처리, 유효하지 않은 버전은 DB에 전달하지 않는다", async () => {
  const {send, calls} = fixture();
  for (const value of [{...review, reason: "toString"}, {...review, kind: "other"}, {...review, version: 1},
    {...inspect, queue: "WITHDRAWAL"}, {...inspect, admin: "any"}, {...inspect, version: "9223372036854775808"},
    {...list, page: 0}, {...support, key: "../inquiry"}, {...support, reason: "짧음"},
    {...list, queue: "MANAGER", page: 2}, {...list, after: "c".repeat(20)}]) {
    assert.equal((await send(value)).status, 400);
  }
  assert.deepEqual(calls, []);
});

test("문의는 별도 읽기 설정과 사유가 필요하고 감사 실패 시 원문이 전달되지 않는다", async () => {
  const {send, calls, deps, audits} = fixture();
  for (const env of [{PREVIEW_SUPPORT_READ_ENABLED: "false"}, {MANAGER_LIST_AUTH_MODE: "legacy"}]) {
    assert.equal((await send(support, env)).status, 404);
  }
  assert.deepEqual(calls, []);
  assert.equal((await send({...list, queue: "MANAGER", page: 2, after: support.key})).status, 200);
  assert.deepEqual(calls, ["MANAGER", support.key]);
  assert.equal((await send(support)).status, 200);
  assert.equal(audits.at(-1)?.action, "RAW_VIEW");
  assert.equal(audits.at(-1)?.reason, support.reason);
  assert.doesNotMatch(JSON.stringify(audits), /비공개 본문/u);
  deps.recordAdminAccessAudit = async () => { throw new Error("테스트 실패"); };
  const response = await send(support);
  assert.equal(response.status, 503);
  assert.doesNotMatch(JSON.stringify(response), /비공개 본문|테스트 실패/u);
});

function inquiry(n: number, fields: Record<string, unknown> = {}) {
  const updateTime = new Timestamp(1800000000, 123456000);
  const values: Record<string, unknown> = {userRole: "PATIENT", status: "RECEIVED", createdAt: updateTime, ...fields};
  return {id: String(n).padStart(20, "0"), updateTime, get(field: unknown) {
    assert.ok(field === "userRole" || field === "status" || field === "createdAt");
    return values[field];
  }};
}

test("이전 형식과 정상 문의가 섞여도 마지막 표시 문서부터 중복·누락 없이 이어진다", async () => {
  const current = Array.from({length: 27}, (_, i) => inquiry(i, i === 26 ? {status: "ANSWERED"} : {}));
  const docs = [inquiry(31, {status: "UNKNOWN"}), ...current.slice(0, 24),
    {...inquiry(32), id: "old-id"}, current[24], inquiry(33, {createdAt: 23}),
    inquiry(34, {userRole: "MANAGER"}), ...current.slice(25)];
  const {send, deps} = fixture();
  deps.listSupport = async (queue, after) => {
    let index = after ? docs.findIndex(doc => doc.id === after) + 1 : 0;
    return collectSupportPage(queue, async limit => {
      const result = docs.slice(index, index + limit);
      index += result.length;
      return result;
    });
  };
  const request = {...list, queue: "CLIENT"} as const;
  const first = parseRequestResult((await send(request)).body, request);
  assert.ok(first.view === "list" && first.more && first.omitted && first.items.length === 25);
  assert.equal(first.items[0].version, "1800000000123456000");
  assert.doesNotMatch(JSON.stringify(first), /old-id|UNKNOWN/u);
  const next = {...request, page: 2, after: first.items.at(-1)!.key};
  const second = parseRequestResult((await send(next)).body, next);
  assert.ok(second.view === "list" && !second.more && second.omitted && second.items.length === 2);
  assert.equal(second.items.at(-1)?.answered, true);
  assert.deepEqual([...first.items, ...second.items].map(item => item.key), current.map(doc => doc.id));
  assert.throws(() => parseRequestResult({...first, omitted: "true"}, request));
  assert.throws(() => parseRequestResult({view: "list", items: [], more: false, support: true, omitted: true}, list));
});

test("표시할 수 없는 문서만 연속되어도 요청당 읽기를 제한하고 빈 접수함과 구분한다", async () => {
  let reads = 0;
  const page = await collectSupportPage("MANAGER", async limit => {
    reads += limit;
    return Array.from({length: limit}, (_, i) => inquiry(i, {createdAt: null}));
  });
  assert.equal(reads, 104);
  assert.deepEqual(page, {items: [], more: false, omitted: true});
  assert.deepEqual(await collectSupportPage("MANAGER", async () => []), {items: [], more: false, omitted: false});
  const result = await collectSupportPage("MANAGER", async () => [inquiry(72, {userRole: undefined})]);
  assert.equal(result.items[0].role, "MANAGER");
  await assert.rejects(collectSupportPage("CLIENT", async () => { throw new Error("합성 조회 오류"); }));
});

test("Android의 RGB565 색과 크기를 복원하고 JPEG는 축소본만 메타데이터 없이 다시 인코딩한다", async () => {
  const raw = Buffer.alloc(32768);
  raw.writeUInt16LE(0xf800);
  raw.writeUInt16LE(0x001f, 2);
  const png = await qualificationImage(raw);
  const rgb = await sharp(Buffer.from(png.split(",")[1], "base64")).raw().toBuffer();
  assert.deepEqual(Array.from(rgb.subarray(0, 6)), [255, 0, 0, 0, 0, 255]);
  await assert.rejects(() => qualificationImage(Buffer.alloc(40)));
  const generate = (width: number) => sharp({create: {width, height: 120, channels: 3, background: "#0072ff"}})
    .withMetadata({orientation: 6}).jpeg().toBuffer();
  for (const value of [await generate(769), raw, Buffer.alloc(100000), Buffer.from([255,216,255,217])]) {
    assert.deepEqual(await supportImage(value), {invalidPhoto: true, image: ""});
  }
  assert.equal((await supportImage(null)).invalidPhoto, false);
  const {image} = await supportImage(await generate(300));
  const meta = await sharp(Buffer.from(image.split(",")[1], "base64")).metadata();
  assert.deepEqual([meta.width, meta.height, meta.exif, meta.orientation], [120, 300, undefined, undefined]);
  assert.throws(() => parseRequestResult({view: "inspect", title: "", body: "", response: "", image: "https://example.com/photo",
    invalidPhoto: false}, support));
});

test("열람 권한과 무관하게 답변 설정은 기본적으로 꺼진다", async () => {
  const {send, deps} = fixture();
  for (const env of [{}, {...replies, PREVIEW_SUPPORT_REPLY_ENABLED: "false"},
    {...replies, PREVIEW_SUPPORT_REPLY_SIGNING_KEY: "invalid"}, {...replies, GOOGLE_APPLICATION_CREDENTIALS: "unexpected"}]) {
    const detail = await send(support, env);
    assert.equal(detail.status, 200);
    assert.ok(!("receipt" in detail.body) && !("pending" in detail.body));
  }
  const current = deps.readSupport;
  deps.readSupport = async input => ({...(await current(input))!, pending: false, response: "저장한 답변"});
  assert.ok(!("receipt" in (await send(support, replies)).body));
  const config = replyOidcOptions(async () => "test");
  assert.match(config.audience, /providers\/support-reply$/);
  assert.match(config.service_account_impersonation_url!, /admin-support-reply-dev@bodeul-dev/);
  assert.deepEqual(config.scopes, ["https://www.googleapis.com/auth/datastore"]);
});

test("두 문의함의 본문 열람과 수정 시도가 별도 감사되고 답변 원문 및 확인값은 기록하지 않는다", async () => {
  for (const queue of ["CLIENT", "MANAGER"] as const) {
    const {send, calls, audits} = fixture();
    const input = {...support, queue};
    const result = parseRequestResult((await send(input, replies)).body, input);
    assert.ok(result.view === "inspect" && result.receipt);
    const command = {view: "reply", queue, key: input.key, version: input.version, answer: "  안녕하세요\n고객센터 답변입니다.  ",
      receipt: result.receipt} as const;
    assert.equal((await send(command)).status, 404);
    const response = await send(command, replies);
    assert.deepEqual(parseRequestResult(response.body, command), {view: "reply"});
    assert.deepEqual(calls, [input.key, queue, input.key, command.answer.trim()]);
    assert.deepEqual(audits.map(entry => entry.action), ["RAW_VIEW", "UPDATE"]);
    assert.ok(!JSON.stringify(audits).includes(command.receipt));
    assert.ok(!JSON.stringify(audits).includes("안녕하세요"));
  }
});

test("다른 담당자·문서·버전·문의함·만료된 열람과 변조된 답변은 쓰지 않는다", async () => {
  const {send, calls, deps} = fixture();
  const key = replies.PREVIEW_SUPPORT_REPLY_SIGNING_KEY;
  const now = Date.now();
  const command = {queue: support.queue, key: support.key, version: support.version, view: "reply" as const,
    answer: "문의 답변", receipt: await receiptFor(key, "reviewer", support, now)};
  assert.ok(await canReply(key, "reviewer", command, now + 599999));
  assert.ok(!await canReply(key, "reviewer", command, now + 600000));
  assert.ok(!await canReply(key, "reviewer", command, now - 1));
  for (const change of [{key: "x".repeat(20)}, {version: "222"}, {queue: "MANAGER"},
    {receipt: await receiptFor(key, "other", support, now)}, {receipt: await receiptFor(key, "reviewer", support, now - 610000)}]) {
    assert.equal((await send({...command, ...change}, replies)).status, 409);
  }
  for (const change of [{answer: " "}, {answer: "a".repeat(1001)}, {answer: "a\tb"}, {answer: "a\r\nb"},
    {receipt: "invalid"}, {admin: "admin"}, {queue: "QUALIFICATION"}, {answer: 99}]) {
    assert.equal((await send({...command, ...change}, replies)).status, 400);
  }
  deps.recordAdminAccessAudit = async () => { throw new Error("감사 실패"); };
  assert.equal((await send(command, replies)).status, 503);
  assert.deepEqual(calls, []);
});

test("다른 발급 키 또는 변조된 열람 확인값으로는 답변을 저장하지 않는다", async () => {
  const {send, calls} = fixture();
  const key = replies.PREVIEW_SUPPORT_REPLY_SIGNING_KEY;
  const receipt = await receiptFor(key, "reviewer", support);
  const command = {queue: support.queue, key: support.key, version: support.version,
    view: "reply", answer: "문의 답변", receipt};
  const changed = receipt.slice(0, 14) + (receipt[14] === "A" ? "B" : "A") + receipt.slice(15);
  assert.equal((await send({...command, receipt: changed}, replies)).status, 409);
  assert.equal((await send(command, {...replies, PREVIEW_SUPPORT_REPLY_SIGNING_KEY: "cd".repeat(32)})).status, 409);
  assert.deepEqual(calls, []);
});

test("저장 중 버전 충돌이나 쓰기 오류는 성공으로 반환하지 않는다", async () => {
  const {send, deps, audits} = fixture();
  const command = {queue: support.queue, key: support.key, version: support.version, view: "reply",
    answer: "문의 답변", receipt: await receiptFor(replies.PREVIEW_SUPPORT_REPLY_SIGNING_KEY, "reviewer", support)};
  deps.replySupport = async () => false;
  assert.equal((await send(command, replies)).status, 409);
  deps.replySupport = async () => { throw new Error("전송 오류"); };
  assert.equal((await send(command, replies)).status, 503);
  assert.deepEqual(audits.map(it => it.outcome), ["ALLOWED", "FAILED", "ALLOWED", "FAILED"]);
});

test("문서 갱신은 나노초 버전이 같을 때 한 번만 허용하고 환자·보호자의 미읽음 상태만 초기화한다", async () => {
  for (const queue of ["CLIENT", "MANAGER"] as const) {
    let answered = false;
    const db = {collection(path: string) {
      assert.equal(path, queue === "CLIENT" ? "clientSupportRequests" : "supportInquiries");
      return {doc(id: string) {
        assert.equal(id, support.key);
        return {async update(changes: Record<string, unknown>, condition: {lastUpdateTime: Timestamp}) {
          assert.ok(condition.lastUpdateTime.isEqual(new Timestamp(1893045798, 999211000)));
          if (answered) throw {code: 9};
          answered = true;
          assert.equal(changes.status, "ANSWERED");
          assert.equal(changes.responseText, "답변");
          assert.ok(changes.respondedAt);
          assert.equal(changes.responseReadByUser, queue === "CLIENT" ? false : undefined);
          assert.equal(changes.responseReminderCount, queue === "CLIENT" ? 0 : undefined);
        }};
      }};
    }} as unknown as Firestore;
    const request = {view: "reply" as const, key: support.key, version: support.version, queue, answer: "답변"};
    assert.equal(await updateSupport(db, request), true);
    assert.equal(await updateSupport(db, request), false);
  }
});
