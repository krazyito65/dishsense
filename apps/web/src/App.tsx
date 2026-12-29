import {
  getViewerTimeZone,
  hasAcceptedCurrentDisclaimer,
  todayLocalDayKey,
  type AiBackendConfig,
} from "@dishsense/shared";
import {
  BarChart3,
  Clock,
  Home,
  LogOut,
  Moon,
  RefreshCw,
  Settings,
  Share2,
  Shield,
  ShieldBan,
  Sun,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { OAUTH_PROVIDER_REGISTRY } from "./auth/AuthProviderRegistry.js";
import {
  AppDisclaimerFooter,
  DisclaimerConsentGate,
} from "./components/DisclaimerComponents.js";
import {
  loadCurrentSnapshot,
  acceptCurrentDisclaimer,
  setDemoPreviewPersona,
  signInWithOAuth,
  signOutAccount,
  subscribeAuth,
  type AppSnapshot,
  type DemoPreviewPersona,
} from "./lib/dataClient.js";
import {
  formatAuthError,
  hasFirebaseEnvConfig,
  isDevDemoOverrideActive,
  setDevDemoOverride,
} from "./lib/firebase.js";
import { applyTheme, getStoredTheme, toggleTheme, type ThemeMode } from "./lib/theme.js";
import { AdminPage } from "./pages/AdminPage.js";
import { AnalyticsAndDoctorReportPage } from "./pages/AnalyticsAndDoctorReportPage.js";
import { DashboardPage } from "./pages/DashboardPage.js";
import { DoctorSharePage } from "./pages/DoctorSharePage.js";
import { MobileAuthBridgePage } from "./pages/MobileAuthBridgePage.js";
import { PrivacyPolicyPage } from "./pages/PrivacyPolicyPage.js";
import { SettingsAndSharesPage } from "./pages/SettingsAndSharesPage.js";
import { SharedDoctorViewPage } from "./pages/SharedDoctorViewPage.js";

type TabKey = "today" | "analytics" | "share" | "settings" | "admin";

function readInitialShareToken(): string | null {
  if (typeof window === "undefined") return null;
  const match = /^\/share\/([^/?#]+)/.exec(window.location.pathname);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

function isMobileAuthRoute(): boolean {
  if (typeof window === "undefined") return false;
  return window.location.pathname.replace(/\/+$/, "") === "/mobile-auth";
}

function isPrivacyRoute(): boolean {
  if (typeof window === "undefined") return false;
  return window.location.pathname.replace(/\/+$/, "") === "/privacy";
}

function friendlyGeminiModelName(model: AiBackendConfig["geminiModel"]): string {
  switch (model) {
    case "gemini-helium":
      return "Gemini Helium";
    case "gemini-4-neon":
      return "Gemini 4 Neon";
    case "gemini-2.5-flash":
      return "Gemini 2.5 Flash";
  }
}

function friendlySyncStatus(
  state: string,
  aiBackend?: AiBackendConfig,
): { label: string; dotClass: string } {
  if (aiBackend?.mode === "cloud_gemini") {
    if (state === "processing") {
      return { label: "Analyzing meal", dotClass: "bg-sky-500 animate-pulse" };
    }
    return {
      label: `Cloud AI · ${friendlyGeminiModelName(aiBackend.geminiModel)}`,
      dotClass: "bg-teal-500",
    };
  }
  switch (state) {
    case "idle_ready":
      return { label: "PC ready", dotClass: "bg-teal-500" };
    case "processing":
      return { label: "Analyzing meal", dotClass: "bg-sky-500 animate-pulse" };
    case "paused_game_active":
      return { label: "Paused while gaming", dotClass: "bg-amber-500" };
    case "paused_user_active":
      return { label: "Syncs when PC is idle", dotClass: "bg-amber-400" };
    default:
      return { label: "PC offline", dotClass: "bg-stone-400" };
  }
}

export function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => getStoredTheme());
  const [shareToken, setShareToken] = useState<string | null>(readInitialShareToken);
  const [tab, setTab] = useState<TabKey>("today");
  const [snapshot, setSnapshot] = useState<AppSnapshot | null>(null);
  const [showDemoMenu, setShowDemoMenu] = useState(false);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const viewerTimeZone = getViewerTimeZone();
  const [selectedDay, setSelectedDay] = useState<string>(() => todayLocalDayKey(viewerTimeZone));
  const refreshSeqRef = useRef(0);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const handleToggleTheme = () => {
    setTheme((curr) => toggleTheme(curr));
  };

  const refresh = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    const next = await loadCurrentSnapshot();
    if (seq === refreshSeqRef.current) {
      setSnapshot(next);
    }
  }, []);

  useEffect(() => {
    void refresh();
    return subscribeAuth(() => {
      void refresh();
    });
  }, [refresh]);

  const openSharePreview = (rawUrl: string) => {
    try {
      const parsed = new URL(rawUrl, window.location.origin);
      const match = /^\/share\/([^/?#]+)/.exec(parsed.pathname);
      if (match?.[1]) {
        window.history.pushState({}, "", parsed.pathname);
        setShareToken(decodeURIComponent(match[1]));
      }
    } catch {
      // ignore invalid URL
    }
  };

  if (isPrivacyRoute()) {
    return (
      <PrivacyPolicyPage theme={theme} onToggleTheme={handleToggleTheme} />
    );
  }

  if (isMobileAuthRoute()) {
    return (
      <MobileAuthBridgePage theme={theme} onToggleTheme={handleToggleTheme} />
    );
  }

  if (shareToken) {
    return (
      <div className="flex min-h-screen flex-col bg-[#FAF8F5] text-stone-900 dark:bg-[#141210] dark:text-stone-100">
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 xl:px-8">
          <SharedDoctorViewPage
            token={shareToken}
            theme={theme}
            onToggleTheme={handleToggleTheme}
            onExit={() => {
              window.history.pushState({}, "", "/");
              setShareToken(null);
            }}
          />
        </main>
        <AppDisclaimerFooter />
      </div>
    );
  }

  if (!snapshot) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#FAF8F5] px-4 text-center dark:bg-[#141210]">
        <img
          src="/logo.png"
          alt="DishSense"
          className="h-12 w-12 rounded-2xl object-cover shadow-xs"
        />
        <h1 className="mt-4 text-lg font-bold tracking-tight text-stone-900 dark:text-stone-50">
          DishSense
        </h1>
        <p className="mt-1.5 animate-pulse text-xs text-stone-500 dark:text-stone-400">
          Opening your journal...
        </p>
      </div>
    );
  }

  // Unauthenticated Sign-In Gate (or Backend Unavailable after Sign-In)
  if (snapshot.mode === "firebase" && !snapshot.user && !snapshot.account) {
    const backendUnavailable = snapshot.authGateError === "BACKEND_UNAVAILABLE";
    const handleOAuthSignIn = async (providerId: string) => {
      setSigningIn(true);
      setAuthError(null);
      try {
        await signInWithOAuth(providerId);
      } catch (err) {
        setAuthError(formatAuthError(err));
      } finally {
        setSigningIn(false);
      }
    };

    return (
      <div className="flex min-h-screen flex-col bg-[#FAF8F5] dark:bg-[#141210]">
        <div className="flex flex-1 flex-col items-center justify-center px-4 py-8 text-center">
          <div className="soft-card w-full max-w-md rounded-3xl border border-stone-200 bg-white p-8 dark:border-stone-800 dark:bg-[#1E1B18]">
            <img
              src="/logo.png"
              alt="DishSense"
              className="mx-auto h-12 w-12 rounded-2xl object-cover shadow-xs"
            />
            <h1 className="mt-4 text-2xl font-bold tracking-tight text-stone-900 dark:text-stone-50">
            DishSense
          </h1>
          <p className="mt-2 text-sm text-stone-500 dark:text-stone-400">
            A calm, everyday food and water journal that understands whole meals.
          </p>

          {backendUnavailable ? (
            <div className="mt-6 space-y-4">
              <div className="rounded-2xl border border-amber-300/80 bg-amber-50 p-4 text-left text-xs leading-relaxed text-amber-950 dark:border-amber-500/30 dark:bg-amber-950/30 dark:text-amber-100">
                <div className="font-semibold">Backend API not reachable</div>
                <p className="mt-1">
                  Google Sign-In succeeded, but <code className="font-mono">/api/auth/bootstrap</code>{" "}
                  could not be reached. Deploy Firebase Functions/Hosting or set{" "}
                  <code className="font-mono">VITE_API_BASE_URL</code> in{" "}
                  <code className="font-mono">apps/web/.env</code>.
                </p>
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={() => void refresh()}
                  className="inline-flex items-center gap-1.5 rounded-full bg-teal-700 px-5 py-2.5 text-xs font-semibold text-white hover:bg-teal-800"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthError(null);
                    void signOutAccount();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 px-4 py-2.5 text-xs font-medium text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:text-stone-200 dark:hover:bg-stone-800"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign Out
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-6 space-y-2.5">
              {authError && (
                <div
                  role="alert"
                  className="mb-3 rounded-2xl border border-rose-200 bg-rose-50 p-3.5 text-left text-xs leading-relaxed text-rose-900 dark:border-rose-500/30 dark:bg-rose-950/30 dark:text-rose-100"
                >
                  {authError}
                </div>
              )}
              {OAUTH_PROVIDER_REGISTRY.filter((p) => p.enabled).map((provider) => (
                <button
                  key={provider.id}
                  type="button"
                  disabled={signingIn}
                  onClick={() => void handleOAuthSignIn(provider.id)}
                  className="w-full rounded-full bg-teal-700 py-3 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-600 dark:hover:bg-teal-500"
                >
                  {signingIn ? "Signing in..." : `Continue with ${provider.label}`}
                </button>
              ))}
            </div>
          )}

          {import.meta.env.DEV && (
            <button
              type="button"
              onClick={() => {
                setAuthError(null);
                setDevDemoOverride(true);
                void refresh();
              }}
              className="mt-4 w-full rounded-full border border-stone-200 bg-[#FAF8F5] py-2.5 text-xs font-medium text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300 dark:hover:bg-stone-800"
            >
              Open interactive sample preview
            </button>
          )}

            <div className="mt-6 flex flex-wrap items-center justify-center gap-3 text-xs text-stone-500 dark:text-stone-400">
              <button
                type="button"
                onClick={handleToggleTheme}
                className="inline-flex items-center gap-1.5 hover:text-stone-800 dark:hover:text-stone-200"
              >
                {theme === "light" ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
                {theme === "light" ? "Switch to Dark" : "Switch to Light"}
              </button>
              <span aria-hidden="true">·</span>
              <a
                href="/privacy"
                className="underline decoration-stone-300 underline-offset-2 hover:text-stone-800 dark:decoration-stone-600 dark:hover:text-stone-200"
              >
                Privacy Policy
              </a>
            </div>
          </div>
        </div>
        <AppDisclaimerFooter />
      </div>
    );
  }

  // Enrollment Approval Gate
  if (snapshot.account?.accountStatus === "pending_approval") {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#FAF8F5] px-4 text-center dark:bg-[#141210]">
        <div className="soft-card w-full max-w-md rounded-3xl border border-stone-200 bg-white p-8 dark:border-stone-800 dark:bg-[#1E1B18]">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-50 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">
            <Clock className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-xl font-bold text-stone-900 dark:text-stone-50">
            Waiting for approval
          </h1>
          <p className="mt-2 text-sm text-stone-500 dark:text-stone-400">
            This DishSense journal is invite-only. An administrator will approve your account
            before you start logging.
          </p>
          <div className="mt-6 flex flex-wrap justify-center gap-2">
            <button
              type="button"
              onClick={() => void refresh()}
              className="inline-flex items-center gap-1.5 rounded-full bg-teal-700 px-5 py-2 text-xs font-semibold text-white hover:bg-teal-800"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Check again
            </button>
            {snapshot.mode === "demo" ? (
              <button
                type="button"
                onClick={() => {
                  setDemoPreviewPersona("admin");
                  void refresh();
                }}
                className="rounded-full border border-stone-200 px-4 py-2 text-xs font-medium text-stone-700 dark:border-stone-700 dark:text-stone-200"
              >
                Back to preview
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void signOutAccount()}
                className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 px-4 py-2 text-xs font-medium text-stone-700 dark:border-stone-700 dark:text-stone-200"
              >
                <LogOut className="h-3.5 w-3.5" />
                Sign Out
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Disabled / Banned Gate
  if (
    snapshot.account?.accountStatus === "disabled" ||
    snapshot.account?.accountStatus === "banned"
  ) {
    const isBanned = snapshot.account.accountStatus === "banned";
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#FAF8F5] px-4 text-center dark:bg-[#141210]">
        <div className="soft-card w-full max-w-md rounded-3xl border border-stone-200 bg-white p-8 dark:border-stone-800 dark:bg-[#1E1B18]">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-rose-50 text-rose-600 dark:bg-rose-500/20 dark:text-rose-300">
            <ShieldBan className="h-6 w-6" />
          </div>
          <h1 className="mt-4 text-xl font-bold text-stone-900 dark:text-stone-50">
            {isBanned ? "Account banned" : "Account disabled"}
          </h1>
          <p className="mt-2 text-sm text-stone-500 dark:text-stone-400">
            {snapshot.account.statusReason ||
              (isBanned
                ? "This account can no longer access DishSense."
                : "This account is currently paused by an administrator.")}
          </p>
          {snapshot.mode === "demo" ? (
            <button
              type="button"
              onClick={() => {
                setDemoPreviewPersona("admin");
                void refresh();
              }}
              className="mt-6 rounded-full bg-teal-700 px-5 py-2 text-xs font-semibold text-white"
            >
              Back to preview
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void signOutAccount()}
              className="mt-6 inline-flex items-center gap-1.5 rounded-full border border-stone-200 px-4 py-2 text-xs text-stone-700 dark:border-stone-700 dark:text-stone-200"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          )}
        </div>
      </div>
    );
  }

  const profile = snapshot.user!;

  if (!hasAcceptedCurrentDisclaimer(profile)) {
    return (
      <DisclaimerConsentGate
        showSignOut={snapshot.mode === "firebase"}
        onSignOut={signOutAccount}
        onAccept={async () => {
          await acceptCurrentDisclaimer();
          await refresh();
        }}
      />
    );
  }

  const isAdmin =
    snapshot.account?.role === "admin" && snapshot.account?.accountStatus === "approved";
  const activeTab: TabKey = tab === "admin" && !isAdmin ? "today" : tab;
  const syncInfo = friendlySyncStatus(snapshot.workerStatus.state, snapshot.aiBackend);
  const isCloudMode = snapshot.aiBackend.mode === "cloud_gemini";

  const navItems: Array<{ id: TabKey; label: string; icon: typeof Home }> = [
    { id: "today", label: "Today", icon: Home },
    { id: "analytics", label: "Reports", icon: BarChart3 },
    { id: "share", label: "Doctor Share", icon: Share2 },
    { id: "settings", label: "Settings", icon: Settings },
    ...(isAdmin ? [{ id: "admin" as const, label: "Admin", icon: Shield }] : []),
  ];

  return (
    <div className="flex min-h-screen min-h-[100dvh] w-full bg-[#FAF8F5] text-stone-900 dark:bg-[#141210] dark:text-stone-100">
      {/* Desktop Left Sidebar */}
      <aside className="no-print sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-stone-200/80 bg-white px-4 py-6 lg:flex dark:border-stone-800 dark:bg-[#1A1714]">
        <div className="flex items-center gap-3 px-2">
          <img
            src="/logo.png"
            alt="DishSense"
            className="h-9 w-9 rounded-2xl object-cover shadow-xs"
          />
          <div>
            <div className="text-base font-bold leading-none tracking-tight text-stone-900 dark:text-stone-50">
              DishSense
            </div>
            <div className="mt-1 text-[11px] text-stone-400">Food &amp; Water Journal</div>
          </div>
        </div>

        <nav className="mt-8 flex-1 space-y-1">
          {navItems.map(({ id, label, icon: Icon }) => {
            const active = activeTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors ${
                  active
                    ? "bg-teal-50 text-teal-800 dark:bg-teal-500/15 dark:text-teal-300"
                    : "text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-400 dark:hover:bg-stone-800/70 dark:hover:text-stone-100"
                }`}
              >
                <Icon className="h-4 w-4" />
                {label}
              </button>
            );
          })}
        </nav>

        <div className="space-y-3 border-t border-stone-200/80 pt-4 dark:border-stone-800">
          {/* Light / Dark Segmented Toggle */}
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-stone-100 p-1 dark:bg-stone-900">
            <button
              type="button"
              onClick={() => setTheme("light")}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition-all ${
                theme === "light"
                  ? "bg-white text-stone-900 shadow-xs"
                  : "text-stone-500 hover:text-stone-800 dark:text-stone-400 dark:hover:text-stone-200"
              }`}
            >
              <Sun className="h-3.5 w-3.5" />
              Light
            </button>
            <button
              type="button"
              onClick={() => setTheme("dark")}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition-all ${
                theme === "dark"
                  ? "bg-[#2A2622] text-stone-50 shadow-xs"
                  : "text-stone-500 hover:text-stone-800 dark:text-stone-400"
              }`}
            >
              <Moon className="h-3.5 w-3.5" />
              Dark
            </button>
          </div>

          {/* Quiet Plain-English Sync Status */}
          <div
            className="flex items-center gap-2 px-2 text-xs text-stone-500 dark:text-stone-400"
            title={snapshot.workerStatus.reason ?? snapshot.workerStatus.state}
          >
            <span className={`h-2 w-2 rounded-full ${syncInfo.dotClass}`} />
            <span>{syncInfo.label}</span>
          </div>

          {/* Subtle Demo Switcher */}
          {snapshot.mode === "demo" && (
            <div className="px-1">
              <button
                type="button"
                onClick={() => setShowDemoMenu((v) => !v)}
                className="w-full rounded-xl border border-stone-200 bg-[#FAF8F5] px-3 py-1.5 text-left text-[11px] font-medium text-stone-500 hover:text-stone-800 dark:border-stone-800 dark:bg-stone-900 dark:text-stone-400"
              >
                Sample preview · Switch view
              </button>
              {showDemoMenu && (
                <div className="mt-1.5 flex flex-col gap-1 rounded-xl border border-stone-200 bg-white p-1.5 shadow-sm dark:border-stone-700 dark:bg-stone-900">
                  {(
                    [
                      { id: "admin", label: "Admin (Approved)" },
                      { id: "member", label: "Member (Approved)" },
                      { id: "pending", label: "Pending approval view" },
                      { id: "disabled", label: "Disabled account view" },
                    ] as const
                  ).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setDemoPreviewPersona(p.id as DemoPreviewPersona);
                        setShowDemoMenu(false);
                        void refresh();
                      }}
                      className="rounded-lg px-2.5 py-1.5 text-left text-[11px] text-stone-700 hover:bg-stone-100 dark:text-stone-200 dark:hover:bg-stone-800"
                    >
                      {p.label}
                    </button>
                  ))}
                  {isDevDemoOverrideActive() && (
                    <button
                      type="button"
                      onClick={() => {
                        setDevDemoOverride(false);
                        setShowDemoMenu(false);
                        void refresh();
                      }}
                      className="mt-0.5 border-t border-stone-200 px-2.5 py-1.5 pt-2 text-left text-[11px] font-medium text-teal-700 hover:bg-stone-100 dark:border-stone-700 dark:text-teal-300 dark:hover:bg-stone-800"
                    >
                      {hasFirebaseEnvConfig() ? "Back to Live Sign-In" : "Exit sample preview"}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {snapshot.mode === "firebase" && (
            <button
              type="button"
              onClick={() => void signOutAccount()}
              className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-stone-500 hover:bg-stone-100 hover:text-stone-800 dark:text-stone-400 dark:hover:bg-stone-800"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Mobile Top Header */}
        <header className="no-print sticky top-0 z-20 flex w-full items-center justify-between border-b border-stone-200/80 bg-white/95 px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur lg:hidden dark:border-stone-800 dark:bg-[#1A1714]/95">
          <div className="flex items-center gap-2">
            <img
              src="/logo.png"
              alt="DishSense"
              className="h-8 w-8 rounded-xl object-cover shadow-xs"
            />
            <span className="text-sm font-bold text-stone-900 dark:text-stone-50">DishSense</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label="Toggle light or dark mode"
              className="rounded-full border border-stone-200 bg-[#FAF8F5] p-2 text-stone-600 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300"
            >
              {theme === "light" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </button>
          </div>
        </header>

        <main
          className={`mx-auto w-full min-w-0 ${
            activeTab === "today" || activeTab === "analytics"
              ? "max-w-[1680px]"
              : "max-w-5xl"
          } flex-1 px-3.5 py-5 pb-24 sm:px-6 lg:py-8 lg:pb-10 xl:px-8`}
        >
          {activeTab === "today" && (
            <DashboardPage
              profile={profile}
              isAdmin={isAdmin}
              isCloudMode={isCloudMode}
              entries={snapshot.entries}
              waterLogs={snapshot.waterLogs}
              customFoods={snapshot.customFoods}
              viewerTimeZone={viewerTimeZone}
              selectedDay={selectedDay}
              onSelectDay={setSelectedDay}
              onRefresh={refresh}
            />
          )}
          {activeTab === "analytics" && (
            <AnalyticsAndDoctorReportPage
              entries={snapshot.entries}
              waterLogs={snapshot.waterLogs}
              pinnedMetrics={profile.pinnedMetrics}
              goals={profile.goals}
              goalHistory={profile.goalHistory}
              unitPrefs={profile.unitPrefs}
              timeZone={viewerTimeZone}
              theme={theme}
            />
          )}
          {activeTab === "share" && (
            <DoctorSharePage
              shareLinks={snapshot.shareLinks}
              viewerTimeZone={viewerTimeZone}
              onRefresh={refresh}
              onOpenSharePreview={openSharePreview}
            />
          )}
          {activeTab === "settings" && (
            <SettingsAndSharesPage
              profile={profile}
              customFoods={snapshot.customFoods}
              auditLogs={snapshot.auditLogs}
              mode={snapshot.mode}
              onRefresh={refresh}
            />
          )}
          {activeTab === "admin" && isAdmin && (
            <AdminPage
              currentUid={profile.uid}
              viewerTimeZone={viewerTimeZone}
              onRefresh={refresh}
            />
          )}
        </main>

        <div className="pb-16 lg:pb-0">
          <AppDisclaimerFooter />
        </div>
      </div>

      {/* Mobile Bottom Tab Bar */}
      <nav className="no-print fixed inset-x-0 bottom-0 z-20 flex items-center justify-around border-t border-stone-200 bg-white/95 px-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-2 backdrop-blur lg:hidden dark:border-stone-800 dark:bg-[#1A1714]/95">
        {navItems.map(({ id, label, icon: Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`flex flex-col items-center gap-0.5 rounded-xl px-2.5 py-1 text-[10px] font-medium ${
                active
                  ? "text-teal-700 dark:text-teal-300"
                  : "text-stone-500 dark:text-stone-400"
              }`}
            >
              <Icon className="h-4.5 w-4.5" />
              <span>{label === "Doctor Share" ? "Share" : label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
