import "server-only";

import {getVercelOidcToken} from "@vercel/oidc";
import {Firestore} from "firebase-admin/firestore";
import {ExternalAccountClient, GoogleAuth} from "google-auth-library";
import {assertDeploymentBoundary} from "./deployment-boundary.ts";
import {replyKey, replyOidcOptions} from "./preview-reply-policy.ts";
import {updateSupport} from "./preview-support-update.ts";
import type {PreviewDependencies} from "./preview-requests.ts";

export const replySupport: PreviewDependencies["replySupport"] = async request => {
  assertDeploymentBoundary(process.env);
  if (!replyKey(process.env)) throw new Error("개발 문의 답변이 비활성 상태입니다.");
  const client = ExternalAccountClient.fromJSON(replyOidcOptions(getVercelOidcToken));
  if (!client || !(await client.getAccessToken()).token) throw new Error("문의 전용 인증 실패");
  const projectId = "bodeul-dev";
  const db = new Firestore({projectId, databaseId: "(default)", preferRest: true,
    auth: new GoogleAuth({projectId, authClient: client})});
  try {
    return await updateSupport(db, request);
  } finally {
    await db.terminate().catch(() => undefined);
  }
};
