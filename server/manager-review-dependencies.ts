import {createAdminAppCheckDependencies, verifyFirebaseIdToken} from "./firebase-admin";
import {
  listManagerReviews,
  loadManagerDocument,
  markManagerReviewAuditDelivered,
  reconcilePendingManagerReviewAudits,
  saveManagerReview,
  verifyManagerDocumentEvidenceTokens,
} from "./firebase-manager-reviews";
import {findAppUserByFirebaseUid, recordAdminAccessAudit} from "./postgres";
import {requireManagerReviewOutboxHmacKey} from "./manager-review-outbox";
import type {AdminManagerReviewDependencies} from "./admin-manager-reviews";
import {openReviewConnection, type ReviewConnection} from "./firebase-review-access";
import {withReviewScope} from "./manager-review-scope";

export const reviewDependencies = (): AdminManagerReviewDependencies => ({
  ...createAdminAppCheckDependencies(),
  verifyIdToken: verifyFirebaseIdToken,
  findAppUserByFirebaseUid,
  listManagerReviews,
  saveManagerReview,
  verifyManagerDocumentEvidenceTokens,
  getManagerReviewOutboxHmacKey: () => requireManagerReviewOutboxHmacKey(
    process.env.MANAGER_REVIEW_OUTBOX_HMAC_KEY,
  ),
  markManagerReviewAuditDelivered,
  reconcilePendingManagerReviewAudits: () => reconcilePendingManagerReviewAudits(
    recordAdminAccessAudit,
    requireManagerReviewOutboxHmacKey(process.env.MANAGER_REVIEW_OUTBOX_HMAC_KEY),
  ),
  loadManagerDocument,
  recordAdminAccessAudit,
});

export function withReviewDependencies<T>(run: (deps: AdminManagerReviewDependencies) => Promise<T>) {
  return withReviewScope(process.env, openReviewConnection, async select => {
    let saved: {connection?: ReviewConnection; operationId: string} | undefined;
    return run({
      ...reviewDependencies(),
      loadManagerDocument: async (...args) => loadManagerDocument(...args, await select(args[0])),
      verifyManagerDocumentEvidenceTokens: async (...args) =>
        verifyManagerDocumentEvidenceTokens(...args, await select(args[2])),
      saveManagerReview: async (...args) => {
        const connection = await select(args[0]);
        const result = await saveManagerReview(...args, connection);
        saved = {connection, operationId: args[5]};
        return result;
      },
      markManagerReviewAuditDelivered: async (operationId, auditId) => {
        if (!saved || saved.operationId !== operationId) throw new Error("저장된 심사 작업과 일치하지 않습니다.");
        await markManagerReviewAuditDelivered(operationId, auditId, saved.connection);
      },
    });
  });
}
