export function normalizePublicCode(raw: string): string | null {
  // 여섯 자리 코드 자체가 BD로 시작할 수 있으므로 접두사는 길이와 함께 확인한다.
  const match = /^(?:[Bb][Dd]-?)?([A-Za-z0-9]{6})$/.exec(raw.trim());
  return match ? `BD-${match[1].toUpperCase()}` : null;
}
