import {
  ALL_METRIC_KEYS,
  flOzToMl,
  GOAL_PRESETS,
  METRIC_LABELS,
  mlToFlOz,
  type GoalMode,
  type MetricKey,
  type UserProfile,
} from "@dishsense/shared";
import { KeyRound, ShieldAlert, SlidersHorizontal, Trash2, Unlink } from "lucide-react";
import { useState } from "react";
import { OAUTH_PROVIDER_REGISTRY } from "../auth/AuthProviderRegistry.js";
import {
  deleteAccountAndWipeData,
  linkSecondaryOAuth,
  saveUserProfile,
  unlinkOAuth,
} from "../lib/dataClient.js";

type SettingsSection = "goals" | "accounts" | "danger";

interface SettingsPageProps {
  profile: UserProfile;
  mode: "demo" | "firebase";
  onRefresh: () => Promise<void>;
}

export function SettingsAndSharesPage({ profile, mode, onRefresh }: SettingsPageProps) {
  const [section, setSection] = useState<SettingsSection>("goals");
  const [draftProfile, setDraftProfile] = useState<UserProfile>(profile);
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [deleting, setDeleting] = useState(false);

  const togglePin = (metric: MetricKey) => {
    setDraftProfile((prev) => {
      const exists = prev.pinnedMetrics.includes(metric);
      if (exists && prev.pinnedMetrics.length <= 1) return prev;
      return {
        ...prev,
        pinnedMetrics: exists
          ? prev.pinnedMetrics.filter((m) => m !== metric)
          : [...prev.pinnedMetrics, metric],
      };
    });
  };

  const handleSaveProfile = async () => {
    setSaving(true);
    await saveUserProfile(draftProfile);
    await onRefresh();
    setStatusMsg("Your goals and display preferences have been saved.");
    setSaving(false);
  };

  const handleDeleteAccount = async () => {
    setDeleting(true);
    setStatusMsg(null);
    try {
      await deleteAccountAndWipeData(deleteConfirmText);
      setDeleteConfirmText("");
      await onRefresh();
      setStatusMsg(
        mode === "demo"
          ? "Preview data reset cleanly."
          : "Your account and all associated data have been permanently deleted.",
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Could not delete account.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-stone-900 dark:text-stone-50">
          Settings
        </h1>
        <p className="mt-1 text-sm text-stone-500 dark:text-stone-400">
          Customize your daily nutrition targets, connected logins, and account preferences.
        </p>
      </div>

      {/* Internal Section Tabs */}
      <div className="inline-flex flex-wrap gap-1 rounded-2xl border border-stone-200 bg-white p-1 shadow-xs dark:border-stone-800 dark:bg-[#1E1B18]">
        {(
          [
            { id: "goals", label: "Nutrition Goals", icon: SlidersHorizontal },
            { id: "accounts", label: "Sign-In Accounts", icon: KeyRound },
            { id: "danger", label: "Account & Data", icon: ShieldAlert },
          ] as const
        ).map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => {
              setSection(id);
              setStatusMsg(null);
            }}
            className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold transition-all ${
              section === id
                ? "bg-teal-700 text-white shadow-xs dark:bg-teal-600"
                : "text-stone-600 hover:bg-stone-100 hover:text-stone-900 dark:text-stone-300 dark:hover:bg-stone-800"
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {statusMsg && (
        <div className="rounded-2xl border border-teal-200 bg-teal-50 px-4 py-3 text-xs font-medium text-teal-800 dark:border-teal-500/30 dark:bg-teal-950/30 dark:text-teal-200">
          {statusMsg}
        </div>
      )}

      {section === "goals" && (
        <section className="soft-card space-y-6 rounded-3xl border border-stone-200/80 bg-white p-6 dark:border-stone-800 dark:bg-[#1E1B18]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-stone-900 dark:text-stone-50">
                Daily Targets &amp; Units
              </h2>
              <p className="text-xs text-stone-500 dark:text-stone-400">
                Choose a quick preset or customize which rings appear on your Today page.
              </p>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSaveProfile()}
              className="rounded-full bg-teal-700 px-5 py-2 text-xs font-semibold text-white shadow-sm hover:bg-teal-800 disabled:opacity-50 dark:bg-teal-600 dark:hover:bg-teal-500"
            >
              {saving ? "Saving..." : "Save Changes"}
            </button>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            {GOAL_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() =>
                  setDraftProfile((prev) => ({
                    ...prev,
                    pinnedMetrics: [...preset.pinnedMetrics],
                    goals: { ...preset.goals },
                  }))
                }
                className="rounded-2xl border border-stone-200 bg-[#FAF8F5] p-3.5 text-left transition-colors hover:border-teal-500 hover:bg-teal-50/40 dark:border-stone-700 dark:bg-[#24201C] dark:hover:border-teal-500/50"
              >
                <div className="text-xs font-semibold text-stone-900 dark:text-stone-100">
                  {preset.name}
                </div>
                <p className="mt-1 text-[11px] leading-snug text-stone-500 dark:text-stone-400">
                  {preset.description}
                </p>
              </button>
            ))}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <label className="flex items-center justify-between rounded-2xl border border-stone-200 bg-[#FAF8F5] px-4 py-3 text-xs dark:border-stone-800 dark:bg-[#24201C]">
              <span className="font-medium text-stone-700 dark:text-stone-200">Water unit</span>
              <select
                value={draftProfile.unitPrefs.waterUnit}
                onChange={(e) =>
                  setDraftProfile((prev) => ({
                    ...prev,
                    unitPrefs: {
                      ...prev.unitPrefs,
                      waterUnit: e.target.value as "fl_oz" | "ml",
                    },
                  }))
                }
                className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
              >
                <option value="fl_oz">Fluid Ounces (fl oz)</option>
                <option value="ml">Milliliters (mL)</option>
              </select>
            </label>
            <label className="flex items-center justify-between rounded-2xl border border-stone-200 bg-[#FAF8F5] px-4 py-3 text-xs dark:border-stone-800 dark:bg-[#24201C]">
              <span className="font-medium text-stone-700 dark:text-stone-200">
                Salt / sodium display
              </span>
              <select
                value={draftProfile.unitPrefs.sodiumDisplay}
                onChange={(e) =>
                  setDraftProfile((prev) => ({
                    ...prev,
                    unitPrefs: {
                      ...prev.unitPrefs,
                      sodiumDisplay: e.target.value as "sodium_mg" | "salt_g",
                    },
                  }))
                }
                className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
              >
                <option value="sodium_mg">Sodium (mg)</option>
                <option value="salt_g">Salt equivalent (g)</option>
              </select>
            </label>
          </div>

          <div className="divide-y divide-stone-100 rounded-2xl border border-stone-200/80 dark:divide-stone-800 dark:border-stone-800">
            {ALL_METRIC_KEYS.map((metric) => {
              const rule = draftProfile.goals[metric] ?? { mode: "track_only" as GoalMode };
              const pinned = draftProfile.pinnedMetrics.includes(metric);
              return (
                <div
                  key={metric}
                  className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
                >
                  <label className="flex cursor-pointer items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={pinned}
                      onChange={() => togglePin(metric)}
                      className="h-4 w-4 accent-teal-700"
                    />
                    <span className="font-medium text-stone-800 dark:text-stone-100">
                      {METRIC_LABELS[metric].label}
                    </span>
                    <span className="text-stone-400">
                      (
                      {metric === "water_ml" && draftProfile.unitPrefs.waterUnit === "fl_oz"
                        ? "fl oz"
                        : METRIC_LABELS[metric].unit}
                      )
                    </span>
                  </label>
                  <div className="flex items-center gap-2">
                    <select
                      value={rule.mode}
                      onChange={(e) =>
                        setDraftProfile((prev) => ({
                          ...prev,
                          goals: {
                            ...prev.goals,
                            [metric]: { ...rule, mode: e.target.value as GoalMode },
                          },
                        }))
                      }
                      className="rounded-lg border border-stone-200 bg-[#FAF8F5] px-2.5 py-1.5 text-stone-800 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                    >
                      <option value="min_goal">Daily goal (≥)</option>
                      <option value="max_limit">Daily limit (≤)</option>
                      <option value="range">Target range</option>
                      <option value="track_only">Just track</option>
                    </select>
                    {rule.mode !== "track_only" && rule.mode !== "range" && (
                      <input
                        type="number"
                        value={
                          metric === "water_ml" && draftProfile.unitPrefs.waterUnit === "fl_oz"
                            ? Math.round(mlToFlOz(rule.target ?? 0))
                            : (rule.target ?? 0)
                        }
                        onChange={(e) => {
                          const rawVal = Number(e.target.value) || 0;
                          const nextTarget =
                            metric === "water_ml" && draftProfile.unitPrefs.waterUnit === "fl_oz"
                              ? Math.round(flOzToMl(rawVal))
                              : rawVal;
                          setDraftProfile((prev) => ({
                            ...prev,
                            goals: {
                              ...prev.goals,
                              [metric]: { ...rule, target: nextTarget },
                            },
                          }));
                        }}
                        className="w-24 rounded-lg border border-stone-200 bg-[#FAF8F5] px-2.5 py-1.5 tabular-nums text-stone-900 dark:border-stone-700 dark:bg-stone-950 dark:text-white"
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {section === "accounts" && (
        <section className="soft-card space-y-4 rounded-3xl border border-stone-200/80 bg-white p-6 dark:border-stone-800 dark:bg-[#1E1B18]">
          <div>
            <h2 className="text-base font-semibold text-stone-900 dark:text-stone-50">
              Connected Sign-In Methods
            </h2>
            <p className="text-xs text-stone-500 dark:text-stone-400">
              Link more than one sign-in provider to access the same food journal from anywhere.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {OAUTH_PROVIDER_REGISTRY.map((provider) => {
              const connected = profile.linkedProviders.includes(provider.id);
              return (
                <div
                  key={provider.id}
                  className="flex items-center justify-between rounded-2xl border border-stone-200 bg-[#FAF8F5] p-4 text-xs dark:border-stone-800 dark:bg-[#24201C]"
                >
                  <div>
                    <div className="font-semibold text-stone-900 dark:text-stone-100">
                      {provider.label}
                    </div>
                    <div className="mt-0.5 text-[11px] text-stone-500 dark:text-stone-400">
                      {connected
                        ? "Connected"
                        : provider.enabled
                          ? "Available to connect"
                          : "Not enabled on this server"}
                    </div>
                  </div>
                  {connected ? (
                    <button
                      type="button"
                      disabled={profile.linkedProviders.length <= 1}
                      onClick={async () => {
                        await unlinkOAuth(provider.id);
                        await onRefresh();
                      }}
                      className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-stone-700 disabled:opacity-40 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-300"
                    >
                      <Unlink className="h-3 w-3" />
                      Remove
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!provider.enabled && mode === "firebase"}
                      onClick={async () => {
                        await linkSecondaryOAuth(provider.id);
                        await onRefresh();
                      }}
                      className="rounded-xl bg-teal-700 px-3 py-1.5 font-semibold text-white disabled:opacity-40 dark:bg-teal-600"
                    >
                      Connect
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}

      {section === "danger" && (
        <section className="rounded-3xl border border-rose-200 bg-rose-50/70 p-6 space-y-4 dark:border-rose-500/30 dark:bg-rose-950/20">
          <div className="flex items-center gap-2 text-rose-700 dark:text-rose-300">
            <ShieldAlert className="h-5 w-5" />
            <h2 className="text-base font-semibold">Delete Account</h2>
          </div>
          <p className="text-xs leading-relaxed text-stone-700 dark:text-stone-300">
            Permanently removes your account, signs you out, revokes every active Doctor Share
            Link, and deletes all saved meals, water logs, photos, and settings. This cannot be
            undone.
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <input
              type="text"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder='Type "DELETE" to confirm'
              className="w-56 rounded-xl border border-rose-300 bg-white px-3.5 py-2 text-xs text-stone-900 placeholder:text-stone-400 dark:border-rose-500/40 dark:bg-stone-950 dark:text-white"
            />
            <button
              type="button"
              disabled={deleting || deleteConfirmText !== "DELETE"}
              onClick={() => void handleDeleteAccount()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-40"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {deleting ? "Deleting..." : "Delete Account Permanently"}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
