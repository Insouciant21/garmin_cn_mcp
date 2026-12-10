import type { ActivityRow, DailyMetricRow, GearRow } from "./types";

export interface SplitItem {
  index?: number;
  distance_m?: number;
  duration_s?: number;
  avg_speed_mps?: number;
  avg_hr?: number;
  max_hr?: number;
  avg_cadence?: number;
  avg_power_w?: number;
  elevation_gain_m?: number;
}

export interface ZoneItem {
  zone?: number;
  low_boundary?: number;
  secs_in_zone?: number;
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function formatPaceOrSpeed(
  avgSpeedMps: number | null | undefined,
  parentSport: string | null | undefined,
): string | null {
  if (!avgSpeedMps || avgSpeedMps <= 0) return null;
  if (parentSport === "swimming") {
    const secPer100m = 100 / avgSpeedMps;
    const min = Math.floor(secPer100m / 60);
    const sec = Math.round(secPer100m % 60);
    return `${min}:${String(sec).padStart(2, "0")} /100m`;
  }
  if (parentSport === "running" || parentSport === "hiking_walking") {
    const secPerKm = 1000 / avgSpeedMps;
    const min = Math.floor(secPerKm / 60);
    const sec = Math.round(secPerKm % 60);
    return `${min}:${String(sec).padStart(2, "0")} /km`;
  }
  return `${(avgSpeedMps * 3.6).toFixed(1)} km/h`;
}

export function computeAerobicDecoupling(splits: SplitItem[]): {
  first_half_ef: number;
  second_half_ef: number;
  decoupling_pct: number;
  interpretation: string;
} | null {
  const valid = splits.filter(
    (s) =>
      typeof s.avg_speed_mps === "number" &&
      s.avg_speed_mps > 0 &&
      typeof s.avg_hr === "number" &&
      s.avg_hr > 60 &&
      typeof s.duration_s === "number" &&
      s.duration_s >= 30,
  );
  if (valid.length < 4) return null;

  const mid = Math.floor(valid.length / 2);
  const firstHalf = valid.slice(0, mid);
  const secondHalf = valid.slice(mid);

  const weightedEf = (items: SplitItem[]) => {
    let totalTime = 0;
    let speedSum = 0;
    let hrSum = 0;
    for (const s of items) {
      const dur = s.duration_s!;
      totalTime += dur;
      speedSum += s.avg_speed_mps! * dur;
      hrSum += s.avg_hr! * dur;
    }
    const avgSpeed = speedSum / totalTime;
    const avgHr = hrSum / totalTime;
    // Efficiency Factor (speed m/min divided by HR)
    return (avgSpeed * 60) / avgHr;
  };

  const ef1 = weightedEf(firstHalf);
  const ef2 = weightedEf(secondHalf);
  if (ef1 <= 0) return null;

  const decouplingPct = Number((((ef1 - ef2) / ef1) * 100).toFixed(2));
  let interpretation = "Excellent aerobic durability (<5% drift)";
  if (decouplingPct >= 10) {
    interpretation = "High cardiac drift (>=10%): fatigue, heat, dehydration, or pace too aggressive";
  } else if (decouplingPct >= 5) {
    interpretation = "Moderate cardiac drift (5-10%): aerobic endurance still building at this intensity";
  }
  return {
    first_half_ef: Number(ef1.toFixed(3)),
    second_half_ef: Number(ef2.toFixed(3)),
    decoupling_pct: decouplingPct,
    interpretation,
  };
}

export function summarizeHrZones(zones: ZoneItem[]): {
  total_seconds: number;
  low_intensity_z1_z2_pct: number;
  moderate_z3_pct: number;
  high_intensity_z4_z5_pct: number;
  zones: Array<{ zone: number; minutes: number; pct: number }>;
} | null {
  const valid = zones.filter(
    (z) => typeof z.zone === "number" && typeof z.secs_in_zone === "number" && z.secs_in_zone >= 0,
  );
  const total = valid.reduce((acc, z) => acc + (z.secs_in_zone ?? 0), 0);
  if (total <= 0) return null;

  const byZone = valid
    .sort((a, b) => (a.zone ?? 0) - (b.zone ?? 0))
    .map((z) => ({
      zone: z.zone!,
      minutes: Number(((z.secs_in_zone ?? 0) / 60).toFixed(1)),
      pct: Number((((z.secs_in_zone ?? 0) / total) * 100).toFixed(1)),
    }));

  const sumZones = (nums: number[]) =>
    valid
      .filter((z) => nums.includes(z.zone ?? 0))
      .reduce((acc, z) => acc + (z.secs_in_zone ?? 0), 0);

  return {
    total_seconds: Math.round(total),
    low_intensity_z1_z2_pct: Number(((sumZones([1, 2]) / total) * 100).toFixed(1)),
    moderate_z3_pct: Number(((sumZones([3]) / total) * 100).toFixed(1)),
    high_intensity_z4_z5_pct: Number(((sumZones([4, 5]) / total) * 100).toFixed(1)),
    zones: byZone,
  };
}

export function computeTrainingLoadAnalytics(
  activities: ActivityRow[],
  dailyMetrics: DailyMetricRow[],
  days: number,
) {
  const bySport: Record<
    string,
    { count: number; duration_min: number; distance_km: number; training_load: number; calories: number }
  > = {};

  let totalDurationS = 0;
  let totalDistanceM = 0;
  let totalLoad = 0;
  let totalCalories = 0;
  const aggregatedZones: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };

  const nowMs = Date.now();
  const sevenDaysMs = 7 * 86400 * 1000;
  const twentyEightDaysMs = 28 * 86400 * 1000;
  let acute7dLoad = 0;
  let chronic28dLoad = 0;

  for (const a of activities) {
    const dur = a.duration_s ?? 0;
    const dist = a.distance_m ?? 0;
    const load = a.training_load ?? estimateFallbackLoad(a);
    const cal = a.calories ?? 0;

    totalDurationS += dur;
    totalDistanceM += dist;
    totalLoad += load;
    totalCalories += cal;

    const bucketKey = a.sport_type || "unknown";
    const entry = bySport[bucketKey] ?? {
      count: 0,
      duration_min: 0,
      distance_km: 0,
      training_load: 0,
      calories: 0,
    };
    entry.count += 1;
    entry.duration_min = Number((entry.duration_min + dur / 60).toFixed(1));
    entry.distance_km = Number((entry.distance_km + dist / 1000).toFixed(2));
    entry.training_load = Number((entry.training_load + load).toFixed(1));
    entry.calories = Math.round(entry.calories + cal);
    bySport[bucketKey] = entry;

    const startMs = Date.parse(a.start_time_utc);
    if (Number.isFinite(startMs)) {
      const age = nowMs - startMs;
      if (age >= 0 && age <= sevenDaysMs) acute7dLoad += load;
      if (age >= 0 && age <= twentyEightDaysMs) chronic28dLoad += load;
    }

    const zones = safeJsonParse<ZoneItem[]>(a.hr_zones_json, []);
    for (const z of zones) {
      if (z.zone && z.zone >= 1 && z.zone <= 5 && z.secs_in_zone) {
        aggregatedZones[z.zone] = (aggregatedZones[z.zone] ?? 0) + z.secs_in_zone;
      }
    }
  }

  const latestDaily = dailyMetrics[0];
  const chronicWeeklyAvg = chronic28dLoad / 4;
  const computedAcwr =
    chronicWeeklyAvg > 10 ? Number((acute7dLoad / chronicWeeklyAvg).toFixed(2)) : null;

  const effectiveAcwr = latestDaily?.acwr_ratio ?? computedAcwr;
  let acwrStatus = "insufficient_data";
  if (effectiveAcwr !== null) {
    if (effectiveAcwr > 1.5) acwrStatus = "high_overload_risk";
    else if (effectiveAcwr > 1.3) acwrStatus = "ramping_fast_caution";
    else if (effectiveAcwr >= 0.8) acwrStatus = "optimal_sweet_spot";
    else acwrStatus = "detraining_or_recovery";
  }

  const zoneSummary = summarizeHrZones(
    Object.entries(aggregatedZones).map(([zone, secs]) => ({
      zone: Number(zone),
      secs_in_zone: secs,
    })),
  );

  return {
    window_days: days,
    activity_count: activities.length,
    total_duration_min: Number((totalDurationS / 60).toFixed(1)),
    total_distance_km: Number((totalDistanceM / 1000).toFixed(2)),
    total_training_load: Number(totalLoad.toFixed(1)),
    total_calories: Math.round(totalCalories),
    by_sport: bySport,
    workload_ratio: {
      garmin_acute_load: latestDaily?.acute_load ?? null,
      garmin_chronic_load: latestDaily?.chronic_load ?? null,
      garmin_acwr: latestDaily?.acwr_ratio ?? null,
      computed_7d_load: Number(acute7dLoad.toFixed(1)),
      computed_28d_weekly_avg: Number(chronicWeeklyAvg.toFixed(1)),
      effective_acwr: effectiveAcwr,
      status: acwrStatus,
      training_status_phrase: latestDaily?.training_status_phrase ?? null,
    },
    hr_zone_polarization: zoneSummary,
  };
}

function estimateFallbackLoad(a: ActivityRow): number {
  // Simple fallback TRIMP-like estimate when Garmin doesn't return activityTrainingLoad (e.g. strength/badminton)
  const mins = (a.duration_s ?? 0) / 60;
  if (mins <= 0) return 0;
  const hrFactor = a.avg_hr ? Math.max(0.5, (a.avg_hr - 90) / 60) : 1.0;
  return Number((mins * hrFactor).toFixed(1));
}

export interface DetectedAlert {
  alert_type: "hrv_sustained_drop" | "high_acwr_overload" | "resting_hr_spike" | "gear_mileage_warning";
  dedup_key: string;
  severity: "warning" | "high";
  summary: string;
  metrics: Record<string, unknown>;
}

export function detectTrainingAlerts(
  recentDaily: DailyMetricRow[],
  gearList: GearRow[],
): DetectedAlert[] {
  const alerts: DetectedAlert[] = [];
  if (recentDaily.length === 0) return alerts;

  const latest = recentDaily[0]!;
  const today = latest.date;

  // 1. Sustained HRV drop (3 consecutive days below baseline low or status LOW/POOR/UNBALANCED)
  const lastThree = recentDaily.slice(0, 3);
  if (lastThree.length === 3) {
    const allLow = lastThree.every((d) => {
      const lowByStatus =
        d.hrv_status && ["LOW", "POOR", "UNBALANCED"].includes(d.hrv_status.toUpperCase());
      const lowByBaseline =
        d.hrv_last_night_ms !== null &&
        d.hrv_baseline_low_ms !== null &&
        d.hrv_last_night_ms < d.hrv_baseline_low_ms;
      return Boolean(lowByStatus || lowByBaseline);
    });
    if (allLow) {
      alerts.push({
        alert_type: "hrv_sustained_drop",
        dedup_key: `alert:hrv_drop:${today}`,
        severity: "high",
        summary: "HRV has remained below baseline for 3 consecutive nights, indicating elevated fatigue or illness risk.",
        metrics: {
          dates: lastThree.map((d) => d.date),
          hrv_values_ms: lastThree.map((d) => d.hrv_last_night_ms),
          baseline_low_ms: latest.hrv_baseline_low_ms,
          hrv_statuses: lastThree.map((d) => d.hrv_status),
        },
      });
    }
  }

  // 2. High ACWR overload (> 1.5)
  if (latest.acwr_ratio !== null && latest.acwr_ratio > 1.5) {
    alerts.push({
      alert_type: "high_acwr_overload",
      dedup_key: `alert:acwr_high:${today}`,
      severity: "high",
      summary: `Acute:Chronic Workload Ratio reached ${latest.acwr_ratio.toFixed(2)} (>1.50), elevated injury/overtraining risk.`,
      metrics: {
        date: today,
        acwr_ratio: latest.acwr_ratio,
        acute_load: latest.acute_load,
        chronic_load: latest.chronic_load,
      },
    });
  }

  // 3. Resting HR spike (>= +6 bpm above 14-day average)
  const rhrHistory = recentDaily
    .slice(1, 15)
    .map((d) => d.resting_hr)
    .filter((v): v is number => v !== null);
  if (latest.resting_hr !== null && rhrHistory.length >= 5) {
    const baselineRhr = rhrHistory.reduce((a, b) => a + b, 0) / rhrHistory.length;
    const delta = latest.resting_hr - baselineRhr;
    if (delta >= 6) {
      alerts.push({
        alert_type: "resting_hr_spike",
        dedup_key: `alert:rhr_spike:${today}`,
        severity: "warning",
        summary: `Resting heart rate spiked to ${latest.resting_hr} bpm (+${delta.toFixed(1)} bpm vs 14-day baseline ${baselineRhr.toFixed(1)} bpm).`,
        metrics: {
          date: today,
          resting_hr: latest.resting_hr,
          baseline_rhr_14d: Number(baselineRhr.toFixed(1)),
          delta_bpm: Number(delta.toFixed(1)),
        },
      });
    }
  }

  // 4. Gear mileage warning (>= 90% of max distance)
  for (const g of gearList) {
    if (
      g.status?.toLowerCase() !== "retired" &&
      g.max_distance_m &&
      g.max_distance_m > 0 &&
      g.total_distance_m &&
      g.total_distance_m >= g.max_distance_m * 0.9
    ) {
      const pct = Math.round((g.total_distance_m / g.max_distance_m) * 100);
      const bucket = Math.floor(pct / 10) * 10; // Dedupe per 10% threshold (90%, 100%, 110%...)
      alerts.push({
        alert_type: "gear_mileage_warning",
        dedup_key: `alert:gear:${g.gear_uuid}:${bucket}`,
        severity: pct >= 100 ? "high" : "warning",
        summary: `Gear "${g.display_name}" has reached ${pct}% of its max mileage (${(g.total_distance_m / 1000).toFixed(0)} / ${(g.max_distance_m / 1000).toFixed(0)} km).`,
        metrics: {
          gear_uuid: g.gear_uuid,
          display_name: g.display_name,
          total_km: Number((g.total_distance_m / 1000).toFixed(1)),
          max_km: Number((g.max_distance_m / 1000).toFixed(1)),
          usage_pct: pct,
        },
      });
    }
  }

  return alerts;
}
