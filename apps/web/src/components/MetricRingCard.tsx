import {
  evaluateGoalProgress,
  formatSodiumValue,
  formatWaterValue,
  METRIC_LABELS,
  mlToFlOz,
  roundTo,
  sodiumMgToSaltGrams,
  type GoalRule,
  type MetricKey,
  type UnitPrefs,
} from "@dishsense/shared";

interface MetricPalette {
  stroke: string;
  trackLight: string;
  badgeBg: string;
  badgeText: string;
}

function getMetricPalette(metric: MetricKey, status: string): MetricPalette {
  if (status === "over_limit") {
    return {
      stroke: "#E11D48",
      trackLight: "rgba(225, 29, 72, 0.12)",
      badgeBg: "bg-rose-50 dark:bg-rose-500/15",
      badgeText: "text-rose-700 dark:text-rose-300",
    };
  }
  switch (metric) {
    case "protein_g":
      return {
        stroke: "#0D9488",
        trackLight: "rgba(13, 148, 136, 0.14)",
        badgeBg: "bg-teal-50 dark:bg-teal-500/15",
        badgeText: "text-teal-700 dark:text-teal-300",
      };
    case "water_ml":
      return {
        stroke: "#0284C7",
        trackLight: "rgba(2, 132, 199, 0.14)",
        badgeBg: "bg-sky-50 dark:bg-sky-500/15",
        badgeText: "text-sky-700 dark:text-sky-300",
      };
    case "carbs_g":
    case "net_carbs_g":
      return {
        stroke: status === "near_limit" ? "#D97706" : "#B45309",
        trackLight: "rgba(217, 119, 6, 0.14)",
        badgeBg: "bg-amber-50 dark:bg-amber-500/15",
        badgeText: "text-amber-800 dark:text-amber-300",
      };
    case "sodium_mg":
      return {
        stroke: "#EA580C",
        trackLight: "rgba(234, 88, 12, 0.14)",
        badgeBg: "bg-orange-50 dark:bg-orange-500/15",
        badgeText: "text-orange-800 dark:text-orange-300",
      };
    case "calories":
      return {
        stroke: "#0F766E",
        trackLight: "rgba(15, 118, 110, 0.14)",
        badgeBg: "bg-emerald-50 dark:bg-emerald-500/15",
        badgeText: "text-emerald-700 dark:text-emerald-300",
      };
    case "fat_g":
    case "saturated_fat_g":
      return {
        stroke: "#7C3AED",
        trackLight: "rgba(124, 58, 237, 0.14)",
        badgeBg: "bg-violet-50 dark:bg-violet-500/15",
        badgeText: "text-violet-700 dark:text-violet-300",
      };
    default:
      return {
        stroke: "#6366F1",
        trackLight: "rgba(99, 102, 241, 0.14)",
        badgeBg: "bg-indigo-50 dark:bg-indigo-500/15",
        badgeText: "text-indigo-700 dark:text-indigo-300",
      };
  }
}

function formatCenterNumber(metric: MetricKey, value: number, unitPrefs: UnitPrefs): string {
  if (metric === "water_ml") {
    return unitPrefs.waterUnit === "ml"
      ? `${Math.round(value)}`
      : `${roundTo(mlToFlOz(value), 0)}`;
  }
  if (metric === "sodium_mg") {
    return unitPrefs.sodiumDisplay === "salt_g"
      ? `${sodiumMgToSaltGrams(value).toFixed(1)}`
      : `${Math.round(value).toLocaleString()}`;
  }
  if (metric === "calories" || metric === "cholesterol_mg") {
    return `${Math.round(value).toLocaleString()}`;
  }
  return `${roundTo(value, 1)}`;
}

function formatUnitShort(metric: MetricKey, unitPrefs: UnitPrefs): string {
  if (metric === "water_ml") return unitPrefs.waterUnit === "ml" ? "mL" : "fl oz";
  if (metric === "sodium_mg") return unitPrefs.sodiumDisplay === "salt_g" ? "g salt" : "mg";
  return METRIC_LABELS[metric].unit;
}

function formatAmountCompact(metric: MetricKey, value: number, unitPrefs: UnitPrefs): string {
  if (metric === "water_ml") return formatWaterValue(value, unitPrefs.waterUnit);
  if (metric === "sodium_mg") return formatSodiumValue(value, unitPrefs.sodiumDisplay);
  if (metric === "calories" || metric === "cholesterol_mg") {
    return `${Math.round(value).toLocaleString()} ${METRIC_LABELS[metric].unit}`;
  }
  return `${roundTo(value, 1)} ${METRIC_LABELS[metric].unit}`;
}

function friendlyStatusCopy(
  metric: MetricKey,
  rule: GoalRule | undefined,
  actual: number,
  unitPrefs: UnitPrefs,
): string {
  if (!rule || rule.mode === "track_only") return "Tracking";
  const target = rule.target ?? rule.max ?? rule.min ?? 0;
  if (target <= 0) return "No target set";
  const evalRes = evaluateGoalProgress(metric, actual, rule);
  const absDelta = Math.abs(target - actual);
  if (rule.mode === "min_goal") {
    return evalRes.status === "met"
      ? "Goal met"
      : `${formatAmountCompact(metric, absDelta, unitPrefs)} to go`;
  }
  if (rule.mode === "max_limit") {
    return evalRes.status === "over_limit"
      ? `${formatAmountCompact(metric, absDelta, unitPrefs)} over`
      : `${formatAmountCompact(metric, absDelta, unitPrefs)} left`;
  }
  return evalRes.label;
}

interface MetricRingCardProps {
  metric: MetricKey;
  actual: number;
  rule?: GoalRule;
  unitPrefs: UnitPrefs;
}

export function MetricRingCard({ metric, actual, rule, unitPrefs }: MetricRingCardProps) {
  const evalRes = evaluateGoalProgress(metric, actual, rule);
  const palette = getMetricPalette(metric, evalRes.status);
  const target = rule?.target ?? rule?.max ?? rule?.min ?? 0;

  const size = 112;
  const strokeWidth = 9;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clampedRatio = Math.max(0, Math.min(1, target > 0 ? evalRes.ratio : 0));
  const dashOffset = circumference * (1 - clampedRatio);

  const label =
    metric === "sodium_mg"
      ? unitPrefs.sodiumDisplay === "salt_g"
        ? "Salt"
        : "Sodium"
      : metric === "water_ml"
        ? "Water"
        : METRIC_LABELS[metric].shortLabel;

  const statusText = friendlyStatusCopy(metric, rule, actual, unitPrefs);
  const targetLabel =
    target > 0
      ? `${rule?.mode === "max_limit" ? "Limit" : "Goal"} ${formatCenterNumber(metric, target, unitPrefs)} ${formatUnitShort(metric, unitPrefs)}`
      : "No daily target";

  return (
    <div className="flex min-w-0 flex-col items-center rounded-2xl border border-stone-200/80 bg-[#FAF8F5]/70 px-2.5 py-4 text-center transition-colors sm:px-3 sm:py-5 dark:border-stone-800 dark:bg-[#24201C]/70">
      <div className="relative flex h-24 w-24 items-center justify-center sm:h-28 sm:w-28">
        <svg viewBox={`0 0 ${size} ${size}`} className="h-full w-full -rotate-90">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={palette.trackLight}
            strokeWidth={strokeWidth}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={palette.stroke}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            className="transition-[stroke-dashoffset] duration-500 ease-out"
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center leading-tight">
          <span className="text-lg font-bold tabular-nums tracking-tight text-stone-900 sm:text-xl dark:text-stone-50">
            {formatCenterNumber(metric, actual, unitPrefs)}
          </span>
          <span className="mt-0.5 text-[10px] font-medium text-stone-500 dark:text-stone-400">
            {formatUnitShort(metric, unitPrefs)}
          </span>
        </div>
      </div>

      <div className="mt-3 text-sm font-semibold text-stone-900 dark:text-stone-100">{label}</div>
      <div className="mt-0.5 text-[11px] text-stone-500 dark:text-stone-400">{targetLabel}</div>
      <span
        className={`mt-2.5 inline-flex max-w-full items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-medium sm:px-2.5 sm:text-[11px] ${palette.badgeBg} ${palette.badgeText}`}
      >
        {statusText}
      </span>
    </div>
  );
}
