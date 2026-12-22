import assert from "node:assert/strict";
import test from "node:test";
import {FieldValue, Firestore, Timestamp} from "firebase-admin/firestore";
import config from "../next.config.ts";

test("심사 이력의 64비트 밀리초를 처리하는 Firestore는 서버 압축 대상에서 제외한다", () => {
  // REST 변환기는 Long의 생성자 이름을 확인한다. 소스만 실행하는 테스트로는 압축 오류를 잡을 수 없다.
  const sdk = "@google-cloud/firestore";
  assert.ok(config.serverExternalPackages?.includes(sdk));
  assert.ok(!config.transpilePackages?.includes(sdk));
});

test("심사와 감사 기록의 시각과 배열 연산이 같은 Firestore SDK에서 해석된다", async () => {
  const db = new Firestore({projectId: "demo-review-test", preferRest: true});
  try {
    const batch = db.batch();
    batch.update(db.doc("users/manager"), {
      managerDocumentReviewedAt: FieldValue.serverTimestamp(),
      managerDocumentHistory: FieldValue.arrayUnion({
        eventType: "APPROVED",
        happenedAt: 1_797_959_527_140,
      }),
    });
    batch.create(db.doc("adminAuditOutbox/test"), {createdAt: FieldValue.serverTimestamp()});
    batch.update(db.doc("adminAuditOutbox/test"), {
      expiresAt: Timestamp.fromMillis(1_829_495_527_140),
      reason: FieldValue.delete(),
    });
    // 원격 DB에 접근하지 않고 일괄 쓰기 인자의 검증까지만 실행한다.
  } finally {
    await db.terminate();
  }
});
