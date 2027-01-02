import {useEffect, useRef, useState} from "react";
import type {User} from "firebase/auth";
import {BodeulApiError, fetchPreviewRequest} from "../bodeulApi";
import {decisions, isSupport, proofs, validAnswer, type Decision, type PreviewCommand, type Proof,
  type Queue, type RequestDetail, type RequestRow} from "../previewRequests";
import {AdminDialog} from "./AdminDialog";

type Props = {
  user: User;
  item: RequestRow;
  queue: Exclude<Queue, "WITHDRAWAL">;
  onClose: () => void;
  onRefresh: (notice: string) => void;
};

export function RequestInspection({user, item, queue, onClose, onRefresh}: Props) {
  const [reason, setReason] = useState("");
  const [command, setCommand] = useState<PreviewCommand | null>(() => queue === "QUALIFICATION"
    ? {view: "inspect", queue, kind: item.kind as Proof, version: item.version, key: item.key} : null);
  const [detail, setDetail] = useState<RequestDetail | null>(null);
  const [answer, setAnswer] = useState("");
  const [sendError, setSendError] = useState("");
  const [stale, setStale] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [decision, setDecision] = useState<Decision | "">("");
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const saving = useRef<AbortController | null>(null);
  const allowed = Array.from(reason.trim()).length >= 10 && !/\p{Cc}/u.test(reason);
  const title = isSupport(queue) ? "문의 열람" : proofs[item.kind as Proof];

  useEffect(() => {
    if (!command) return;
    const controller = new AbortController();
    fetchPreviewRequest(user, command, controller.signal).then(data => {
      if (!controller.signal.aborted && data.view === "inspect") setDetail(data);
    }).catch(error => {
      if (!controller.signal.aborted) setFailure(error instanceof BodeulApiError
        ? error.message : "자료를 열지 못했습니다. 목록에서 다시 확인해 주세요.");
    });
    return () => controller.abort();
  }, [user, command]);

  useEffect(() => () => saving.current?.abort(), []);

  async function reply() {
    if (!isSupport(queue) || !detail?.receipt || saving.current || stale || !validAnswer(answer)) return;
    const controller = new AbortController();
    saving.current = controller;
    setBusy(true);
    setSendError("");
    try {
      await fetchPreviewRequest(user, {view: "reply", queue, key: item.key, version: item.version,
        receipt: detail.receipt, answer: answer.trim()}, controller.signal);
      if (!controller.signal.aborted) onRefresh("답변을 등록했습니다.");
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof BodeulApiError && (error.statusCode === 401 || error.statusCode === 403)) {
        setDetail(null);
        setAnswer("");
        setFailure("접근 권한을 다시 확인해 주세요.");
      } else {
        setStale(error instanceof BodeulApiError && error.statusCode === 409);
        setSendError(error instanceof BodeulApiError ? error.message : "전송 여부를 목록에서 확인해 주세요.");
      }
      saving.current = null;
      setBusy(false);
    }
  }

  async function review() {
    if (queue !== "QUALIFICATION" || !decision || saving.current || !loaded || !detail?.image || failure) return;
    const controller = new AbortController();
    saving.current = controller;
    setBusy(true);
    try {
      await fetchPreviewRequest(user, {view: "review", queue, key: item.key, version: item.version,
        kind: item.kind as Proof, reason: decision}, controller.signal);
      if (!controller.signal.aborted) onRefresh(title + (decision === "CHECKED" ? " 승인 완료" : " 반려 완료"));
    } catch (error) {
      if (!controller.signal.aborted) {
        setBusy(false);
        setDetail(null);
        setFailure(error instanceof BodeulApiError ? error.message : "처리 결과를 목록에서 다시 확인해 주세요.");
      }
    }
  }

  return <AdminDialog title={title + " · " + item.key.slice(0, 10)} onClose={onClose} busy={busy}>
    {failure ? <div className="p-5">
      <p role="alert" className="mb-4 text-red-700">{failure}</p>
      <button type="button" className="secondary-action" onClick={() => onRefresh("")}>목록 새로고침</button>
    </div> : !command && isSupport(queue) ?
      <form className="p-5" onSubmit={event => {
        event.preventDefault();
        if (allowed) setCommand({view: "inspect", queue, key: item.key, version: item.version, reason: reason.trim()});
      }}>
        <label htmlFor="request-reason" className="font-semibold">원문 및 첨부 열람 사유</label>
        <input id="request-reason" className="admin-field mt-2 block w-full" autoComplete="off" maxLength={200}
          data-initial-focus aria-describedby="request-reason-hint" value={reason} onChange={e => setReason(e.target.value)}/>
        <p id="request-reason-hint" className="mt-2 text-xs text-slate-600">개인정보 제외 10자 이상 · 감사 기록에 저장</p>
        <div className="mt-5 flex justify-end gap-2">
          <button type="button" className="secondary-action" onClick={onClose}>취소</button>
          <button className="primary-action" disabled={!allowed} type="submit">열람</button>
        </div>
      </form>
      : !detail ? <p role="status" className="p-5">자료 확인 중</p> : <div className="space-y-4 p-5">
        {isSupport(queue) && <div className="space-y-2 break-all">
          <h3 className="font-semibold">{detail.title}</h3>
          <p className="whitespace-pre-wrap">{detail.body}</p>
        </div>}
        {detail.image && <img className="mx-auto max-h-[45dvh] max-w-full rounded-md object-contain"
          src={detail.image} alt={title + " 첨부 사진"} draggable={false} onLoad={() => setLoaded(true)}
          onError={() => setFailure("사진을 표시할 수 없습니다.")}/>}
        {detail.invalidPhoto && <p className="text-amber-900">첨부 사진을 열 수 없습니다.</p>}
        {isSupport(queue) && detail.response && <div className="border-t border-slate-200 pt-3">
          <h3 className="font-semibold">답변</h3>
          <p className="mt-1 whitespace-pre-wrap break-all">{detail.response}</p>
        </div>}
        {isSupport(queue) && !item.answered && !detail.response && detail.receipt &&
        <form className="space-y-2 border-t border-slate-200 pt-4" onSubmit={event => {
          event.preventDefault();
          void reply();
        }}>
          <div className="flex items-center justify-between">
            <label htmlFor="support-answer" className="font-semibold">답변 작성</label>
            <span id="answer-count" className="text-xs text-slate-600">{answer.length} / 1,000</span>
          </div>
          <textarea id="support-answer" className="admin-field block min-h-32 w-full resize-y"
            value={answer} maxLength={1000} readOnly={busy || stale} autoComplete="off" spellCheck={false}
            aria-describedby="answer-count reply-hint" onChange={e => setAnswer(e.target.value)} />
          <p id="reply-hint" className="text-xs text-slate-600">
            {answer.trim() && !validAnswer(answer) ? "탭 등 제어 문자를 지워 주세요." : "등록 후에는 답변을 수정할 수 없습니다."}
          </p>
          {sendError && <p className="text-sm text-red-700" role="alert">{sendError}</p>}
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            {sendError && <button type="button" disabled={busy} className="secondary-action"
              onClick={() => onRefresh("")}>목록 새로고침</button>}
            {!stale && <button type="submit" disabled={!validAnswer(answer) || busy} className="primary-action">
              {busy ? "전송 중" : "답변 등록"}
            </button>}
          </div>
        </form>}
      {queue === "QUALIFICATION" && <>
          <fieldset className="border-t border-slate-200" disabled={!loaded || busy}>
            <legend className="pr-3 font-semibold">선택 자격 검토 결과</legend>
            {(Object.keys(decisions) as Decision[]).map(value => <label key={value}
              className="flex min-h-11 cursor-pointer items-center gap-2">
              <input type="radio" name="review" value={value} checked={decision === value}
                onChange={() => setDecision(value)} />{decisions[value]}
            </label>)}
          </fieldset>
          <div className="flex justify-end gap-2">
            <button type="button" className="secondary-action" disabled={busy} onClick={onClose}>취소</button>
            <button type="button" className="primary-action" disabled={!decision || busy || !loaded} onClick={review}>
              {busy ? "저장 중" : decision === "CHECKED" ? "승인 확정" : decision ? "반려 확정" : "결과 저장"}
            </button>
          </div>
        </>}
      </div>}
  </AdminDialog>;
}
