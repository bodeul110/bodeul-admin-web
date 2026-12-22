import {createHash} from "node:crypto";
import type {IdentityPoolClientOptions} from "google-auth-library";
import {assertFirebaseDeploymentBoundary} from "./deployment-boundary.ts";
import {requireManagerListOidcConfiguration, type ManagerListEnvironment} from "./manager-list-reader-policy.ts";
import {ManagerReviewCredentialsError} from "./manager-review-credentials.ts";

const provider = "projects/533563500316/locations/global/workloadIdentityPools/vercel-admin-preview/providers/manager-review";
const serviceAccount = "admin-manager-review-dev@bodeul-dev.iam.gserviceaccount.com";

export function reviewOidcOptions(
  getSubjectToken: () => Promise<string>,
): IdentityPoolClientOptions {
  return {
    type: "external_account",
    audience: `//iam.googleapis.com/${provider}`,
    subject_token_type: "urn:ietf:params:oauth:token-type:jwt",
    token_url: "https://sts.googleapis.com/v1/token",
    service_account_impersonation_url:
      `https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/${serviceAccount}:generateAccessToken`,
    service_account_impersonation: {token_lifetime_seconds: 600},
    scopes: ["https://www.googleapis.com/auth/datastore", "https://www.googleapis.com/auth/devstorage.read_only"],
    subject_token_supplier: {getSubjectToken: () => getSubjectToken()},
  };
}

export function requireReviewTarget(env: ManagerListEnvironment, managerId: string): boolean {
  const target = env.MANAGER_REVIEW_TARGET_SHA256;
  if (target === undefined && !(env.VERCEL === "1" && env.VERCEL_ENV === "preview")) return false;
  // Preview의 누락된 설정을 서버 공용 계정이나 ADC로 우회하지 않는다.
  requireManagerListOidcConfiguration(env);
  assertFirebaseDeploymentBoundary(env);
  if (!target || !/^[a-f0-9]{64}$/u.test(target) || !managerId || managerId.includes("/")
    || env.GOOGLE_APPLICATION_CREDENTIALS?.trim()
    || env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()
    || createHash("sha256").update(managerId).digest("hex") !== target) {
    throw new ManagerReviewCredentialsError();
  }
  return true;
}

type Session = {close(): Promise<void>};

// 역할 심사를 통과한 처리기가 대상 계정을 지정한 순간에만 인증하고, HTTP 요청을 넘겨 재사용하지 않는다.
export async function withReviewScope<SessionType extends Session, T>(
  env: ManagerListEnvironment,
  open: () => Promise<SessionType>,
  run: (select: (managerId: string) => Promise<SessionType | undefined>) => Promise<T>,
): Promise<T> {
  let active: SessionType | undefined;
  try {
    return await run(async managerId => {
      if (!requireReviewTarget(env, managerId)) return undefined;
      active ??= await open();
      return active;
    });
  } finally {
    await active?.close();
  }
}
