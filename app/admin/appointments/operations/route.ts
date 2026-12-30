import {NextResponse} from "next/server";
import {handleAppointmentOperations} from "../../../../server/appointment-operations";
import {createAdminAppCheckDependencies, verifyFirebaseIdToken} from "../../../../server/firebase-admin";
import {findAppUserByFirebaseUid, listAppointmentOperations, recordAdminAccessAudit} from "../../../../server/postgres";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const result = await handleAppointmentOperations(
    request.headers.get("authorization"), request.headers.get("x-firebase-appcheck"),
    new URL(request.url).searchParams,
    {...createAdminAppCheckDependencies(), verifyIdToken: verifyFirebaseIdToken, findAppUserByFirebaseUid,
      listAppointmentOperations, recordAdminAccessAudit},
  );
  return NextResponse.json(result.body, {status: result.status, headers: {"Cache-Control": "no-store"}});
}
