import type {DocumentSnapshot} from "firebase-admin/firestore";
import {validRow, type RequestRow} from "../src/previewRequests.ts";

type Inbox = "CLIENT" | "MANAGER";
type SummaryDocument = Pick<DocumentSnapshot, "id" | "updateTime" | "get">;

export function supportSummary(queue: Inbox, doc: SummaryDocument): RequestRow | null {
  const time = doc.updateTime;
  const created = doc.get("createdAt");
  const status = doc.get("status");
  if (!time || typeof created?.toDate !== "function" || (status !== "RECEIVED" && status !== "ANSWERED")) return null;
  const row = {
    key: doc.id, role: queue === "MANAGER" ? "MANAGER" : doc.get("userRole"),
    kind: "INQUIRY", date: created.toDate().toISOString(), answered: status === "ANSWERED",
    version: (BigInt(time.seconds) * 1000000000n + BigInt(time.nanoseconds)).toString(),
  };
  return validRow(row, queue) ? row : null;
}

// 예전 형식의 문서는 그 키조차 브라우저에 보내지 않는다. 다음 쪽은 마지막 정상 문서부터 이어진다.
export async function collectSupportPage(queue: Inbox, next: (limit: number) => Promise<readonly SummaryDocument[]>) {
  const items: RequestRow[] = [];
  let omitted = false;
  for (let batch = 0; batch < 4; batch++) {
    const limit = 26 - items.length;
    const docs = await next(limit);
    for (const doc of docs) {
      const row = supportSummary(queue, doc);
      if (row) items.push(row);
      else omitted = true;
    }
    if (items.length > 25) return {items: items.slice(0, 25), more: true, omitted};
    if (docs.length < limit) return {items, more: false, omitted};
  }
  // 연속으로 형식이 다른 경우에도 한 요청에서 전체 컬렉션을 읽지 않는다.
  return {items, more: items.length > 0, omitted: true};
}
