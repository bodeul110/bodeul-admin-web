import "server-only";

import {withFirebaseManagerListFirestore} from "./firebase-manager-list-reader.ts";
import {supportImage} from "./preview-request-images.ts";
import type {PreviewDependencies} from "./preview-requests.ts";
import {collectSupportPage, supportSummary} from "./preview-support-page.ts";

const collections = {CLIENT: "clientSupportRequests", MANAGER: "supportInquiries"};
const summaryFields = ["userRole", "status", "createdAt"];

export const listSupport: PreviewDependencies["listSupport"] = (queue, after) =>
  withFirebaseManagerListFirestore(async db => {
    const collection = db.collection(collections[queue]);
    const base = collection.orderBy("createdAt", "desc").select(...summaryFields);
    let query = base;
    if (after) {
      const [cursor] = await db.getAll(collection.doc(after), {fieldMask: ["createdAt"]});
      if (!cursor.exists || !cursor.get("createdAt")) return null;
      query = base.startAfter(cursor);
    }
    return collectSupportPage(queue, async limit => {
      const {docs} = await query.limit(limit).get();
      const last = docs.at(-1);
      if (last) query = base.startAfter(last);
      return docs;
    });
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
    const row = supportSummary(request.queue, doc);
    if (!row || row.version !== request.version) return null;
    return {
      view: "inspect", title: field(doc.get("title"), 500), body: field(doc.get("body"), 10000),
      response: row.answered ? field(doc.get("responseText"), 10000) : "",
      ...await supportImage(doc.get("previewPhotoJpeg")),
    };
  });
