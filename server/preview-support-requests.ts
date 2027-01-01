import "server-only";

import type {DocumentSnapshot} from "firebase-admin/firestore";
import {withFirebaseManagerListFirestore} from "./firebase-manager-list-reader.ts";
import {supportImage} from "./preview-request-images.ts";
import type {PreviewDependencies} from "./preview-requests.ts";
import {validRow, type RequestRow} from "../src/previewRequests.ts";

const collections = {CLIENT: "clientSupportRequests", MANAGER: "supportInquiries"};
const summaryFields = ["userRole", "status", "createdAt"];

function summary(queue: keyof typeof collections, doc: DocumentSnapshot): RequestRow | null {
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

export const listSupport: PreviewDependencies["listSupport"] = (queue, after) =>
  withFirebaseManagerListFirestore(async db => {
    const collection = db.collection(collections[queue]);
    let query = collection.orderBy("createdAt", "desc").select(...summaryFields);
    if (after) {
      const [cursor] = await db.getAll(collection.doc(after), {fieldMask: ["createdAt"]});
      if (!cursor.exists || !cursor.get("createdAt")) return null;
      query = query.startAfter(cursor);
    }
    const result = await query.limit(26).get();
    const items = result.docs.slice(0, 25).map(doc => summary(queue, doc));
    if (!items.every((item): item is RequestRow => item !== null)) throw new Error("문의 목록 형식 오류");
    return {items, more: result.size > 25};
  });

function field(value: unknown, max: number) {
  if (typeof value !== "string" || value.length > max) throw new Error("문의 내용 형식 오류");
  return value;
}

export const readSupport: PreviewDependencies["readSupport"] = request =>
  withFirebaseManagerListFirestore(async db => {
    const ref = db.collection(collections[request.queue]).doc(request.key);
    const [doc] = await db.getAll(ref, {
      fieldMask: [...summaryFields, "title", "body", "responseText", "previewPhotoJpeg"],
    });
    if (!doc.exists) return null;
    const row = summary(request.queue, doc);
    if (!row || row.version !== request.version) return null;
    return {
      view: "inspect", title: field(doc.get("title"), 500), body: field(doc.get("body"), 10000),
      response: row.answered ? field(doc.get("responseText"), 10000) : "",
      ...await supportImage(doc.get("previewPhotoJpeg")),
    };
  });
