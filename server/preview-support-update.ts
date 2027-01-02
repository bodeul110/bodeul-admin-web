import {FieldValue, Timestamp, type Firestore} from "firebase-admin/firestore";
import {validAnswer, validVersion} from "../src/previewRequests.ts";
import type {PreviewDependencies} from "./preview-requests.ts";

export const inboxes = {CLIENT: "clientSupportRequests", MANAGER: "supportInquiries"} as const;

export async function updateSupport(db: Firestore, request: Parameters<PreviewDependencies["replySupport"]>[0]) {
  const {queue, key, version, answer} = request;
  if ((queue !== "CLIENT" && queue !== "MANAGER") || !/^[a-zA-Z0-9]{20}$/u.test(key)
      || !validVersion(version) || !validAnswer(answer)) return false;
  const nanos = BigInt(version);
  // 열람한 스냅샷과 동일할 때만 갱신한다. 밀리초 단위 변환은 충돌을 놓칠 수 있다.
  const lastUpdateTime = new Timestamp(Number(nanos / 1000000000n), Number(nanos % 1000000000n));
  try {
    await db.collection(inboxes[queue]).doc(key).update({
      status: "ANSWERED", responseText: answer.trim(), respondedByName: "보들 고객센터",
      respondedAt: FieldValue.serverTimestamp(),
      ...(queue === "CLIENT" && {
        responseReadByUser: false, responseReadAt: FieldValue.delete(),
        responseReminderCount: 0, responseReminderSentAt: FieldValue.delete(),
      }),
    }, {lastUpdateTime});
    return true;
  } catch (error) {
    // 버전 변경·문서 삭제만 충돌이다. 인증 또는 연결 장애는 성공으로 간주하지 않는다.
    if (error && typeof error === "object" && "code" in error && (error.code === 9 || error.code === 5)) return false;
    throw error;
  }
}
