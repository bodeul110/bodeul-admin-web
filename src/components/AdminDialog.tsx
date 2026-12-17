import {useEffect, useId, useRef, useState, type ReactNode} from "react";
import {Icon} from "./Icon";

export function AdminDialog({title, busy, wide, onClose, children}: {
  title: string;
  busy?: boolean;
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={titleId} onCancel={(event) => {
      event.preventDefault();
      if (!busy) onClose();
    }} className={`m-auto max-h-[92dvh] w-[calc(100%-2rem)] rounded-lg bg-white text-sm text-gray-900 shadow-xl backdrop:bg-gray-950/45 ${wide ? "max-w-6xl" : "max-w-md"}`}>
      <header className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-gray-200 bg-white px-5 py-2">
        <h2 id={titleId} className="break-all text-base font-bold">{title}</h2>
        <button className="icon-button" type="button" title="닫기" aria-label="닫기" disabled={busy} onClick={onClose}>
          <Icon name="x" />
        </button>
      </header>
      {children}
    </dialog>
  );
}

export function AccessReasonDialog({name, onClose, onContinue}: {
  name: string;
  onClose: () => void;
  onContinue: (reason: string) => void;
}) {
  const [reason, setReason] = useState("");
  const value = reason.trim();
  return (
    <AdminDialog title={`${name} · 서류 조회`} onClose={onClose}>
      <form className="p-5" onSubmit={(event) => {
        event.preventDefault();
        if (value.length >= 10 && value.length <= 500) onContinue(value);
      }}>
        <label htmlFor="access-reason" className="font-semibold">민감 서류 조회 사유</label>
        <textarea id="access-reason" data-initial-focus required className="admin-field mt-2 block min-h-28 w-full py-2"
          maxLength={500} value={reason} onChange={(event) => setReason(event.target.value)}
          aria-describedby="reason-help" />
        <div id="reason-help" className="mt-2 flex justify-between gap-2 text-xs text-gray-600">
          <span>감사 기록에 저장됩니다. 최소 10자</span>
          <span className="tabular-nums">{value.length}/500</span>
        </div>
        <div className="mt-6 flex justify-end gap-2">
          <button type="button" className="secondary-action" onClick={onClose}>취소</button>
          <button type="submit" className="primary-action" disabled={value.length < 10}>심사 열기</button>
        </div>
      </form>
    </AdminDialog>
  );
}
