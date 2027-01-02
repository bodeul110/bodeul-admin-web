import {useEffect, useState} from "react";
import type {User} from "firebase/auth";
import {BodeulApiError, fetchPreviewRequest} from "../bodeulApi";
import {isSupport, proofs, queues, roles, type Queue, type RequestPage, type RequestRow} from "../previewRequests";
import {Icon} from "./Icon";
import {RequestInspection} from "./RequestInspection";

type Query = {queue: Queue; cursors: string[]};
const date = new Intl.DateTimeFormat("ko-KR", {dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Seoul"});

function label(row: RequestRow) {
  switch (row.kind) {
    case "WITHDRAWAL": return "회원 탈퇴 신청";
    case "INQUIRY": return row.answered ? "답변 완료" : "답변 대기";
    default: return proofs[row.kind];
  }
}

export function PreviewRequestsPanel({user}: {user: User}) {
  const [query, setQuery] = useState<Query>({queue: "QUALIFICATION", cursors: []});
  const [result, setResult] = useState<RequestPage | null>(null);
  const [showSupport, setShowSupport] = useState(false);
  const [selected, setSelected] = useState<RequestRow | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const {queue, cursors} = query;
  const page = cursors.length + 1;

  useEffect(() => {
    const controller = new AbortController();
    const after = isSupport(queue) ? cursors.at(-1) : undefined;
    fetchPreviewRequest(user, {view: "list", queue, page, after}, controller.signal)
      .then(data => {
        if (data.view !== "list" || controller.signal.aborted) return;
        setResult(data);
        setShowSupport(data.support);
      }).catch(reason => {
        if (!controller.signal.aborted) setError(reason instanceof BodeulApiError
          ? reason.message : "요청 목록을 불러오지 못했습니다.");
      });
    return () => controller.abort();
  }, [user, queue, page, cursors]);

  function load(next: Query, message = "") {
    setError("");
    setNotice(message);
    setResult(null);
    setSelected(null);
    setQuery({...next, cursors: [...next.cursors]});
  }

  return <section aria-label="요청 검수">
    <div className="flex flex-wrap items-center gap-3 border-b border-slate-200 pb-3">
      <div className="flex flex-1 flex-wrap gap-x-4 gap-y-1" role="group" aria-label="요청 구분">
        {(Object.keys(queues) as Queue[]).filter(key => showSupport || !isSupport(key)).map(key =>
          <button type="button" key={key} aria-pressed={queue === key} onClick={() => load({queue: key, cursors: []})}
            className="min-h-10 border-b-2 border-transparent text-sm font-semibold whitespace-nowrap text-slate-500 hover:text-blue-700 aria-pressed:border-blue-600 aria-pressed:text-blue-700">
            {queues[key]}
          </button>)}
      </div>
      <button type="button" className="icon-button" title="목록 새로고침" aria-label="목록 새로고침"
        onClick={() => load(query)}><Icon name="refresh-cw" /></button>
    </div>
    {notice && <p role="status" className="pt-4 text-sm font-semibold text-emerald-700">{notice}</p>}
    {error ? <div role="alert" className="flex flex-wrap items-center gap-2 py-5 text-sm text-red-700">
      {error}<button type="button" className="secondary-action" onClick={() => load({queue, cursors: []})}>처음부터 다시 조회</button>
    </div> : !result ? <p role="status" className="py-7 text-sm text-slate-500">요청 확인 중</p> : <>
      <div className="flex flex-wrap items-center justify-between gap-2 pt-5">
        <h2 className="text-base font-bold">{queues[queue]}</h2>
        <span className="text-xs text-slate-600">{queue === "WITHDRAWAL" ? "접수 내역 · 계정 유지"
          : queue === "QUALIFICATION" ? "검토 대기 · 가입 심사와 별도" : result.replies ? "최근 접수순" : "최근 접수순 · 읽기 전용"}</span>
      </div>
      {result.omitted && <p role="status" className="py-3 text-sm text-amber-900">
        {result.items.length ? "형식을 확인할 수 없는 문의는 목록에서 제외했습니다."
          : "조회 범위에 표시할 수 없는 문의가 있습니다. 이전 문의의 형식을 확인해 주세요."}
      </p>}
      {!result.items.length && !result.omitted && <p className="py-10 text-center text-sm text-slate-500">표시할 요청이 없습니다.</p>}
      <ul className="divide-y divide-slate-200">
        {result.items.map(item => <li key={item.key + item.kind} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-4 text-sm">
          <div className="min-w-0 flex-1 sm:grid sm:grid-cols-[1fr_1fr_1.25fr] sm:items-center sm:gap-2">
            <div className="font-semibold">{label(item)}</div>
            <div className="text-slate-700">{roles[item.role]} · <span className="font-mono">{item.key.slice(0, 10)}</span></div>
            <time className="text-xs text-slate-600 sm:text-sm" dateTime={item.date}>{date.format(new Date(item.date))}</time>
          </div>
          {queue !== "WITHDRAWAL" && <button type="button" className="secondary-action" onClick={() => setSelected(item)}
            aria-label={label(item) + " " + item.key.slice(0, 10) + " 열기"}>
            {isSupport(queue) ? "문의 열람" : "검토"}<Icon name="chevron-right" /></button>}
        </li>)}
      </ul>
      {(page > 1 || result.more) && <div className="flex items-center justify-center gap-3 border-t border-slate-200 py-3 text-sm">
        <button type="button" className="icon-button" title="이전 페이지" aria-label="이전 페이지" disabled={page === 1}
          onClick={() => load({queue, cursors: cursors.slice(0, -1)})}><Icon name="chevron-left" /></button>
        {page}쪽
        <button type="button" className="icon-button" title="다음 페이지" aria-label="다음 페이지"
          disabled={!result.more || !result.items.length || page === 100000}
          onClick={() => load({queue, cursors: [...cursors, result.items.at(-1)!.key]})}><Icon name="chevron-right" /></button>
      </div>}
    </>}
    {selected && queue !== "WITHDRAWAL" && <RequestInspection user={user} item={selected} queue={queue}
      onClose={() => setSelected(null)} onRefresh={message => load({queue, cursors: []}, message)}/>}
  </section>;
}
