import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import test from "node:test";
import {IdentityPoolClient} from "google-auth-library";
import {requireReviewTarget, reviewOidcOptions, withReviewScope} from "./manager-review-scope.ts";

const sample = "review-fixture";
const dev = {
  VERCEL: "1",
  VERCEL_ENV: "preview",
  VERCEL_GIT_COMMIT_REF: "dev",
  MANAGER_LIST_AUTH_MODE: "vercel-oidc",
  FIREBASE_PROJECT_ID: "bodeul-dev",
  VITE_FIREBASE_PROJECT_ID: "bodeul-dev",
  VITE_FIREBASE_MESSAGING_SENDER_ID: "533563500316",
  VITE_FIREBASE_APP_ID: "1:533563500316:web:fixture",
  VITE_FIREBASE_STORAGE_BUCKET: "bodeul-dev.firebasestorage.app",
  MANAGER_REVIEW_TARGET_SHA256: createHash("sha256").update(sample).digest("hex"),
};

test("검수 배포와 대상이 정확히 일치하는 경우에만 심사 연결 선택", () => {
  assert.equal(requireReviewTarget(dev, sample), true);
  for (const change of [
    {VERCEL: "0"}, {VERCEL_ENV: "production"}, {VERCEL_GIT_COMMIT_REF: "master"},
    {VERCEL_GIT_COMMIT_REF: "feature"}, {FIREBASE_PROJECT_ID: "bodeul-prod-110"},
    {MANAGER_LIST_AUTH_MODE: "legacy"}, {MANAGER_REVIEW_TARGET_SHA256: undefined},
    {MANAGER_REVIEW_TARGET_SHA256: ""}, {MANAGER_REVIEW_TARGET_SHA256: sample},
    {FIREBASE_SERVICE_ACCOUNT_JSON: "unexpected"}, {GOOGLE_APPLICATION_CREDENTIALS: "unexpected"}, {VITE_FIREBASE_STORAGE_BUCKET: "other"},
    {VITE_FIREBASE_APP_ID: "1:123:web:fixture"},
  ]) assert.throws(() => requireReviewTarget({...dev, ...change}, sample));
  for (const user of ["", "other", "review-fixture/other"]) assert.throws(() => requireReviewTarget(dev, user));
  assert.equal(requireReviewTarget({}, sample), false);
  assert.equal(requireReviewTarget({VERCEL: "1", VERCEL_ENV: "production"}, sample), false);
});

test("심사 공급자는 SDK의 인자와 무관하게 현재 요청의 Vercel 증명만 읽음", async () => {
  let calls = 0;
  const opts = reviewOidcOptions(async (...args: unknown[]) => {
    assert.equal(args.length, 0);
    calls++;
    return "test";
  });
  assert.equal(await new IdentityPoolClient(opts).retrieveSubjectToken(), "test");
  assert.equal(calls, 1);
});

test("목록용 계정 대신 짧은 심사 전용 인증만 사용하고 스토리지 쓰기 권한은 요청하지 않음", () => {
  const opts = reviewOidcOptions(async () => {throw new Error("초기화 단계에서 토큰 요청 금지");});
  assert.match(String(opts.audience), /providers\/manager-review$/u);
  assert.match(String(opts.service_account_impersonation_url), /admin-manager-review-dev@bodeul-dev\./u);
  assert.deepEqual(opts.scopes, ["https://www.googleapis.com/auth/datastore", "https://www.googleapis.com/auth/devstorage.read_only"]);
  assert.equal(opts.service_account_impersonation?.token_lifetime_seconds, 600);
});

test("권한 검사 전에는 인증하지 않고 대상 재검사 실패와 정상 처리 모두 연결 해제", async () => {
  const events: string[] = [];
  const open = async () => {
    events.push("open");
    return {async close() {events.push("close");}};
  };
  await withReviewScope(dev, open, async () => "denied");
  await assert.rejects(withReviewScope(dev, open, select => select("other")));
  assert.deepEqual(events, []);
  await assert.rejects(withReviewScope(dev, open, async select => {
    await select(sample);
    await select("other");
  }));
  await withReviewScope(dev, open, async select => {
    assert.equal(await select(sample), await select(sample));
  });
  assert.deepEqual(events, ["open", "close", "open", "close"]);
  await assert.rejects(withReviewScope(dev, async () => {throw new Error("실패");}, select => select(sample)));
});
