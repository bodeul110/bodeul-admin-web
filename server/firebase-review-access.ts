import "server-only";

import {getVercelOidcToken} from "@vercel/oidc";
import {Firestore} from "firebase-admin/firestore";
import {ExternalAccountClient, GoogleAuth} from "google-auth-library";
import {ManagerReviewCredentialsError} from "./manager-review-credentials.ts";
import {reviewOidcOptions} from "./manager-review-scope.ts";

const projectId = "bodeul-dev";
const bucket = "bodeul-dev.firebasestorage.app";

export async function openReviewConnection() {
  const client = ExternalAccountClient.fromJSON(reviewOidcOptions(getVercelOidcToken));
  if (!client) throw new ManagerReviewCredentialsError();
  try {
    if (!(await client.getAccessToken()).token) throw new ManagerReviewCredentialsError();
  } catch {
    // SDK 예외에는 요청 헤더가 있을 수 있으므로 원문을 넘기지 않는다.
    throw new ManagerReviewCredentialsError();
  }
  const firestore = new Firestore({
    projectId,
    databaseId: "(default)",
    preferRest: true,
    auth: new GoogleAuth({projectId, authClient: client}),
  });
  return {
    firestore,
    // 인증된 서버가 선택한 기존 객체만 읽고, 내려받을 때에는 확인한 세대를 고정한다.
    async metadata(path: string) {
      const response = await client.request<{
        generation?: string; size?: string; contentType?: string; updated?: string; timeCreated?: string;
      }>({
        url: objectUrl(path), redirect: "error", timeout: 10000,
        params: {fields: "generation,size,contentType,updated,timeCreated"},
      });
      return response.data;
    },
    async download(path: string, generation: string) {
      const response = await client.request<ArrayBuffer>({
        url: objectUrl(path), redirect: "error", timeout: 20000, responseType: "arraybuffer",
        params: {alt: "media", generation}, maxContentLength: 10 * 1024 * 1024,
      });
      return new Uint8Array(response.data);
    },
    close: () => firestore.terminate().catch(() => undefined),
  };
}

function objectUrl(path: string) {
  return `https://storage.googleapis.com/storage/v1/b/${bucket}/o/${encodeURIComponent(path)}`;
}

export type ReviewConnection = Awaited<ReturnType<typeof openReviewConnection>>;
