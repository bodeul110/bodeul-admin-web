import {NextResponse} from "next/server";

import {handleListManagerReviews, handleSaveManagerReview} from "../../../server/admin-manager-reviews";
import {reviewDependencies, withReviewDependencies} from "../../../server/manager-review-dependencies";
import {listManagerReviews} from "../../../server/firebase-manager-reviews";
import {withFirebaseManagerListFirestore} from "../../../server/firebase-manager-list-reader";
import {createManagerListDependencies} from "../../../server/manager-list-dependencies";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const result = await handleListManagerReviews(
    request.headers.get("authorization"),
    request.headers.get("x-firebase-appcheck"),
    createManagerListDependencies(
      reviewDependencies(),
      process.env,
      () => withFirebaseManagerListFirestore(listManagerReviews),
    ),
  );
  return NextResponse.json(result.body, {status: result.status, headers: {"Cache-Control": "no-store"}});
}

export async function POST(request: Request) {
  let body: unknown = null;
  try { body = await request.json(); } catch { /* 처리기에서 400으로 정규화한다. */ }
  const result = await withReviewDependencies(deps => handleSaveManagerReview(
    request.headers.get("authorization"),
    request.headers.get("x-firebase-appcheck"),
    body,
    deps,
  ));
  return NextResponse.json(result.body, {status: result.status, headers: {"Cache-Control": "no-store"}});
}
