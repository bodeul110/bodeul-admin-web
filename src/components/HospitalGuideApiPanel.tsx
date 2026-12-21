import {useEffect, useState} from "react";
import {Icon} from "./Icon";
import type {User as FirebaseUser} from "firebase/auth";

import {
  BodeulApiError,
  fetchAdminHospitalGuides,
  type BodeulDataBackend,
  type HospitalGuideItem,
} from "../bodeulApi";

type HospitalGuideApiPanelProps = {
  readonly currentUser: FirebaseUser | null;
  readonly dataBackend: BodeulDataBackend;
  readonly apiBaseUrl: string;
};

const GUIDE_LIMIT = 50;

export function HospitalGuideApiPanel({
  currentUser,
  dataBackend,
  apiBaseUrl,
}: HospitalGuideApiPanelProps) {
  const [items, setItems] = useState<readonly HospitalGuideItem[]>([]);
  const [query, setQuery] = useState("");
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!currentUser || dataBackend !== "api") return;
    let active = true;
    void fetchAdminHospitalGuides(currentUser, {baseUrl: apiBaseUrl, limit: GUIDE_LIMIT})
      .then((payload) => { if (active) setItems(payload.items); })
      .catch((failure: unknown) => {
        if (!active) return;
        setItems([]);
        setError(failure instanceof BodeulApiError ? failure.message : "병원 가이드를 불러오지 못했습니다.");
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [apiBaseUrl, currentUser, dataBackend, revision]);

  if (!currentUser || dataBackend !== "api") {
    return <p role="status">현재 환경에서는 병원 가이드를 조회할 수 없습니다.</p>;
  }
  const keyword = query.trim().toLowerCase();
  const filtered = items.filter((item) =>
    `${item.hospitalName} ${item.departmentName}`.toLowerCase().includes(keyword));
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 max-w-md flex-1">
          <Icon name="search" className="absolute top-3 left-3 text-gray-500" size={16} />
          <input type="search" aria-label="병원명 또는 진료과 검색" autoComplete="off"
            className="admin-field block w-full pl-9" placeholder="병원명 또는 진료과 검색"
            value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <button type="button" aria-label="병원 가이드 새로고침" title="병원 가이드 새로고침"
          disabled={loading} className="icon-button border border-gray-200 bg-white"
          onClick={() => { setError(""); setLoading(true); setRevision(revision + 1); }}>
          <Icon name="refresh-cw" size={16} className={loading ? "motion-safe:animate-spin" : ""} />
        </button>
      </div>
      {loading ? <p role="status">가이드를 불러오는 중입니다.</p> :
        error ? <p role="alert" className="text-red-700">{error}</p> : <>
          <p role="status" className="text-gray-600">
            조회한 {items.length}건 중 <strong className="text-gray-900">{filtered.length}건</strong> · 최대 {GUIDE_LIMIT}건 기준
          </p>
          {!filtered.length && <p className="border-y border-gray-200 py-12 text-center text-gray-600">
            {items.length ? "조건에 맞는 병원 가이드가 없습니다." : "등록된 병원 가이드가 없습니다."}
          </p>}
          {filtered.length > 0 && <div className="divide-y divide-gray-200 rounded-lg border border-gray-200 bg-white">
            {filtered.map(item => (
              <details key={item.id} className="group">
                <summary className="flex list-none items-center gap-3 px-4 py-4 hover:bg-gray-50">
                  <Icon name="chevron-right" className="text-gray-500 group-open:rotate-90" />
                  <div className="grid min-w-0 flex-1 gap-1 sm:grid-cols-2">
                    <span className="font-semibold">{item.hospitalName}</span>
                    <span className="text-gray-600">{item.departmentName}</span>
                  </div>
                  <span className="shrink-0 text-blue-700">{item.steps.length}단계</span>
                  <span className="hidden text-xs text-gray-600 lg:inline">갱신 {formatApiDateTime(item.updatedAt)}</span>
                </summary>
                <div className="bg-gray-50 px-6 py-4">
                  {item.steps.length ? <ol className="ml-5 list-decimal space-y-2 marker:text-gray-500">
                    {item.steps.map((step, index) => <li key={index}>{readStepTitle(step) || "제목 없음"}</li>)}
                  </ol> : <p>등록된 단계가 없습니다.</p>}
                  <p className="mt-4 text-xs text-gray-600">
                    <span className="mr-3 lg:hidden">갱신 {formatApiDateTime(item.updatedAt)}</span>가이드 ID: {item.id}
                  </p>
                </div>
              </details>
            ))}
          </div>}
        </>}
      <details className="text-xs text-gray-600">
        <summary className="w-fit py-2">조회 환경</summary>
        <p>{apiBaseUrl ? `외부 API · ${apiBaseUrl}` : "Next.js 동일 출처"} · PostgreSQL</p>
      </details>
    </div>
  );
}

function readStepTitle(step: unknown): string {
  if (!step || typeof step !== "object" || Array.isArray(step)) {
    return "";
  }

  const maybeTitle = (step as {readonly title?: unknown}).title;
  return typeof maybeTitle === "string" ? maybeTitle.trim() : "";
}

function formatApiDateTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value || "-";
  }

  return date.toLocaleString("ko-KR");
}
