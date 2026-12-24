import { CURRENT_DISCLAIMER_VERSION, DISCLAIMER_SECTIONS } from "@dishsense/shared";
import { ArrowLeft, Moon, ShieldCheck, Sun, Trash2, UtensilsCrossed } from "lucide-react";
import type { ThemeMode } from "../lib/theme.js";

interface PrivacyPolicyPageProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
}

export function PrivacyPolicyPage({ theme, onToggleTheme }: PrivacyPolicyPageProps) {
  return (
    <div className="flex min-h-screen flex-col bg-[#FAF8F5] text-stone-900 dark:bg-[#141210] dark:text-stone-100">
      <header className="border-b border-stone-200/80 bg-white/95 px-4 py-4 backdrop-blur sm:px-6 dark:border-stone-800 dark:bg-[#1A1714]/95">
        <div className="mx-auto flex max-w-3xl items-center justify-between gap-3">
          <a
            href="/"
            className="inline-flex items-center gap-2.5 text-stone-900 dark:text-stone-50"
          >
            <div className="flex h-9 w-9 items-center justify-center rounded-2xl bg-teal-700 text-white shadow-xs dark:bg-teal-600">
              <UtensilsCrossed className="h-4.5 w-4.5" />
            </div>
            <div>
              <div className="text-sm font-bold leading-none">DishSense</div>
              <div className="mt-0.5 text-[11px] text-stone-400">Privacy &amp; Data Deletion</div>
            </div>
          </a>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label="Toggle light or dark mode"
              className="rounded-full border border-stone-200 bg-[#FAF8F5] p-2 text-stone-600 hover:text-stone-900 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300"
            >
              {theme === "light" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
            </button>
            <a
              href="/"
              className="inline-flex items-center gap-1.5 rounded-full bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Open App
            </a>
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-3xl flex-1 space-y-6 px-4 py-8 sm:px-6">
        <div className="soft-card rounded-3xl border border-stone-200 bg-white p-6 sm:p-8 dark:border-stone-800 dark:bg-[#1E1B18]">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300">
              <ShieldCheck className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-2xl font-bold tracking-tight text-stone-900 dark:text-stone-50">
                Privacy Policy
              </h1>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                DishSense Food &amp; Water Journal · Policy Version {CURRENT_DISCLAIMER_VERSION}
              </p>
            </div>
          </div>

          <div className="mt-6 space-y-5 text-sm leading-relaxed text-stone-600 dark:text-stone-300">
            <section className="space-y-1.5">
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-50">
                1. Overview &amp; Personal Wellness Scope
              </h2>
              <p>
                DishSense is an open-source (Apache-2.0) personal food and water journal. It is
                designed for everyday nutrition logging and wellness awareness only — it is not a
                medical device, does not provide medical advice or diagnosis, and is{" "}
                <strong>not HIPAA-compliant</strong>.
              </p>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-50">
                2. Information We Collect
              </h2>
              <ul className="list-disc space-y-1 pl-5">
                <li>
                  <strong>Account Info:</strong> Your Google account email address, display name,
                  and federated sign-in provider identifier used to authenticate your journal.
                </li>
                <li>
                  <strong>Food &amp; Water Logs:</strong> Meal descriptions, restaurant names,
                  scanned food barcodes, calculated nutrition estimates, and water intake entries
                  that you choose to submit.
                </li>
                <li>
                  <strong>Optional Media:</strong> Meal photos and voice memos uploaded when you
                  explicitly capture or attach them. Voice memos are deleted after transcription
                  when configured on the processing worker.
                </li>
                <li>
                  <strong>Preferences &amp; Goals:</strong> Selected daily nutrition targets,
                  effective-dated goal history, units, and disclaimer acknowledgment timestamps
                  (stored in UTC).
                </li>
                <li>
                  <strong>Saved Custom Foods (My Foods):</strong> Product names, serving sizes,
                  barcodes, and nutrition label values you explicitly save for accurate reuse.
                </li>
                <li>
                  <strong>Activity Log (90-Day History):</strong> Meal creation, AI processing
                  summaries, and manual edit history stored privately under your account to help
                  troubleshoot estimates; entries automatically expire after 90 days.
                </li>
              </ul>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-50">
                3. How Your Data Is Used
              </h2>
              <p>
                Your data is used solely to store your personal journal, compute nutrition
                summaries, and display reports you request. DishSense does{" "}
                <strong>not</strong> display ads, sell personal data, or share user health logs
                with data brokers or third-party marketers. Meal analysis runs using the
                instance&apos;s configured local AI worker alongside nutrition lookup sources
                (such as USDA FoodData Central and Open Food Facts).
              </p>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-50">
                4. Sharing, Access Boundaries &amp; Debugging
              </h2>
              <p>
                Your logs are private to your authenticated account by default. Other people —
                including a doctor or nutritionist — can only view your logs through the app if you
                explicitly create a revocable read-only Share Link (hashed server-side with
                SHA3-256).
              </p>
              <p>
                Within the app&apos;s security rules and Admin panel, in-app administrators manage
                enrollment and account moderation without access to other users&apos; meals, water
                logs, photos, or goals. However, <strong>DishSense is not end-to-end encrypted</strong>
                : the instance operator (the Firebase project owner and local AI worker host) has
                backend infrastructure access and{" "}
                <strong>
                  may inspect stored logs, uploaded media, or 90-day activity logs for
                  troubleshooting, debugging, and improving meal-analysis accuracy
                </strong>
                .
              </p>
            </section>

            <section className="space-y-1.5">
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-50">
                5. Security Notice
              </h2>
              <p>
                DishSense transmits data over HTTPS and protects access using Firebase
                Authentication and Security Rules. Because this is open-source, self-hostable
                software operated on a best-effort basis, no absolute security or availability
                guarantee is made. Please do not upload sensitive clinical records beyond what you
                choose to track personally.
              </p>
            </section>

            <section
              id="delete-account"
              className="rounded-2xl border border-rose-200 bg-rose-50/70 p-5 dark:border-rose-500/30 dark:bg-rose-950/20"
            >
              <div className="flex items-center gap-2 text-rose-800 dark:text-rose-200">
                <Trash2 className="h-4 w-4" />
                <h2 className="text-base font-semibold">
                  6. Account &amp; Data Deletion
                </h2>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-rose-950/90 dark:text-rose-100/90">
                You can permanently delete your DishSense account and erase all associated data at
                any time directly from the Android app or the web app:
              </p>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-xs text-rose-950/90 dark:text-rose-100/90">
                <li>
                  Sign in to <a href="/" className="font-semibold underline">DishSense</a> (web or
                  Android app).
                </li>
                <li>
                  Open <strong>Settings → Account &amp; Data → Delete Account</strong> (or{" "}
                  <strong>Settings → Delete Account</strong> on Android).
                </li>
                <li>
                  Type <strong>DELETE</strong> and confirm fresh Google re-authentication.
                </li>
              </ol>
              <p className="mt-2 text-xs leading-relaxed text-rose-950/90 dark:text-rose-100/90">
                Deletion runs immediately and permanently wipes your food entries, water logs,
                saved custom foods, activity logs, uploaded meal photos and audio files, active
                Share Links, account directory record, and Firebase Authentication account. No
                backup copies are retained after deletion completes.
              </p>
            </section>

            <section className="space-y-2 pt-2">
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-50">
                7. Additional Disclaimers
              </h2>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {DISCLAIMER_SECTIONS.map((sec) => (
                  <div
                    key={sec.id}
                    className="rounded-2xl border border-stone-200/80 bg-[#FAF8F5] p-3.5 text-xs dark:border-stone-800 dark:bg-[#24201C]"
                  >
                    <div className="font-semibold text-stone-900 dark:text-amber-200">
                      {sec.title}
                    </div>
                    <p className="mt-0.5 text-stone-500 dark:text-stone-400">{sec.body}</p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
