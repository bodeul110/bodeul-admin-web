import {NextResponse} from "next/server";
import {handleMemberDirectory} from "../../../server/member-directory";
import {createAdminAppCheckDependencies, verifyFirebaseIdToken} from "../../../server/firebase-admin";
import {findAppUserByFirebaseUid, readMemberPage, readMemberHistory, recordAdminAccessAudit} from "../../../server/postgres";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// 회원 검색어와 선택한 회원의 키가 URL에 남지 않도록 읽기 요청에도 JSON 본문을 사용한다.
export async function POST(request: Request) {
  const result = await handleMemberDirectory(
    request.headers.get("authorization"), request.headers.get("x-firebase-appcheck"),
    await request.json().catch(() => null),
    {...createAdminAppCheckDependencies(), verifyIdToken: verifyFirebaseIdToken, findAppUserByFirebaseUid,
      readMemberPage, readMemberHistory, recordAdminAccessAudit},
  );
  return NextResponse.json(result.body, {status: result.status, headers: {"Cache-Control": "no-store"}});
}
