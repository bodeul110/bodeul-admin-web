import type { NextConfig } from "next";

function publicEnv(nextName: string, legacyName: string, fallback = ""): string {
  return process.env[nextName]?.trim()
    || process.env[legacyName]?.trim()
    || fallback;
}

const nextConfig: NextConfig = {
  env: {
    NEXT_PUBLIC_BODEUL_DEPLOYMENT_ENV: process.env.VERCEL_ENV?.trim() || "",
    NEXT_PUBLIC_BODEUL_REQUEST_DESK: process.env.VERCEL === "1" && process.env.VERCEL_ENV === "preview"
      && process.env.VERCEL_GIT_COMMIT_REF === "dev" ? "true" : "false",
    NEXT_PUBLIC_FIREBASE_API_KEY: publicEnv("NEXT_PUBLIC_FIREBASE_API_KEY", "VITE_FIREBASE_API_KEY"),
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: publicEnv("NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN", "VITE_FIREBASE_AUTH_DOMAIN"),
    NEXT_PUBLIC_FIREBASE_PROJECT_ID: publicEnv("NEXT_PUBLIC_FIREBASE_PROJECT_ID", "VITE_FIREBASE_PROJECT_ID"),
    NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: publicEnv("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET", "VITE_FIREBASE_STORAGE_BUCKET"),
    NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: publicEnv(
      "NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID",
      "VITE_FIREBASE_MESSAGING_SENDER_ID",
    ),
    NEXT_PUBLIC_FIREBASE_APP_ID: publicEnv("NEXT_PUBLIC_FIREBASE_APP_ID", "VITE_FIREBASE_APP_ID"),
    NEXT_PUBLIC_FIREBASE_APPCHECK_ENABLED: publicEnv(
      "NEXT_PUBLIC_FIREBASE_APPCHECK_ENABLED",
      "VITE_FIREBASE_APPCHECK_ENABLED",
      "false",
    ),
    NEXT_PUBLIC_FIREBASE_APPCHECK_SITE_KEY: publicEnv(
      "NEXT_PUBLIC_FIREBASE_APPCHECK_SITE_KEY",
      "VITE_FIREBASE_APPCHECK_SITE_KEY",
    ),
    NEXT_PUBLIC_BODEUL_DATA_BACKEND: process.env.NEXT_PUBLIC_BODEUL_DATA_BACKEND?.trim() || "api",
    NEXT_PUBLIC_BODEUL_API_BASE_URL: process.env.NEXT_PUBLIC_BODEUL_API_BASE_URL?.trim() || "",
  },
  // require(esm)이 비활성인 서버에서도 App Check의 CommonJS·ESM 경계를 번들에서 처리한다.
  transpilePackages: ["firebase-admin", "jwks-rsa", "jose"],
  // Firestore REST는 64비트 정수의 생성자 이름(Long)을 확인하므로 SDK를 압축하지 않는다.
  serverExternalPackages: ["pg", "@google-cloud/firestore"],
};

export default nextConfig;
