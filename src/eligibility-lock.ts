import type {EligibilityEvent} from "./eligibility-decay.ts";
import {CURRENT_MLE_SEASON, S20_ELIGIBILITY_SALARY_LOCK_DATE} from "./season-policy.ts";
import type {Env, ScheduledEventLike} from "./types.ts";

// Jan 4 is in EST (UTC-5). The deadline is noon Eastern, not end of day.
export const S20_ELIGIBILITY_LOCK_AT = S20_ELIGIBILITY_SALARY_LOCK_DATE + "T12:00:00.000000";
const LOCK_MS = Date.parse(S20_ELIGIBILITY_LOCK_AT.slice(0, 19) + "-05:00");
// Allow a full day for delayed publication. Only retry while the upstream
// rolling eligibility ledger still covers the entire lock-day 30-day window.
const FINALIZE_FROM = LOCK_MS + 24 * 60 * 60 * 1000;
const LEDGER_WINDOW_END = Date.parse("2027-01-11T00:00:00-05:00");
const LOCK_DATE = S20_ELIGIBILITY_SALARY_LOCK_DATE;
const ACTIVE_FROM = new Date(Date.parse(LOCK_DATE + "T00:00:00Z") - 30 * 86400000).toISOString().slice(0, 10);

export type LockPhase = "live" | "pending" | "locked";
export interface EligibilityLockSnapshot {
  capturedAt: string;
  latestEventAt: string;
  points: Record<string, number>;
  requirements: Record<string, number>;
}
export interface LockState {
  phase: LockPhase;
  snapshot: EligibilityLockSnapshot | null;
}
export interface LockResult {
  points: number | null;
  requirement: number | null;
  eligible: boolean | null;
}

export function eligibilityLockPassed(now = new Date()): boolean {
  return now.getTime() >= LOCK_MS;
}

// Sprocket's created_at_est column is already an America/New_York wall-clock
// timestamp (without offset). Preserve seconds so noon-day events are exact.
export function easternEventTimestamp(value: string | null): string | null {
  if (!value) return null;
  const match = value.trim().match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d+))?$/);
  if (!match || !Number.isFinite(Date.parse(match[1] + "T" + match[2] + "Z"))) return null;
  return match[1] + "T" + match[2] + "." + (match[3] ?? "").padEnd(6, "0").slice(0, 6);
}

export function lockPoints(events: EligibilityEvent[]): Record<string, number> {
  const points: Record<string, number> = Object.create(null);
  for (const event of events) {
    if (event.createdDate < ACTIVE_FROM || event.createdDate > LOCK_DATE) continue;
    if (event.createdDate === LOCK_DATE && (!event.createdAt || event.createdAt > S20_ELIGIBILITY_LOCK_AT)) continue;
    points[event.playerId] = (points[event.playerId] ?? 0) + event.points;
  }
  return points;
}

export function assessLock(points: Record<string, number>, requirements: Record<string, number>, playerId: string, division: string | null): LockResult {
  const requirement = division ? requirements[division.trim().toUpperCase()] ?? null : null;
  const total = Object.hasOwn(points, playerId) ? points[playerId] : 0;
  return {points: total, requirement, eligible: requirement === null ? null : total >= requirement};
}

export function lockResult(state: LockState, playerId: string, division: string | null): LockResult {
  return state.snapshot
    ? assessLock(state.snapshot.points, state.snapshot.requirements, playerId, division)
    : {points: null, requirement: null, eligible: null};
}

export function lockedStatus(result: LockResult): string {
  return result.eligible === null ? "Lock status pending / unavailable" : result.eligible ? "Eligible — Locked" : "Not Eligible — Locked";
}

export function canCaptureLock(now: Date): boolean {
  return now.getTime() >= FINALIZE_FROM && now.getTime() < LEDGER_WINDOW_END;
}

export async function getEligibilityLockState(env: Env, now = new Date()): Promise<LockState> {
  if (!eligibilityLockPassed(now)) return {phase: "live", snapshot: null};
  const row = await env.DB.prepare(
    "SELECT snapshot_json FROM eligibility_lock_snapshots WHERE season_number = ?",
  ).bind(CURRENT_MLE_SEASON).first<{snapshot_json: string}>();
  return row
    ? {phase: "locked", snapshot: JSON.parse(row.snapshot_json) as EligibilityLockSnapshot}
    : {phase: "pending", snapshot: null};
}

// Source must have advanced beyond the deadline. This is a freshness guard,
// not a guarantee that the publisher has ingested every delayed event.
export function buildLockSnapshot(events: EligibilityEvent[], requirements: Record<string, number>, now: Date): EligibilityLockSnapshot {
  if (!canCaptureLock(now)) throw new Error("Outside the safe eligibility lock capture window.");
  if (["FL", "AL", "CL", "ML"].some(code =>
    !Number.isFinite(requirements[code]) || requirements[code] <= 0
  )) throw new Error("Eligibility requirements are missing.");
  if (events.some(event => event.createdDate === LOCK_DATE && !event.createdAt)) {
    throw new Error("Eligibility ledger has lock-day events without an exact timestamp.");
  }
  if (!events.some(event => event.createdDate <= ACTIVE_FROM)) throw new Error("Eligibility ledger does not cover the start of the lock-day active window.");
  const latestEventAt = events.reduce((max, event) => event.createdAt && event.createdAt > max ? event.createdAt : max, "");
  if (latestEventAt <= S20_ELIGIBILITY_LOCK_AT) throw new Error("Eligibility ledger has not advanced past the deadline.");
  return {capturedAt: now.toISOString(), latestEventAt, points: lockPoints(events), requirements};
}

export async function runScheduledEligibilityLock(env: Env, event: ScheduledEventLike): Promise<void> {
  const now = new Date(event.scheduledTime);
  if (!canCaptureLock(now) || now.getUTCMinutes() !== 0) return;
  try {
    const state = await getEligibilityLockState(env, now);
    if (state.phase === "locked") return;
    // Explicit fresh reads; never seal a stale cache on source failure.
    const {getFreshEligibilityLockInputs} = await import("./sprocket/eligibility-data");
    const {events, rules} = await getFreshEligibilityLockInputs(env);
    const snapshot = buildLockSnapshot(events, Object.fromEntries(rules.map(rule => [rule.leagueCode.trim().toUpperCase(), rule.requirement])), now);
    await env.DB.prepare(
      "INSERT OR IGNORE INTO eligibility_lock_snapshots (season_number, snapshot_json) VALUES (?, ?)",
    ).bind(CURRENT_MLE_SEASON, JSON.stringify(snapshot)).run();
    console.log("Captured immutable Season 20 eligibility lock snapshot", {capturedAt: snapshot.capturedAt, latestEventAt: snapshot.latestEventAt});
  } catch (error) {
    console.error("Eligibility lock capture not finalized; will retry within the safe ledger window.", error);
  }
}
