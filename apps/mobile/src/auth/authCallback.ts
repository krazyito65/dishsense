export interface ParsedMobileAuthCallback {
  idToken?: string;
  accessToken?: string;
}

export function parseMobileAuthCallbackUrl(
  url: string,
  expectedState: string,
): ParsedMobileAuthCallback {
  const hashIdx = url.indexOf("#");
  const queryIdx = url.indexOf("?");
  let rawParams = "";
  if (hashIdx !== -1) {
    rawParams = url.slice(hashIdx + 1);
  } else if (queryIdx !== -1) {
    rawParams = url.slice(queryIdx + 1);
  }
  const params = new URLSearchParams(rawParams);
  const state = params.get("state") ?? "";
  if (!expectedState || state !== expectedState) {
    throw new Error("Sign-in verification failed (state mismatch). Please try again.");
  }
  const idToken = params.get("id_token")?.trim() || undefined;
  const accessToken = params.get("access_token")?.trim() || undefined;
  if (!idToken && !accessToken) {
    throw new Error("Sign-in did not return a valid Google token. Please try again.");
  }
  return { idToken, accessToken };
}
