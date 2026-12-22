import { getViewerTimeZone } from "@dishsense/shared";
import { ArrowLeft, Eye, Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { fetchSharedLogData, type SharedPortalPayload } from "../lib/dataClient.js";
import type { ThemeMode } from "../lib/theme.js";
import { AnalyticsAndDoctorReportPage } from "./AnalyticsAndDoctorReportPage.js";

interface SharedDoctorViewPageProps {
  token: string;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onExit?: () => void;
}

export function SharedDoctorViewPage({
  token,
  theme,
  onToggleTheme,
  onExit,
}: SharedDoctorViewPageProps) {
  const [payload, setPayload] = useState<SharedPortalPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [usePatientTz, setUsePatientTz] = useState(true);
  const viewerTz = getViewerTimeZone();

  useEffect(() => {
    let active = true;
    setError(null);
    fetchSharedLogData(token)
      .then((data) => {
        if (active) setPayload(data);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : "Share link unavailable.");
      });
    return () => {
      active = false;
    };
  }, [token]);

  if (error) {
    return (
      <div className="mx-auto max-w-md rounded-3xl border border-stone-200 bg-white p-8 text-center shadow-sm dark:border-stone-800 dark:bg-[#1E1B18]">
        <h1 className="text-xl font-bold text-stone-900 dark:text-white">Share Link Unavailable</h1>
        <p className="mt-2 text-sm text-stone-500 dark:text-stone-400">
          This read-only link has been revoked, expired, or is invalid.
        </p>
        {onExit && (
          <button
            type="button"
            onClick={onExit}
            className="mt-6 rounded-full bg-teal-700 px-5 py-2 text-xs font-semibold text-white hover:bg-teal-800"
          >
            Back to DishSense
          </button>
        )}
      </div>
    );
  }

  if (!payload) {
    return (
      <div className="py-20 text-center text-sm text-stone-500 dark:text-stone-400">
        Loading shared nutrition report...
      </div>
    );
  }

  const activeTz = usePatientTz ? payload.profile.recordedTimezone : viewerTz;

  return (
    <div className="space-y-5">
      <div className="no-print flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-teal-200 bg-teal-50/70 px-4 py-3 text-xs dark:border-teal-500/30 dark:bg-teal-950/25">
        <div className="flex flex-wrap items-center gap-2 text-teal-900 dark:text-teal-200">
          <Eye className="h-4 w-4 shrink-0" />
          <span>
            Read-only shared report: <strong>{payload.label}</strong>
          </span>
          <span className="rounded-full border border-teal-300/80 bg-white/80 px-2 py-0.5 text-[10px] font-semibold text-teal-800 dark:border-teal-500/40 dark:bg-stone-900 dark:text-teal-200">
            {payload.includePhotos ? "Photos included" : "Photos hidden"}
          </span>
          {(payload.allowedDateFromUtc || payload.allowedDateToUtc) && (
            <span className="rounded-full border border-amber-300/80 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:border-amber-500/40 dark:bg-amber-950/40 dark:text-amber-200">
              Restricted date range
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setUsePatientTz((v) => !v)}
            className="rounded-full border border-teal-300 bg-white px-3 py-1 font-medium text-teal-800 hover:bg-teal-50 dark:border-teal-500/40 dark:bg-stone-900 dark:text-teal-200"
          >
            {usePatientTz ? `Patient time (${activeTz})` : `My local time (${activeTz})`}
          </button>
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Toggle theme"
            className="rounded-full border border-teal-300 bg-white p-1.5 text-teal-800 dark:border-teal-500/40 dark:bg-stone-900 dark:text-teal-200"
          >
            {theme === "light" ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
          </button>
          {onExit && (
            <button
              type="button"
              onClick={onExit}
              className="inline-flex items-center gap-1 rounded-full border border-stone-200 bg-white px-3 py-1 font-medium text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
            >
              <ArrowLeft className="h-3 w-3" />
              Back
            </button>
          )}
        </div>
      </div>

      <AnalyticsAndDoctorReportPage
        entries={payload.entries}
        waterLogs={payload.waterLogs}
        pinnedMetrics={payload.profile.pinnedMetrics}
        goals={payload.profile.goals}
        goalHistory={payload.profile.goalHistory}
        unitPrefs={payload.profile.unitPrefs}
        timeZone={activeTz}
        theme={theme}
        heading={payload.label}
        isSharedView
        includePhotos={payload.includePhotos}
        allowedDateFromUtc={payload.allowedDateFromUtc}
        allowedDateToUtc={payload.allowedDateToUtc}
      />
    </div>
  );
}
