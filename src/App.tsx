import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  getMultiFactorResolver,
  onAuthStateChanged,
  PhoneAuthProvider,
  PhoneMultiFactorGenerator,
  RecaptchaVerifier,
  signInWithEmailAndPassword,
  signOut,
  TotpMultiFactorGenerator,
  type MultiFactorError,
  type MultiFactorInfo,
  type MultiFactorResolver,
  type User as FirebaseUser,
} from "firebase/auth";
import {auth} from "../firebase";
import { adminSessionErrorMessage, resolveAdminSession } from "./adminSession";
import {
  BodeulApiError,
  fetchAdminAccessContext,
  fetchAdminManagerDocument,
  fetchAdminManagerReviews,
  saveAdminManagerReview,
  resolveBodeulApiBaseUrl,
  resolveBodeulDataBackend,
  type AdminDetailRole,
  type AdminPermission,
  type AdminManagerReviewItem,
} from "./bodeulApi";
import { AdminAuthScreen } from "./components/AdminAuthScreen";
import { AdminShell, type ManagerListLoadState, type MenuKey } from "./components/AdminShell";
import { AppointmentPublicCodeSearchPanel } from "./components/AppointmentPublicCodeSearchPanel";
import { AppointmentOperations } from "./components/AppointmentOperations";
import { allOperations, type OperationQuery } from "./appointmentOperations";
import { Icon } from "./components/Icon";
import { AdminSecurityPanel } from "./components/AdminSecurityPanel";
import { HospitalGuideApiPanel } from "./components/HospitalGuideApiPanel";
import { ManagerApprovalList } from "./components/ManagerApprovalList";
import { AccessReasonDialog } from "./components/AdminDialog";
import { documentCount, initialFilter, type ManagerFilter, type ManagerStatus } from "./managerQueue";
import { ManagerReviewModal } from "./components/ManagerReviewModal";
import {MemberDirectory} from "./components/MemberDirectory";
import {PreviewRequestsPanel} from "./components/PreviewRequestsPanel";
import {clientEnv} from "./clientEnv";
import {defaultDirectoryFilter} from "./members";
import {canPreviewManagerDocuments, managerReviewEligibility} from "./managerReviewEligibility";
import { useAdminIdleSession } from "./hooks/useAdminIdleSession";
import { useManagerDocumentPreviews } from "./hooks/useManagerDocumentPreviews";

type ManagerDocumentKey = "license" | "nursingLicense";
type ChecklistStatus = "미확인" | "확인 완료";
type ReviewStatus = "APPROVED" | "REJECTED";
type PreviewStatus = "idle" | "loading" | "ready" | "missing" | "error";

type MfaFactorOption = {
  readonly uid: string;
  readonly factorId: string;
  readonly label: string;
};

type StoredManagerDocumentFile = {
  fullPath: string;
  fileName: string;
  contentType: string;
  uploadedAtLabel: string;
};

type DocumentPreview = StoredManagerDocumentFile & {
  status: PreviewStatus;
  downloadUrl: string;
  message: string;
  evidenceToken: string;
};

type Manager = {
  id: string;
  memberKey: string;
  name: string;
  email: string;
  phone: string;
  date: string;
  joinedAt: number;
  status: ManagerStatus;
  documentSummary: string;
  reviewNote: string;
  submissionRevision: string;
  documentFiles: Partial<Record<ManagerDocumentKey, StoredManagerDocumentFile>>;
};

const INITIAL_DOC_STATUS: Record<ManagerDocumentKey, ChecklistStatus> = {
  license: "미확인",
  nursingLicense: "미확인",
};

const DOCUMENTS: { key: ManagerDocumentKey; label: string; helper: string }[] = [
  { key: "license", label: "요양보호사 자격증", helper: "제출한 요양보호사 자격을 확인합니다." },
  { key: "nursingLicense", label: "간호사 자격증", helper: "제출한 간호사 자격을 확인합니다." },
];
const REQUIRED_DOCUMENT_COUNT = 1;

const DOCUMENT_LABEL_MAP: Record<ManagerDocumentKey, string> = {
  license: "요양보호사 자격증",
  nursingLicense: "간호사 자격증",
};

function createPreview(status: PreviewStatus, overrides: Partial<DocumentPreview> = {}): DocumentPreview {
  return {
    status,
    fileName: "",
    contentType: "",
    downloadUrl: "",
    fullPath: "",
    uploadedAtLabel: "",
    message: "",
    evidenceToken: "",
    ...overrides,
  };
}

function buildPreviewState(status: PreviewStatus): Record<ManagerDocumentKey, DocumentPreview> {
  return {
    license: createPreview(status),
    nursingLicense: createPreview(status),
  };
}

function formatDateTime(rawValue: string): string {
  const date = new Date(rawValue);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("ko-KR");
}

function mapManagerStatus(rawStatus: AdminManagerReviewItem["status"]): ManagerStatus {
  if (rawStatus === "PENDING_REVIEW") {
    return "검토중";
  }
  if (rawStatus === "APPROVED") {
    return "승인됨";
  }
  if (rawStatus === "REJECTED") {
    return "반려";
  }
  return "대기";
}

function toManager(item: AdminManagerReviewItem): Manager {
  const files: Partial<Record<ManagerDocumentKey, StoredManagerDocumentFile>> = {};
  item.availableDocumentKeys.forEach((key) => {
    files[key] = {
      fullPath: `server-mediated:${key}`,
      fileName: DOCUMENT_LABEL_MAP[key],
      contentType: "",
      uploadedAtLabel: "",
    };
  });
  return {
    id: item.id,
    memberKey: item.memberKey,
    name: item.name,
    email: item.maskedEmail,
    phone: item.maskedPhone,
    joinedAt: Date.parse(item.createdAt) || 0,
    date: Date.parse(item.createdAt) ? new Date(item.createdAt).toLocaleDateString("ko-KR") : "",
    status: mapManagerStatus(item.status),
    documentSummary: item.documentSummary,
    reviewNote: item.reviewNote,
    submissionRevision: item.submissionRevision,
    documentFiles: files,
  };
}

function isImageDocument(preview: DocumentPreview): boolean {
  const normalizedType = preview.contentType.toLowerCase();
  if (normalizedType.startsWith("image/")) {
    return true;
  }

  const normalizedName = preview.fileName.toLowerCase();
  return [".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp"].some((suffix) =>
    normalizedName.endsWith(suffix));
}

function disposeDocumentPreview(preview: DocumentPreview): void {
  if (preview.downloadUrl.startsWith("blob:")) {
    URL.revokeObjectURL(preview.downloadUrl);
  }
}

function readFirebaseAuthErrorCode(error: unknown): string {
  if (!error || typeof error !== "object" || !("code" in error)) return "";
  return typeof error.code === "string" ? error.code : "";
}

function toMfaFactorOption(hint: MultiFactorInfo, index: number): MfaFactorOption | null {
  const displayName = hint.displayName?.trim();
  if (hint.factorId === PhoneMultiFactorGenerator.FACTOR_ID) {
    const phoneNumber = "phoneNumber" in hint && typeof hint.phoneNumber === "string"
      ? hint.phoneNumber
      : "등록된 전화번호";
    return {uid: hint.uid, factorId: hint.factorId, label: displayName || `문자 인증 · ${phoneNumber}`};
  }
  if (hint.factorId === TotpMultiFactorGenerator.FACTOR_ID) {
    return {uid: hint.uid, factorId: hint.factorId, label: displayName || `인증 앱 ${index + 1}`};
  }
  return null;
}

async function resolveDocumentPreview(
  user: FirebaseUser,
  manager: Manager,
  documentKey: ManagerDocumentKey,
  reason: string,
): Promise<DocumentPreview> {
  try {
    const document = await fetchAdminManagerDocument(user, manager.id, documentKey, reason);
    return createPreview("ready", {
      downloadUrl: URL.createObjectURL(document.blob),
      fullPath: "관리자 서버 중계",
      fileName: document.fileName,
      contentType: document.contentType,
      uploadedAtLabel: formatDateTime(document.updatedAt),
      evidenceToken: document.evidenceToken,
    });
  } catch (error) {
    return createPreview("error", {
      message: error instanceof Error ? error.message : "원본 문서를 불러오지 못했습니다.",
    });
  }
}

function getUploadedDocumentLabels(manager: Manager): string[] {
  return DOCUMENTS
    .filter((documentInfo) => Boolean(manager.documentFiles[documentInfo.key]?.fullPath))
    .map((documentInfo) => documentInfo.label);
}

function ManagerApproval({
  currentUser, managers, onRefresh, overview, filter, onFilter,
}: {
  currentUser: FirebaseUser;
  managers: Manager[];
  onRefresh: () => Promise<void>;
  overview: boolean;
  filter: ManagerFilter;
  onFilter: (filter: ManagerFilter) => void;
}) {
  const [requestedManager, setRequestedManager] = useState<Manager | null>(null);
  const CHECKED_STATUS: ChecklistStatus = "확인 완료";
  const UNCHECKED_STATUS: ChecklistStatus = "미확인";
  const [selectedManagerId, setSelectedManagerId] = useState("");
  const [activeDoc, setActiveDoc] = useState<ManagerDocumentKey>("license");
  const [docStatus, setDocStatus] = useState<Record<ManagerDocumentKey, ChecklistStatus>>(INITIAL_DOC_STATUS);
  const [rejectReason, setRejectReason] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [documentAccessReason, setDocumentAccessReason] = useState("");

  const selectedManager = useMemo(
    () => managers.find((manager) => manager.id === selectedManagerId) || null,
    [managers, selectedManagerId],
  );
  const documentKeys = useMemo<ManagerDocumentKey[]>(
    () => selectedManager && canPreviewManagerDocuments(selectedManager) && documentAccessReason.length >= 10
      ? DOCUMENTS
        .filter((documentInfo) => Boolean(selectedManager.documentFiles[documentInfo.key]?.fullPath))
        .map((documentInfo) => documentInfo.key)
      : [],
    [selectedManager, documentAccessReason],
  );
  const createIdlePreviewState = useCallback(
    () => buildPreviewState("idle"),
    [],
  );
  const createLoadingPreviewState = useCallback(
    () => buildPreviewState("loading"),
    [],
  );
  const createErrorPreview = useCallback(
    (key: ManagerDocumentKey) => createPreview("error", {
      message: `${DOCUMENT_LABEL_MAP[key]} 미리보기를 불러오지 못했습니다.`,
    }),
    [],
  );
  const loadDocumentPreview = useCallback(
    (manager: Manager, key: ManagerDocumentKey) =>
      resolveDocumentPreview(currentUser, manager, key, documentAccessReason),
    [currentUser, documentAccessReason],
  );
  const getManagerKey = useCallback((manager: Manager) => JSON.stringify([manager.id, manager.submissionRevision]), []);
  const {previews: documentPreviews, clearPreviews} = useManagerDocumentPreviews({
    selectedManager,
    documentKeys,
    getManagerKey,
    createIdleState: createIdlePreviewState,
    createLoadingState: createLoadingPreviewState,
    createErrorPreview,
    resolvePreview: loadDocumentPreview,
    disposePreview: disposeDocumentPreview,
  });

  const statusBadgeClass: Record<ManagerStatus, string> = {
    대기: "bg-gray-100 text-gray-700",
    검토중: "bg-blue-100 text-blue-700",
    승인됨: "bg-green-100 text-green-700",
    반려: "bg-red-100 text-red-700",
  };
  const previewBadgeClass: Record<PreviewStatus, string> = {
    idle: "bg-gray-100 text-gray-500",
    loading: "bg-blue-100 text-blue-700",
    ready: "bg-green-100 text-green-700",
    missing: "bg-amber-100 text-amber-700",
    error: "bg-red-100 text-red-700",
  };
  const previewBadgeLabel: Record<PreviewStatus, string> = {
    idle: "대기",
    loading: "파생본 생성 중",
    ready: "보호 미리보기 준비",
    missing: "파일 없음",
    error: "확인 실패",
  };

  const selectedDocuments = useMemo(
    () => selectedManager
      ? DOCUMENTS.filter((documentInfo) => Boolean(selectedManager.documentFiles[documentInfo.key]?.fullPath))
      : [],
    [selectedManager],
  );
  const allDocsChecked = selectedDocuments.length === REQUIRED_DOCUMENT_COUNT
    && selectedDocuments.every((documentInfo) => docStatus[documentInfo.key] === CHECKED_STATUS);
  const hasDocumentSummary = Boolean(selectedManager?.documentSummary.trim());
  const checkedCount = selectedDocuments
    .filter((documentInfo) => docStatus[documentInfo.key] === CHECKED_STATUS).length;
  const selectedManagerUploadedCount = selectedManager ? documentCount(selectedManager) : 0;
  const selectedManagerMissingCount = Math.max(0, REQUIRED_DOCUMENT_COUNT - selectedManagerUploadedCount);

  function openManagerReview(manager: Manager, accessReason = "") {
    if (isSubmitting) return;
    // 목록에 있는 요약만 볼 때는 증빙을 요청하거나 조회 사유를 수집하지 않는다.
    if (canPreviewManagerDocuments(manager) && documentCount(manager) > 0 &&
        (accessReason.length < 10 || accessReason.length > 500)) {
      setRequestedManager(manager);
      return;
    }
    setRequestedManager(null);
    setDocumentAccessReason(accessReason);
    setSelectedManagerId(manager.id);
    setActiveDoc(
      DOCUMENTS.find((documentInfo) => Boolean(manager.documentFiles[documentInfo.key]?.fullPath))?.key
        || "license",
    );
    setDocStatus(INITIAL_DOC_STATUS);
    setRejectReason(manager.reviewNote || "");
    setIsSubmitting(false);
  }

  function resetModalState() {
    clearPreviews();
    setSelectedManagerId("");
    setActiveDoc("license");
    setDocStatus(INITIAL_DOC_STATUS);
    setRejectReason("");
    setDocumentAccessReason("");
  }

  function closeModal() {
    if (isSubmitting) {
      return;
    }

    resetModalState();
  }

  function handleToggleDocStatus(key: ManagerDocumentKey) {
    setDocStatus((prev) => ({
      ...prev,
      [key]: prev[key] === UNCHECKED_STATUS ? CHECKED_STATUS : UNCHECKED_STATUS,
    }));
  }

  async function saveReview(nextStatus: ReviewStatus) {
    if (!selectedManager || isSubmitting) {
      return;
    }

    const previews = selectedDocuments.map(doc => documentPreviews[doc.key]);
    const eligibility = managerReviewEligibility(selectedManager, previews, allDocsChecked, rejectReason);
    const reason = nextStatus === "APPROVED" ? eligibility.approvalReason : eligibility.rejectionReason;
    if (reason) {
      window.alert(reason);
      return;
    }
    const reviewNote = nextStatus === "REJECTED" ? rejectReason.trim() : "";
    const documentEvidenceTokens = previews.map(preview => preview.evidenceToken);

    const actionLabel = nextStatus === "APPROVED" ? "승인" : "반려";
    const ok = window.confirm(`"${selectedManager.name}" 요청을 ${actionLabel}하시겠습니까?`);
    if (!ok) {
      return;
    }

    setIsSubmitting(true);
    try {
      const saveResult = await saveAdminManagerReview(
        currentUser,
        selectedManager.id,
        nextStatus,
        reviewNote,
        nextStatus === "APPROVED" ? documentEvidenceTokens : [],
        selectedManager.submissionRevision,
      );
      await onRefresh();

      window.alert(
        saveResult.auditState === "PENDING"
          ? `심사 결과는 저장됐지만 감사 기록 재처리가 필요합니다. 작업 번호: ${saveResult.operationId}`
          : nextStatus === "APPROVED"
          ? "매니저 서류를 승인했습니다."
          : "매니저 서류를 반려했습니다.",
      );
      resetModalState();
    } catch (error) {
      window.alert(error instanceof BodeulApiError ? error.message : "심사 결과를 저장하지 못했습니다.");
      if (error instanceof BodeulApiError && error.statusCode === 409) await onRefresh();
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div>
      <ManagerApprovalList
        managers={managers}
        filter={filter}
        onFilter={onFilter}
        overview={overview}
        onOpenManagerReview={manager => openManagerReview(manager)}
        getUploadedDocumentLabels={getUploadedDocumentLabels}
      />
      {requestedManager && (
        <AccessReasonDialog
          name={requestedManager.name}
          onClose={() => setRequestedManager(null)}
          onContinue={(reason) => openManagerReview(requestedManager, reason)}
        />
      )}
      {selectedManager && (
        <ManagerReviewModal
          selectedManager={selectedManager}
          activeDoc={activeDoc}
          setActiveDoc={setActiveDoc}
          docStatus={docStatus}
          rejectReason={rejectReason}
          setRejectReason={setRejectReason}
          isSubmitting={isSubmitting}
          allDocsChecked={allDocsChecked}
          hasDocumentSummary={hasDocumentSummary}
          checkedCount={checkedCount}
          totalDocumentCount={REQUIRED_DOCUMENT_COUNT}
          selectedManagerUploadedCount={selectedManagerUploadedCount}
          selectedManagerMissingCount={selectedManagerMissingCount}
          documentPreviews={documentPreviews}
          documents={selectedDocuments}
          statusBadgeClass={statusBadgeClass}
          previewBadgeClass={previewBadgeClass}
          previewBadgeLabel={previewBadgeLabel}
          documentLabelMap={DOCUMENT_LABEL_MAP}
          onClose={closeModal}
          onToggleDocStatus={handleToggleDocStatus}
          onSaveReview={saveReview}
          isImageDocument={(preview) => isImageDocument(preview as DocumentPreview)}
          watermarkLabel={`보들 관리자 원본 · ${currentUser.uid.slice(0, 8)} · ${selectedManager.id}`}
        />
      )}
    </div>
  );
}

function App() {
  const [currentMenu, setCurrentMenu] = useState<MenuKey>("dashboard");
  const [operationQuery, setOperationQuery] = useState(allOperations);
  const [recent, setRecent] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [detail, setDetail] = useState<{code: string; from: MenuKey} | null>(null);
  const [filter, setFilter] = useState(initialFilter);
  const [memberFilters, setMemberFilters] = useState(() => ({
    people: defaultDirectoryFilter("people"), managers: defaultDirectoryFilter("managers"),
  }));
  const [selectedMemberKey, setSelectedMemberKey] = useState("");
  const [refreshedAt, setRefreshedAt] = useState("");
  const [isSigningIn, setIsSigningIn] = useState(false);
  const [currentAdminUser, setCurrentAdminUser] = useState<FirebaseUser | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [isLoggedIn, setIsLoggedIn] = useState(false);
  const [isCheckingSession, setIsCheckingSession] = useState(true);
  const [authError, setAuthError] = useState("");
  const [mfaResolver, setMfaResolver] = useState<MultiFactorResolver | null>(null);
  const [mfaFactors, setMfaFactors] = useState<readonly MfaFactorOption[]>([]);
  const [selectedMfaFactorUid, setSelectedMfaFactorUid] = useState("");
  const [mfaVerificationCode, setMfaVerificationCode] = useState("");
  const [mfaVerificationId, setMfaVerificationId] = useState("");
  const [isMfaBusy, setIsMfaBusy] = useState(false);
  const [mfaMessage, setMfaMessage] = useState("");
  const recaptchaVerifierRef = useRef<RecaptchaVerifier | null>(null);
  const [adminName, setAdminName] = useState("");
  const [adminRole, setAdminRole] = useState<AdminDetailRole | null>(null);
  const [adminPermissions, setAdminPermissions] = useState<readonly AdminPermission[]>([]);
  const [managerSnapshot, setManagerSnapshot] = useState<Manager[]>([]);
  const [managerLoadError, setManagerLoadError] = useState("");
  const [managerLoadState, setManagerLoadState] = useState<ManagerListLoadState>("idle");
  const managerLoadRequestRef = useRef(0);
  const dataBackend = useMemo(() => resolveBodeulDataBackend(), []);
  const apiBaseUrl = useMemo(() => resolveBodeulApiBaseUrl(), []);

  const resetAdminShellState = useCallback(() => {
    managerLoadRequestRef.current += 1;
    setManagerSnapshot([]);
    setManagerLoadError("");
    setManagerLoadState("idle");
    setFilter(initialFilter);
    setMemberFilters({people: defaultDirectoryFilter("people"), managers: defaultDirectoryFilter("managers")});
    setSelectedMemberKey("");
    setOperationQuery(allOperations);
    setRecent(false);
    setProcessing(false);
    setDetail(null);
    setRefreshedAt("");
    setCurrentMenu("dashboard");
  }, []);

  const resetMfaChallenge = useCallback(() => {
    recaptchaVerifierRef.current?.clear();
    recaptchaVerifierRef.current = null;
    setMfaResolver(null);
    setMfaFactors([]);
    setSelectedMfaFactorUid("");
    setMfaVerificationCode("");
    setMfaVerificationId("");
    setIsMfaBusy(false);
    setMfaMessage("");
  }, []);

  useEffect(() => () => {
    recaptchaVerifierRef.current?.clear();
    recaptchaVerifierRef.current = null;
  }, []);

  const clearAdminSession = useCallback((message = "") => {
    setIsLoggedIn(false);
    setCurrentAdminUser(null);
    setAdminName("");
    setAdminRole(null);
    setAdminPermissions([]);
    resetAdminShellState();
    setAuthError(message);
  }, [resetAdminShellState]);

  useEffect(() => {
    let active = true;

    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (!active) {
        return;
      }

      setIsCheckingSession(true);

      if (!user) {
        clearAdminSession(authError);
        setIsCheckingSession(false);
        return;
      }

      try {
        const session = await resolveAdminSession(user, fetchAdminAccessContext);
        if (!active) {
          return;
        }

        setCurrentAdminUser(user);
        setIsLoggedIn(true);
        setAdminName(session.adminName);
        setAdminRole(session.adminRole);
        setAdminPermissions(session.permissions);
        setAuthError("");
        setManagerLoadError("");
      } catch (error) {
        const code = error instanceof BodeulApiError ? error.code : undefined;
        console.error("관리자 세션 검증 실패:", code || "unknown_error");
        const message = adminSessionErrorMessage(code);
        clearAdminSession(message);
        await signOut(auth).catch(() => undefined);
      } finally {
        if (active) {
          setIsCheckingSession(false);
        }
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [authError, clearAdminSession]);

  const handleIdleLogout = useCallback(() => {
    void signOut(auth)
      .catch((error) => {
        console.error("Admin idle logout failed:", error);
      })
      .finally(() => {
        clearAdminSession("보안을 위해 15분 동안 활동이 없어 자동 로그아웃되었습니다.");
      });
  }, [clearAdminSession]);

  useAdminIdleSession(isLoggedIn, handleIdleLogout);

  const canReviewManagers = adminPermissions.includes("MANAGER_REVIEW");
  const canViewHospitalGuides = adminPermissions.includes("OPERATIONS_READ");
  const canManageRoles = adminPermissions.includes("ROLE_MANAGEMENT");

  const loadManagerReviews = useCallback(async () => {
    if (!currentAdminUser) return;
    const requestId = ++managerLoadRequestRef.current;
    setManagerLoadState("loading");
    setManagerLoadError("");
    try {
      const items = await fetchAdminManagerReviews(currentAdminUser);
      if (requestId !== managerLoadRequestRef.current || auth.currentUser?.uid !== currentAdminUser.uid) return;
      setManagerSnapshot(items.map(toManager));
      setRefreshedAt(new Date().toLocaleTimeString("ko-KR", {hour:"2-digit", minute:"2-digit", second:"2-digit"}));
      setManagerLoadError("");
      setManagerLoadState("ready");
    } catch (error) {
      if (requestId !== managerLoadRequestRef.current || auth.currentUser?.uid !== currentAdminUser.uid) return;
      console.error("매니저 심사 목록 조회 실패:", error instanceof BodeulApiError ? error.code : "unknown_error");
      setManagerSnapshot([]);
      setManagerLoadState("error");
      setManagerLoadError(error instanceof Error
        ? error.message
        : "매니저 심사 목록을 불러오지 못했습니다.");
    }
  }, [currentAdminUser]);

  useEffect(() => {
    if (!isLoggedIn || !canReviewManagers || !currentAdminUser) {
      return;
    }
    const timeoutId = window.setTimeout(() => {
      void loadManagerReviews();
    }, 0);
    return () => window.clearTimeout(timeoutId);
  }, [canReviewManagers, currentAdminUser, isLoggedIn, loadManagerReviews]);

  async function handleLogin(event: React.FormEvent) {
    event.preventDefault();
    if (isSigningIn) return;
    setIsSigningIn(true);
    setAuthError("");

    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      setPassword("");
    } catch (error) {
      if (readFirebaseAuthErrorCode(error) === "auth/multi-factor-auth-required") {
        const resolver = getMultiFactorResolver(auth, error as MultiFactorError);
        const factors = resolver.hints
          .map(toMfaFactorOption)
          .filter((factor): factor is MfaFactorOption => factor !== null);
        setPassword("");
        if (!factors.length) {
          setAuthError("등록된 2차 인증 수단을 이 브라우저에서 처리할 수 없습니다. 운영 담당자에게 문의해 주세요.");
          return;
        }
        setMfaResolver(resolver);
        setMfaFactors(factors);
        setSelectedMfaFactorUid(factors[0].uid);
        setMfaVerificationCode("");
        setMfaVerificationId("");
        setMfaMessage("");
        return;
      }
      console.error("Admin login failed:", error);
      setAuthError("이메일 또는 비밀번호가 올바르지 않습니다.");
    } finally {
      setIsSigningIn(false);
    }
  }

  function handleMfaFactorChange(uid: string) {
    recaptchaVerifierRef.current?.clear();
    recaptchaVerifierRef.current = null;
    setSelectedMfaFactorUid(uid);
    setMfaVerificationCode("");
    setMfaVerificationId("");
    setMfaMessage("");
  }

  async function handleSendMfaCode() {
    const hint = mfaResolver?.hints.find((candidate) => candidate.uid === selectedMfaFactorUid);
    if (!mfaResolver || !hint || hint.factorId !== PhoneMultiFactorGenerator.FACTOR_ID) {
      setMfaMessage("문자 인증 수단을 다시 선택해 주세요.");
      return;
    }
    setIsMfaBusy(true);
    setMfaMessage("");
    try {
      recaptchaVerifierRef.current?.clear();
      const verifier = new RecaptchaVerifier(auth, "admin-mfa-recaptcha", {size: "invisible"});
      recaptchaVerifierRef.current = verifier;
      const verificationId = await new PhoneAuthProvider(auth).verifyPhoneNumber({
        multiFactorHint: hint,
        session: mfaResolver.session,
      }, verifier);
      setMfaVerificationId(verificationId);
    } catch (error) {
      console.error("Admin MFA SMS send failed:", error);
      setMfaMessage("인증 코드를 보내지 못했습니다. 잠시 후 다시 시도해 주세요.");
      setMfaVerificationId("");
    } finally {
      setIsMfaBusy(false);
    }
  }

  async function handleVerifyMfa(event: React.FormEvent) {
    event.preventDefault();
    const hint = mfaResolver?.hints.find((candidate) => candidate.uid === selectedMfaFactorUid);
    if (!mfaResolver || !hint || mfaVerificationCode.length !== 6) {
      setMfaMessage("등록된 인증 수단과 6자리 인증 코드를 확인해 주세요.");
      return;
    }
    setIsMfaBusy(true);
    setMfaMessage("");
    try {
      const assertion = hint.factorId === TotpMultiFactorGenerator.FACTOR_ID
        ? TotpMultiFactorGenerator.assertionForSignIn(hint.uid, mfaVerificationCode)
        : hint.factorId === PhoneMultiFactorGenerator.FACTOR_ID && mfaVerificationId
          ? PhoneMultiFactorGenerator.assertion(
            PhoneAuthProvider.credential(mfaVerificationId, mfaVerificationCode),
          )
          : null;
      if (!assertion) {
        setMfaMessage("선택한 인증 수단의 인증 코드를 먼저 받아 주세요.");
        return;
      }
      await mfaResolver.resolveSignIn(assertion);
      resetMfaChallenge();
      setAuthError("");
    } catch (error) {
      console.error("Admin MFA verification failed:", error);
      setMfaMessage("인증 코드가 올바르지 않거나 만료되었습니다. 다시 확인해 주세요.");
    } finally {
      setIsMfaBusy(false);
    }
  }

  async function handleLogout() {
    try {
      await signOut(auth);
    } catch (error) {
      console.error("Admin logout failed:", error);
    } finally {
      resetMfaChallenge();
      clearAdminSession("");
    }
  }

  if (isCheckingSession || !isLoggedIn || !adminRole) {
    return (
      <AdminAuthScreen
        isCheckingSession={isCheckingSession}
        isSigningIn={isSigningIn}
        email={email}
        password={password}
        authError={authError}
        onEmailChange={setEmail}
        onPasswordChange={setPassword}
        onSubmit={handleLogin}
        mfaChallenge={{
          active: Boolean(mfaResolver),
          factors: mfaFactors,
          selectedFactorUid: selectedMfaFactorUid,
          verificationCode: mfaVerificationCode,
          smsCodeSent: Boolean(mfaVerificationId),
          isBusy: isMfaBusy,
          message: mfaMessage,
        }}
        onMfaFactorChange={handleMfaFactorChange}
        onMfaCodeChange={setMfaVerificationCode}
        onSendMfaCode={() => { void handleSendMfaCode(); }}
        onVerifyMfa={handleVerifyMfa}
        onCancelMfa={() => {
          resetMfaChallenge();
          void signOut(auth);
        }}
      />
    );
  }

  function canLeaveDetail() {
    return !processing || window.confirm("처리 결과가 아직 확인되지 않았습니다. 이동하면 같은 요청으로 재시도할 수 없습니다. 화면을 나가시겠습니까?");
  }

  function navigate(menu: MenuKey) {
    if (!canLeaveDetail()) return;
    if (menu !== detail?.from) setSelectedMemberKey("");
    if (menu === "approval" && filter.memberId) setFilter(initialFilter);
    setProcessing(false);
    setDetail(null);
    setCurrentMenu(menu);
    window.scrollTo(0, 0);
  }

  function openAppointment(code: string) {
    setDetail({code, from: currentMenu});
    setCurrentMenu("appointmentSearch");
    window.scrollTo(0, 0);
  }

  function showOperations(query: OperationQuery) {
    setOperationQuery(query);
    navigate("appointmentSearch");
  }

  const overview = currentMenu === "dashboard";
  const memberGroup = currentMenu === "managers" ? "managers" : "people";
  const operations = canViewHospitalGuides && currentAdminUser && (overview || currentMenu === "appointmentSearch") && (
    detail ? <div className="space-y-3">
      <button type="button" className="inline-flex min-h-10 items-center gap-1 font-semibold text-blue-700"
        onClick={() => navigate(detail.from)}>
        <Icon name="chevron-left" size={16} />{detail.from === "dashboard" ? "대시보드로"
          : detail.from === "members" || detail.from === "managers" ? "회원 정보로" : "목록으로"}
      </button>
      <AppointmentPublicCodeSearchPanel currentUser={currentAdminUser} dataBackend={dataBackend}
        initialCode={detail.code} apiBaseUrl={apiBaseUrl} onProcessing={setProcessing} />
    </div> : dataBackend === "api" ?
      <AppointmentOperations key={currentMenu} user={currentAdminUser} overview={overview}
        recent={recent} onRecent={setRecent}
        query={operationQuery} onList={showOperations} onOpen={openAppointment}
        onRefreshReviews={overview && canReviewManagers ? loadManagerReviews : undefined} />
      : <p className="mb-5" role="status">현재 환경에서는 예약과 동행 목록을 조회할 수 없습니다.</p>
  );

  return (
    <AdminShell
      adminName={adminName}
      adminRole={adminRole}
      canReviewManagers={canReviewManagers}
      canViewHospitalGuides={canViewHospitalGuides}
      canManageRoles={canManageRoles}
      currentMenu={currentMenu}
      managerLoadError={managerLoadError}
      managerLoadState={managerLoadState}
      pendingReviews={managerSnapshot.filter(manager => manager.status === "검토중").length}
      refreshedAt={refreshedAt}
      onRetryManagers={() => { void loadManagerReviews(); }}
      operations={operations}
      viewingDetail={Boolean(detail)}
      onCodeSearch={() => openAppointment("")}
      onMenuChange={navigate}
      onLogout={() => {
        if (canLeaveDetail()) void handleLogout();
      }}
    >
      {currentMenu === "requests" && clientEnv.previewRequestDesk && canReviewManagers && canViewHospitalGuides
        && currentAdminUser && <PreviewRequestsPanel key={currentAdminUser.uid} user={currentAdminUser} />}
      {(currentMenu === "members" || currentMenu === "managers") && canViewHospitalGuides && currentAdminUser &&
        (dataBackend === "api" ?
          <MemberDirectory key={memberGroup} group={memberGroup} user={currentAdminUser}
            filter={memberFilters[memberGroup]} onFilter={value => setMemberFilters(prev => ({...prev, [memberGroup]: value}))}
            selectedKey={selectedMemberKey} onSelect={setSelectedMemberKey} onAppointment={openAppointment}
            reviews={managerSnapshot} reviewState={canReviewManagers ? managerLoadState : undefined}
            onRefreshReviews={loadManagerReviews}
            onReview={id => {
              navigate("approval");
              setFilter({...initialFilter, memberId: id});
            }} />
        : <p role="status">현재 환경에서는 회원 목록을 조회할 수 없습니다.</p>)}
      {(currentMenu === "dashboard" || currentMenu === "approval") && canReviewManagers
        && managerLoadState === "ready" && currentAdminUser && (
        <ManagerApproval
          currentUser={currentAdminUser}
          managers={managerSnapshot}
          onRefresh={loadManagerReviews}
          overview={currentMenu === "dashboard"}
          filter={filter}
          onFilter={(value) => {
            setFilter(value);
            if (currentMenu === "dashboard") {
              setCurrentMenu("approval");
              window.scrollTo(0, 0);
            }
          }}
        />
      )}
      {currentMenu === "hospitalGuides" && canViewHospitalGuides && (
        <HospitalGuideApiPanel
          currentUser={currentAdminUser}
          dataBackend={dataBackend}
          apiBaseUrl={apiBaseUrl}
        />
      )}
      {currentMenu === "security" && canManageRoles && currentAdminUser && (
        <AdminSecurityPanel currentUser={currentAdminUser} />
      )}
    </AdminShell>
  );
}

export default App;
