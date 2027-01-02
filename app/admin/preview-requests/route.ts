import {NextResponse} from "next/server";
import {createAdminAppCheckDependencies, verifyFirebaseIdToken} from "../../../server/firebase-admin";
import {findAppUserByFirebaseUid, inspectPendingQualification, listPreviewRequests,
  recordAdminAccessAudit, reviewPendingQualification} from "../../../server/postgres";
import {handlePreviewRequests} from "../../../server/preview-requests";
import {qualificationImage} from "../../../server/preview-request-images";
import {replySupport} from "../../../server/firebase-support-reply";
import {listSupport, readSupport} from "../../../server/preview-support-requests";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const result = await handlePreviewRequests(
    request.headers.get("authorization"), request.headers.get("x-firebase-appcheck"),
    await readCommand(request).catch(() => null), {
      ...createAdminAppCheckDependencies(), verifyIdToken: verifyFirebaseIdToken,
      findAppUserByFirebaseUid, recordAdminAccessAudit, listSupport, readSupport, replySupport,
      list: listPreviewRequests, review: reviewPendingQualification,
      inspect: async (admin, {key, kind, version}) => {
        const pixels = await inspectPendingQualification(admin, key, kind, version);
        return pixels ? qualificationImage(pixels) : null;
      },
    }, process.env,
  );
  return NextResponse.json(result.body, {status: result.status, headers: {"Cache-Control": "private, no-store"}});
}

async function readCommand(request: Request): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json") return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const buffer = new Uint8Array(4096);
  let length = 0;
  for (;;) {
    const {value, done} = await reader.read();
    if (done) break;
    if (length + value.length > buffer.length) {
      await reader.cancel();
      return null;
    }
    buffer.set(value, length);
    length += value.length;
  }
  return JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(buffer.subarray(0, length)));
}
