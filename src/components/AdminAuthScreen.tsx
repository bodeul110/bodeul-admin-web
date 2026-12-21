import {useState, type FormEvent, type ReactNode} from "react";
import {Icon} from "./Icon";
import {AdminEnvironmentBanner} from "./AdminEnvironmentBanner";

function AdminAuthLayout({children}: {children: ReactNode}) {
  return (
    <div className="flex min-h-dvh flex-col bg-gray-50 font-sans text-sm antialiased">
      <AdminEnvironmentBanner />
      <main className="flex flex-1 items-center justify-center px-4 py-6">{children}</main>
    </div>
  );
}

type AdminAuthScreenProps = {
  isCheckingSession: boolean;
  isSigningIn: boolean;
  email: string;
  password: string;
  authError: string;
  onEmailChange: (value: string) => void;
  onPasswordChange: (value: string) => void;
  onSubmit: (event: FormEvent) => void;
  mfaChallenge: {
    active: boolean;
    factors: readonly {uid: string; label: string; factorId: string}[];
    selectedFactorUid: string;
    verificationCode: string;
    smsCodeSent: boolean;
    isBusy: boolean;
    message: string;
  };
  onMfaFactorChange: (uid: string) => void;
  onMfaCodeChange: (value: string) => void;
  onSendMfaCode: () => void;
  onVerifyMfa: (event: FormEvent) => void;
  onCancelMfa: () => void;
};

export function AdminAuthScreen({
  isCheckingSession,
  isSigningIn,
  email,
  password,
  authError,
  onEmailChange,
  onPasswordChange,
  onSubmit,
  mfaChallenge,
  onMfaFactorChange,
  onMfaCodeChange,
  onSendMfaCode,
  onVerifyMfa,
  onCancelMfa,
}: AdminAuthScreenProps) {
  if (isCheckingSession) {
    return (
      <AdminAuthLayout>
        <div role="status" className="flex items-center gap-3">
          <Icon name="loader-circle" className="text-blue-700 motion-safe:animate-spin" />
          <p className="text-sm font-semibold text-gray-900">관리자 세션 확인 중</p>
        </div>
      </AdminAuthLayout>
    );
  }

  if (mfaChallenge.active) {
    const selectedFactor = mfaChallenge.factors.find(
      (factor) => factor.uid === mfaChallenge.selectedFactorUid,
    );
    const isPhone = selectedFactor?.factorId === "phone";
    return (
      <AdminAuthLayout>
        <div className="w-full max-w-sm rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
          <h1 className="mb-5 flex items-center gap-2 text-xl font-bold"><Icon name="shield-check" size={24} className="text-blue-700" />관리자 2차 인증</h1>
          <form onSubmit={onVerifyMfa} className="space-y-3">
            <div>
              <label htmlFor="mfa-method" className="mb-1.5 block font-medium text-gray-700">인증 수단</label>
              <select id="mfa-method"
                value={mfaChallenge.selectedFactorUid}
                onChange={(event) => onMfaFactorChange(event.target.value)}
                disabled={mfaChallenge.isBusy}
                className="admin-field w-full"
              >
                {mfaChallenge.factors.map((factor) => (
                  <option key={factor.uid} value={factor.uid}>{factor.label}</option>
                ))}
              </select>
            </div>

            {isPhone && (
              <button
                type="button"
                onClick={onSendMfaCode}
                disabled={mfaChallenge.isBusy}
                className="w-full rounded-md border border-blue-600 bg-white py-2 text-sm font-semibold text-blue-700 hover:bg-blue-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {mfaChallenge.smsCodeSent ? "인증 코드 다시 받기" : "인증 코드 받기"}
              </button>
            )}
            <div id="admin-mfa-recaptcha" />

            <div>
              <label htmlFor="mfa-code" className="mb-1.5 block font-medium text-gray-700">6자리 인증 코드</label>
              <input
                type="text"
                id="mfa-code"
                disabled={mfaChallenge.isBusy}
                inputMode="numeric"
                autoComplete="one-time-code"
                value={mfaChallenge.verificationCode}
                onChange={(event) => onMfaCodeChange(event.target.value.replace(/\D/gu, "").slice(0, 6))}
                required
                minLength={6}
                className="admin-field w-full tabular-nums"
                placeholder="000000"
              />
            </div>

            {(mfaChallenge.message || authError) && (
              <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
                {mfaChallenge.message || authError}
              </div>
            )}

            <button
              type="submit"
              disabled={mfaChallenge.isBusy || mfaChallenge.verificationCode.length !== 6 || (isPhone && !mfaChallenge.smsCodeSent)}
              className="primary-action w-full"
            >
              {mfaChallenge.isBusy ? "인증 확인 중" : "2차 인증 완료"}
            </button>
            <button
              type="button"
              onClick={onCancelMfa}
              disabled={mfaChallenge.isBusy}
              className="w-full rounded-md border border-gray-300 bg-white py-2 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60"
            >
              로그인 취소
            </button>
          </form>
        </div>
      </AdminAuthLayout>
    );
  }

  return (
    <AdminAuthLayout>
      <div className="w-full max-w-sm rounded-lg border border-gray-200 bg-white p-6 shadow-sm">
        <div className="mb-6 flex items-center gap-2.5">
          <img src="/bodeul-mark.png" width={44} height={44} alt="" />
          <h1 className="text-xl font-bold text-gray-900">보들 관리자 로그인</h1>
        </div>
        <form onSubmit={onSubmit} className="space-y-4">
          <div>
            <label htmlFor="admin-email" className="mb-1.5 block font-medium text-gray-700">이메일</label>
            <input type="email" id="admin-email" autoComplete="username" value={email}
              onChange={(event) => onEmailChange(event.target.value)}
              disabled={isSigningIn} required className="admin-field w-full" />
          </div>
          <PasswordInput value={password} onChange={onPasswordChange} busy={isSigningIn} />
          {authError && (
            <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">
              {authError}
            </div>
          )}
          <button type="submit" disabled={isSigningIn} className="primary-action w-full">
            {isSigningIn ? "로그인 중" : "로그인"}
          </button>
        </form>
      </div>
    </AdminAuthLayout>
  );
}

function PasswordInput({value, onChange, busy}: {
  value: string; onChange: (value: string) => void; busy: boolean;
}) {
  const [show, setShow] = useState(false);
  const label = show ? "비밀번호 숨기기" : "비밀번호 표시";
  return (
    <div>
      <label htmlFor="admin-password" className="mb-1.5 block font-medium text-gray-700">비밀번호</label>
      <div className="relative">
        <input id="admin-password" type={show ? "text" : "password"} autoComplete="current-password"
          value={value} required disabled={busy} onChange={(event) => onChange(event.target.value)}
          className="admin-field w-full pr-11" />
        <button type="button" className="icon-button absolute right-0 top-0" title={label} aria-label={label}
          disabled={busy} onClick={() => setShow(!show)}>
          <Icon name={show ? "eye-off" : "eye"} />
        </button>
      </div>
    </div>
  );
}
