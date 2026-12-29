import {
  CURRENT_DISCLAIMER_VERSION,
  nowUtcIso,
  type AccountDirectoryEntry,
  type CustomFood,
  type EnrollmentConfig,
  type FoodEntry,
  type UserProfile,
  type WaterLog,
  type WorkerStatus,
} from "@dishsense/shared";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { onAuthStateChanged } from "firebase/auth";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { signInMobileWithGoogle, signOutMobileAccount } from "../auth/mobileAuth";
import { getMobileFirebaseServices, isMobileFirebaseConfigured } from "./firebaseMobile";
import { bootstrapMobileAccount } from "./governance";
import { isApprovedAdmin } from "./governanceRules";
import {
  acceptMobileDisclaimer,
  createSampleMobileJournalData,
  loadMobileJournalData,
  MOBILE_DISCLAIMER_STORAGE_KEY,
  registerMobilePushToken,
} from "./mobileClient";

interface MobileSessionValue {
  mode: "demo" | "firebase";
  loading: boolean;
  signingIn: boolean;
  authError: string | null;
  account: AccountDirectoryEntry | null;
  enrollment: EnrollmentConfig | null;
  profile: UserProfile | null;
  isAdmin: boolean;
  entries: FoodEntry[];
  waterLogs: WaterLog[];
  customFoods: CustomFood[];
  workerStatus: WorkerStatus;
  refresh: () => Promise<void>;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  acceptDisclaimer: () => Promise<void>;
}

const OFFLINE_WORKER: WorkerStatus = {
  hostname: "local-worker",
  platform: "unknown",
  model: "gemma3:12b",
  state: "offline",
  reason: "No worker heartbeat yet",
  lastHeartbeatAtUtc: nowUtcIso(),
};

const MobileSessionContext = createContext<MobileSessionValue>({
  mode: "demo",
  loading: false,
  signingIn: false,
  authError: null,
  account: null,
  enrollment: null,
  profile: null,
  isAdmin: false,
  entries: [],
  waterLogs: [],
  customFoods: [],
  workerStatus: OFFLINE_WORKER,
  refresh: async () => {},
  signIn: async () => {},
  signOut: async () => {},
  acceptDisclaimer: async () => {},
});

export function MobileSessionProvider({ children }: { children: ReactNode }) {
  const configured = isMobileFirebaseConfigured();
  const mode: "demo" | "firebase" = configured ? "firebase" : "demo";

  const [loading, setLoading] = useState(true);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [account, setAccount] = useState<AccountDirectoryEntry | null>(null);
  const [enrollment, setEnrollment] = useState<EnrollmentConfig | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [entries, setEntries] = useState<FoodEntry[]>([]);
  const [waterLogs, setWaterLogs] = useState<WaterLog[]>([]);
  const [customFoods, setCustomFoods] = useState<CustomFood[]>([]);
  const [workerStatus, setWorkerStatus] = useState<WorkerStatus>(OFFLINE_WORKER);

  const refreshSeqRef = useRef(0);
  const pushRegisteredUidRef = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    const seq = ++refreshSeqRef.current;
    try {
      if (!configured) {
        const sample = createSampleMobileJournalData();
        const storedVer = await AsyncStorage.getItem(MOBILE_DISCLAIMER_STORAGE_KEY);
        const now = nowUtcIso();
        if (seq !== refreshSeqRef.current) return;
        setAccount({
          uid: sample.profile.uid,
          displayName: "Demo Owner",
          providers: ["google.com"],
          role: "admin",
          accountStatus: "approved",
          createdAtUtc: sample.profile.createdAtUtc,
          updatedAtUtc: now,
        });
        setEnrollment({ enrollmentMode: "invite_only", updatedAtUtc: now });
        setProfile({
          ...sample.profile,
          ...(storedVer === CURRENT_DISCLAIMER_VERSION
            ? {
                disclaimerAcceptedVersion: CURRENT_DISCLAIMER_VERSION,
                disclaimerAcceptedAtUtc: now,
              }
            : {}),
        });
        setEntries(sample.entries);
        setWaterLogs(sample.waterLogs);
        setCustomFoods(sample.customFoods);
        setWorkerStatus(sample.workerStatus);
        setAuthError(null);
        return;
      }

      const { auth } = getMobileFirebaseServices();
      if (typeof auth.authStateReady === "function") {
        await auth.authStateReady();
      }
      const current = auth.currentUser;
      if (!current) {
        if (seq !== refreshSeqRef.current) return;
        setAccount(null);
        setEnrollment(null);
        setProfile(null);
        setEntries([]);
        setWaterLogs([]);
        setCustomFoods([]);
        setWorkerStatus(OFFLINE_WORKER);
        return;
      }

      const boot = await bootstrapMobileAccount();
      if (seq !== refreshSeqRef.current) return;
      if (!boot) {
        setAccount(null);
        setProfile(null);
        setEntries([]);
        setWaterLogs([]);
        return;
      }

      setAccount(boot.account);
      setEnrollment(boot.enrollment);
      if (boot.account.accountStatus !== "approved") {
        setProfile(null);
        setEntries([]);
        setWaterLogs([]);
        return;
      }

      const data = await loadMobileJournalData(
        current.uid,
        current.displayName ?? undefined,
        current.providerData.map((p) => p.providerId),
      );
      if (seq !== refreshSeqRef.current) return;
      setProfile(data.profile);
      setEntries(data.entries);
      setWaterLogs(data.waterLogs);
      setCustomFoods(data.customFoods);
      setWorkerStatus(data.workerStatus);
      setAuthError(null);

      if (pushRegisteredUidRef.current !== current.uid) {
        pushRegisteredUidRef.current = current.uid;
        void registerMobilePushToken(current.uid);
      }
    } catch (err) {
      if (seq !== refreshSeqRef.current) return;
      setAuthError(err instanceof Error ? err.message : "Could not load your journal.");
    } finally {
      if (seq === refreshSeqRef.current) {
        setLoading(false);
      }
    }
  }, [configured]);

  useEffect(() => {
    void refresh();
    if (!configured) return;
    const { auth } = getMobileFirebaseServices();
    let initialized = false;
    let lastUid: string | null = null;
    return onAuthStateChanged(auth, (user) => {
      const nextUid = user?.uid ?? null;
      if (!initialized) {
        initialized = true;
        lastUid = nextUid;
        return;
      }
      if (nextUid !== lastUid) {
        lastUid = nextUid;
        pushRegisteredUidRef.current = null;
        void refresh();
      }
    });
  }, [configured, refresh]);

  const signIn = useCallback(async () => {
    setSigningIn(true);
    setAuthError(null);
    try {
      const ok = await signInMobileWithGoogle("signin");
      if (ok) {
        await refresh();
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Google sign-in failed.");
    } finally {
      setSigningIn(false);
    }
  }, [refresh]);

  const signOut = useCallback(async () => {
    setAuthError(null);
    pushRegisteredUidRef.current = null;
    await signOutMobileAccount();
    await refresh();
  }, [refresh]);

  const acceptDisclaimer = useCallback(async () => {
    const uid = profile?.uid ?? account?.uid ?? "mobile-preview";
    const patch = await acceptMobileDisclaimer(uid);
    setProfile((prev) => (prev ? { ...prev, ...patch } : prev));
  }, [profile?.uid, account?.uid]);

  const value = useMemo<MobileSessionValue>(
    () => ({
      mode,
      loading,
      signingIn,
      authError,
      account,
      enrollment,
      profile,
      isAdmin: isApprovedAdmin(account),
      entries,
      waterLogs,
      customFoods,
      workerStatus,
      refresh,
      signIn,
      signOut,
      acceptDisclaimer,
    }),
    [
      mode,
      loading,
      signingIn,
      authError,
      account,
      enrollment,
      profile,
      entries,
      waterLogs,
      customFoods,
      workerStatus,
      refresh,
      signIn,
      signOut,
      acceptDisclaimer,
    ],
  );

  return (
    <MobileSessionContext.Provider value={value}>{children}</MobileSessionContext.Provider>
  );
}

export function useMobileSession(): MobileSessionValue {
  return useContext(MobileSessionContext);
}
