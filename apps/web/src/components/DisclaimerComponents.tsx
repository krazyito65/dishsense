import {
  CLINICAL_REPORT_DISCLAIMER_TEXT,
  CURRENT_DISCLAIMER_VERSION,
  DISCLAIMER_CHECKBOX_LABEL,
  DISCLAIMER_SECTIONS,
} from "@dishsense/shared";
import { AlertTriangle, ChevronDown, ChevronUp, LogOut, ShieldAlert } from "lucide-react";
import { useState } from "react";

interface DisclaimerConsentGateProps {
  onAccept: () => Promise<void>;
  onSignOut?: () => Promise<void>;
  showSignOut?: boolean;
}

export function DisclaimerConsentGate({
  onAccept,
  onSignOut,
  showSignOut,
}: DisclaimerConsentGateProps) {
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#FAF8F5] px-4 py-10 text-stone-900 dark:bg-[#141210] dark:text-stone-100">
      <div className="soft-card w-full max-w-2xl rounded-3xl border border-stone-200 bg-white p-6 sm:p-8 dark:border-stone-800 dark:bg-[#1E1B18]">
        <div className="flex items-center gap-3.5">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-stone-900 dark:text-stone-50">
              Before you get started
            </h1>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Medical, privacy &amp; security notice · Version {CURRENT_DISCLAIMER_VERSION}
            </p>
          </div>
        </div>

        <div className="mt-6 space-y-3">
          {DISCLAIMER_SECTIONS.map((sec) => (
            <div
              key={sec.id}
              className="rounded-2xl border border-stone-200/80 bg-[#FAF8F5] p-4 text-xs dark:border-stone-800 dark:bg-[#24201C]"
            >
              <div className="font-semibold text-stone-900 dark:text-amber-200">{sec.title}</div>
              <p className="mt-1 leading-relaxed text-stone-600 dark:text-stone-300">{sec.body}</p>
            </div>
          ))}
        </div>

        <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-2xl border border-amber-300/70 bg-amber-50/70 p-4 text-xs text-amber-950 dark:border-amber-500/30 dark:bg-amber-950/20 dark:text-amber-100">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => setChecked(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-teal-700"
          />
          <span className="leading-relaxed">{DISCLAIMER_CHECKBOX_LABEL}</span>
        </label>

        <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
          {showSignOut && onSignOut ? (
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-stone-200 bg-white px-4 py-2.5 text-xs font-medium text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300"
            >
              <LogOut className="h-3.5 w-3.5" />
              Sign Out
            </button>
          ) : (
            <span className="text-[11px] text-stone-500 dark:text-stone-400">
              Your acknowledgment is saved to your profile.
            </span>
          )}
          <button
            type="button"
            disabled={!checked || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onAccept();
              } finally {
                setBusy(false);
              }
            }}
            className="rounded-xl bg-teal-700 px-6 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-40 dark:bg-teal-600 dark:hover:bg-teal-500"
          >
            {busy ? "Saving..." : "Accept & Continue"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function ClinicalReportDisclaimerBanner() {
  return (
    <div className="print-card flex items-start gap-2.5 rounded-2xl border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs leading-relaxed text-amber-950 dark:border-amber-500/30 dark:bg-amber-950/20 dark:text-amber-100 print:border-stone-400 print:bg-stone-100 print:text-stone-900">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400 print:text-stone-700" />
      <p>
        <strong>Notice:</strong> {CLINICAL_REPORT_DISCLAIMER_TEXT}
      </p>
    </div>
  );
}

export function AppDisclaimerFooter() {
  const [expanded, setExpanded] = useState(false);

  return (
    <footer className="no-print border-t border-stone-200/80 bg-[#FAF8F5] px-6 py-4 text-[11px] text-stone-500 dark:border-stone-800 dark:bg-[#141210] dark:text-stone-400">
      <div className="mx-auto max-w-5xl space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span>
            Apache-2.0 · Not medical advice · <strong>Not HIPAA-compliant</strong> · No data
            security guarantee.{" "}
            <a
              href="/privacy"
              className="underline decoration-stone-300 underline-offset-2 hover:text-stone-800 dark:decoration-stone-600 dark:hover:text-stone-200"
            >
              Privacy Policy
            </a>
          </span>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-stone-200 bg-white px-2.5 py-1 text-[11px] font-medium text-stone-600 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300 dark:hover:bg-stone-800"
          >
            {expanded ? "Hide notice" : "Read disclaimer"}
            {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        </div>

        {expanded && (
          <div className="grid gap-2.5 pt-2 sm:grid-cols-2">
            {DISCLAIMER_SECTIONS.map((sec) => (
              <div
                key={sec.id}
                className="rounded-xl border border-stone-200 bg-white p-3 text-[11px] dark:border-stone-800 dark:bg-[#1E1B18]"
              >
                <div className="font-semibold text-stone-800 dark:text-amber-200">{sec.title}</div>
                <p className="mt-0.5 text-stone-500 dark:text-stone-400">{sec.body}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </footer>
  );
}
