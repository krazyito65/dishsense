import { formatLocalDateTime, type ShareLink } from "@dishsense/shared";
import { Check, Copy, ExternalLink, Link2, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { createShareLink, revokeShareLink } from "../lib/dataClient.js";

interface DoctorSharePageProps {
  shareLinks: ShareLink[];
  viewerTimeZone: string;
  onRefresh: () => Promise<void>;
  onOpenSharePreview: (url: string) => void;
}

export function DoctorSharePage({
  shareLinks,
  viewerTimeZone,
  onRefresh,
  onOpenSharePreview,
}: DoctorSharePageProps) {
  const [label, setLabel] = useState("");
  const [expiresDays, setExpiresDays] = useState("30");
  const [includePhotos, setIncludePhotos] = useState(false);
  const [busy, setBusy] = useState(false);
  const [newUrl, setNewUrl] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCreate = async () => {
    setBusy(true);
    try {
      const days = Number(expiresDays);
      const expiresAtUtc =
        days > 0 ? new Date(Date.now() + days * 86400 * 1000).toISOString() : undefined;
      const { rawUrl } = await createShareLink({
        label: label.trim() || "Doctor Visit",
        includePhotos,
        expiresAtUtc,
      });
      setNewUrl(rawUrl);
      setLabel("");
      await onRefresh();
    } finally {
      setBusy(false);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-stone-900 dark:text-stone-50">
          Share
        </h1>
        <p className="mt-1 text-sm text-stone-500 dark:text-stone-400">
          Create private, read-only links for anyone you choose (such as a doctor, dietitian, or
          family member)—no account required on their end. Viewers can inspect all tracked
          nutrition metrics and granular daily or meal-by-meal breakdowns, and you can revoke any
          link in one click.
        </p>
      </div>

      {/* Create Link Card */}
      <section className="soft-card min-w-0 rounded-3xl border border-stone-200/80 bg-white p-4 sm:p-6 dark:border-stone-800 dark:bg-[#1E1B18]">
        <div className="flex items-center gap-2 text-stone-900 dark:text-stone-50">
          <Link2 className="h-4 w-4 text-teal-700 dark:text-teal-400" />
          <h2 className="text-base font-semibold">Create a new share link</h2>
        </div>

        <div className="mt-4 grid gap-3 sm:grid-cols-12">
          <input
            type="text"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder='Who is this for? (e.g. "Dr. Patel — Checkup")'
            className="w-full min-w-0 rounded-xl border border-stone-200 bg-[#FAF8F5] px-4 py-2.5 text-sm text-stone-900 placeholder:text-stone-400 focus:border-teal-600 focus:outline-none sm:col-span-6 dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100"
          />
          <select
            value={expiresDays}
            onChange={(e) => setExpiresDays(e.target.value)}
            className="w-full min-w-0 rounded-xl border border-stone-200 bg-[#FAF8F5] px-3 py-2.5 text-sm text-stone-800 sm:col-span-3 dark:border-stone-700 dark:bg-stone-950 dark:text-stone-100"
          >
            <option value="7">Expires in 7 days</option>
            <option value="30">Expires in 30 days</option>
            <option value="90">Expires in 90 days</option>
            <option value="0">No expiration</option>
          </select>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleCreate()}
            className="rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-50 sm:col-span-3 dark:bg-teal-600 dark:hover:bg-teal-500"
          >
            {busy ? "Creating..." : "Create Link"}
          </button>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          <label className="flex cursor-pointer items-center gap-2 text-xs text-stone-600 dark:text-stone-300">
            <input
              type="checkbox"
              checked={includePhotos}
              onChange={(e) => setIncludePhotos(e.target.checked)}
              className="h-4 w-4 accent-teal-700"
            />
            Include meal photos in this shared view
          </label>
          <span className="inline-flex items-center gap-1 text-[11px] text-stone-400">
            <ShieldCheck className="h-3.5 w-3.5 text-teal-600 dark:text-teal-400" />
            Protected with 256-bit unguessable links
          </span>
        </div>

        {newUrl && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-teal-200 bg-teal-50/70 p-4 dark:border-teal-500/30 dark:bg-teal-950/25">
            <div className="min-w-[200px] flex-1">
              <div className="text-xs font-semibold text-teal-800 dark:text-teal-300">
                Link ready to share
              </div>
              <code className="mt-0.5 block truncate text-xs text-stone-700 dark:text-stone-200">
                {newUrl}
              </code>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => void handleCopy("new", newUrl)}
                className="inline-flex items-center gap-1 rounded-xl border border-teal-300 bg-white px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-50 dark:border-teal-500/40 dark:bg-stone-900 dark:text-teal-200"
              >
                {copiedId === "new" ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedId === "new" ? "Copied" : "Copy"}
              </button>
              <button
                type="button"
                onClick={() => onOpenSharePreview(newUrl)}
                className="inline-flex items-center gap-1 rounded-xl bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Preview
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Existing Links */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-stone-700 dark:text-stone-200">
          Your Share Links ({shareLinks.length})
        </h2>

        {shareLinks.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-stone-300 bg-white/60 p-10 text-center text-sm text-stone-400 dark:border-stone-800 dark:bg-[#1E1B18]/60">
            You haven&apos;t created any share links yet.
          </div>
        ) : (
          <div className="grid gap-3">
            {shareLinks.map((link) => {
              const revoked = Boolean(link.revokedAtUtc);
              return (
                <div
                  key={link.id}
                  className="soft-card flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-stone-200/80 bg-white p-4 dark:border-stone-800 dark:bg-[#1E1B18]"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-stone-900 dark:text-stone-50">
                        {link.label}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          revoked
                            ? "bg-rose-50 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300"
                            : "bg-teal-50 text-teal-700 dark:bg-teal-500/15 dark:text-teal-300"
                        }`}
                      >
                        {revoked ? "Revoked" : "Active"}
                      </span>
                    </div>
                    <p className="text-xs text-stone-500 dark:text-stone-400">
                      Viewed {link.accessCount} {link.accessCount === 1 ? "time" : "times"} · Last
                      opened:{" "}
                      {link.lastAccessedAtUtc
                        ? formatLocalDateTime(link.lastAccessedAtUtc, viewerTimeZone)
                        : "Never"}{" "}
                      · {link.includePhotos ? "Photos included" : "Photos hidden"}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {link.shareUrl && !revoked && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleCopy(link.id, link.shareUrl!)}
                          className="inline-flex items-center gap-1 rounded-xl border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-50 dark:border-stone-700 dark:bg-stone-900 dark:text-stone-200"
                        >
                          {copiedId === link.id ? (
                            <Check className="h-3.5 w-3.5 text-teal-600" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                          {copiedId === link.id ? "Copied" : "Copy URL"}
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenSharePreview(link.shareUrl!)}
                          className="rounded-xl border border-stone-200 bg-[#FAF8F5] px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100 dark:border-stone-700 dark:bg-stone-800 dark:text-stone-200"
                        >
                          Preview
                        </button>
                      </>
                    )}
                    {!revoked && (
                      <button
                        type="button"
                        onClick={async () => {
                          await revokeShareLink(link.id);
                          await onRefresh();
                        }}
                        className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-500/40 dark:bg-rose-500/10 dark:text-rose-300"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
