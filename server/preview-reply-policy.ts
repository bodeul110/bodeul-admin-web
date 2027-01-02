import {subtle} from "node:crypto";
import type {IdentityPoolClientOptions} from "google-auth-library";
import {validReceipt, type PreviewCommand} from "../src/previewRequests.ts";
import type {ManagerListEnvironment} from "./manager-list-reader-policy.ts";

type Target = Pick<Extract<PreviewCommand, {view: "reply"}>, "queue" | "key" | "version">;
const lifetime = 10 * 60_000;

export function replyKey(env: ManagerListEnvironment) {
  const key = env.PREVIEW_SUPPORT_REPLY_SIGNING_KEY;
  return env.VERCEL === "1" && env.VERCEL_ENV === "preview" && env.VERCEL_GIT_COMMIT_REF === "dev"
    && env.FIREBASE_PROJECT_ID === "bodeul-dev" && env.MANAGER_LIST_AUTH_MODE === "vercel-oidc"
    && env.PREVIEW_SUPPORT_READ_ENABLED === "true" && env.PREVIEW_SUPPORT_REPLY_ENABLED === "true"
    && !env.GOOGLE_APPLICATION_CREDENTIALS?.trim() && !env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim()
    && key && /^[a-fA-F0-9]{64}$/u.test(key) ? key : null;
}

function receiptKey(key: string, usage: "sign" | "verify") {
  return subtle.importKey("raw", Buffer.from(key, "hex"), {name: "HMAC", hash: "SHA-256"}, false, [usage]);
}

// 인증 토큰이나 본문이 아닌 열람 대상과 담당자 식별자만 서명한다.
function receiptData(admin: string, item: Target, time: number) {
  return Buffer.from(JSON.stringify(["dev:reply:v1", admin, item.queue, item.key, item.version, time]));
}

export async function receiptFor(key: string, admin: string, item: Target, time = Date.now()) {
  const signature = await subtle.sign("HMAC", await receiptKey(key, "sign"), receiptData(admin, item, time));
  return time + "." + Buffer.from(signature).toString("base64url");
}

export async function canReply(key: string, admin: string, item: Target & {receipt: string}, now = Date.now()) {
  if (!validReceipt(item.receipt)) return false;
  const issued = Number(item.receipt.slice(0, 13));
  if (issued > now || now - issued >= lifetime) return false;
  const encoded = item.receipt.slice(14);
  const signature = Buffer.from(encoded, "base64url");
  if (signature.toString("base64url") !== encoded) return false;
  return subtle.verify("HMAC", await receiptKey(key, "verify"), signature, receiptData(admin, item, issued));
}

export function replyOidcOptions(getSubjectToken: () => Promise<string>): IdentityPoolClientOptions {
  const provider = "projects/533563500316/locations/global/workloadIdentityPools/vercel-admin-preview/providers/support-reply";
  const account = "admin-support-reply-dev@bodeul-dev.iam.gserviceaccount.com";
  return {
    type: "external_account", audience: "//iam.googleapis.com/" + provider,
    subject_token_type: "urn:ietf:params:oauth:token-type:jwt", token_url: "https://sts.googleapis.com/v1/token",
    service_account_impersonation_url:
      "https://iamcredentials.googleapis.com/v1/projects/-/serviceAccounts/" + account + ":generateAccessToken",
    service_account_impersonation: {token_lifetime_seconds: 600},
    scopes: ["https://www.googleapis.com/auth/datastore"],
    subject_token_supplier: {getSubjectToken: () => getSubjectToken()},
  };
}
