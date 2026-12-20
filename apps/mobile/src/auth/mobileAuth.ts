import { getMobileApiBaseUrl, getMobileFirebaseServices, isMobileFirebaseConfigured } from "../lib/firebaseMobile";
export { MOBILE_OAUTH_PROVIDERS, type MobileOAuthDescriptor } from "./providers";

export async function requestMobileAccountDeletion(confirmationText: string): Promise<void> {
  if (confirmationText !== "DELETE") {
    throw new Error('Type "DELETE" exactly to confirm permanent account deletion.');
  }
  if (!isMobileFirebaseConfigured()) {
    return;
  }
  const { auth } = getMobileFirebaseServices();
  const user = auth.currentUser;
  if (!user) throw new Error("Not signed in.");
  const idToken = await user.getIdToken(true);
  const resp = await fetch(`${getMobileApiBaseUrl()}/api/account/delete`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ confirmationText }),
  });
  if (!resp.ok) {
    const err = (await resp.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error ?? `Account deletion failed (${resp.status}).`);
  }
  await auth.signOut();
}
