import {S20_SCHEDULE_WEEKS} from "../schedule/s20.ts";

export interface PlayoffUsageSlot {
  slot: string;
  name: string;
  doublesRemaining: number;
  standardRemaining: number;
  combinedRemaining: number;
}

export interface PlayoffUsageAssessment {
  remainingWeeks: number;
  matchWeeks: number[];
  requiredDoubles: number;
  requiredStandard: number;
  requiredCombined: number;
  doublesCapacity: number;
  standardCapacity: number;
  combinedCapacity: number;
  canFinish: boolean;
  reason: "ok" | "2s" | "3s" | "combined";
}

function sameText(left: string, right: string): boolean {
  return left.trim().localeCompare(right.trim(), "en-US", {sensitivity: "base"}) === 0;
}

export function remainingFranchiseMatchWeeks(
  franchise: string,
  today: string,
): number[] {
  return S20_SCHEDULE_WEEKS
    .filter(week => week.endDate >= today)
    .filter(week => week.matchups.some(matchup =>
      sameText(matchup.home, franchise) || sameText(matchup.away, franchise),
    ))
    .map(week => week.matchWeek);
}

export function assessPlayoffUsage(
  slots: readonly PlayoffUsageSlot[],
  matchWeeks: readonly number[],
): PlayoffUsageAssessment {
  const remainingWeeks = matchWeeks.length;
  const requiredDoubles = remainingWeeks * 2;
  const requiredStandard = remainingWeeks * 3;
  const requiredCombined = requiredDoubles + requiredStandard;

  const capacities = slots.map(slot => ({
    d: Math.max(0, Math.min(slot.doublesRemaining, remainingWeeks)),
    s: Math.max(0, Math.min(slot.standardRemaining, remainingWeeks)),
    c: Math.max(0, Math.min(slot.combinedRemaining, remainingWeeks * 2)),
  }));

  const doublesCapacity = capacities.reduce((sum, value) => sum + value.d, 0);
  const standardCapacity = capacities.reduce((sum, value) => sum + value.s, 0);
  const combinedCapacity = capacities.reduce((sum, value) => sum + value.c, 0);

  if (remainingWeeks === 0) {
    return {
      remainingWeeks,
      matchWeeks: [],
      requiredDoubles,
      requiredStandard,
      requiredCombined,
      doublesCapacity,
      standardCapacity,
      combinedCapacity,
      canFinish: true,
      reason: "ok",
    };
  }

  if (doublesCapacity < requiredDoubles) {
    return {
      remainingWeeks, matchWeeks:[...matchWeeks], requiredDoubles, requiredStandard, requiredCombined,
      doublesCapacity, standardCapacity, combinedCapacity, canFinish:false, reason:"2s",
    };
  }
  if (standardCapacity < requiredStandard) {
    return {
      remainingWeeks, matchWeeks:[...matchWeeks], requiredDoubles, requiredStandard, requiredCombined,
      doublesCapacity, standardCapacity, combinedCapacity, canFinish:false, reason:"3s",
    };
  }
  if (combinedCapacity < requiredCombined) {
    return {
      remainingWeeks, matchWeeks:[...matchWeeks], requiredDoubles, requiredStandard, requiredCombined,
      doublesCapacity, standardCapacity, combinedCapacity, canFinish:false, reason:"combined",
    };
  }

  let reachable = new Set<string>(["0|0"]);
  for (const capacity of capacities) {
    const next = new Set<string>();
    for (const key of reachable) {
      const [baseD, baseS] = key.split("|").map(Number);
      for (let d = 0; d <= capacity.d; d += 1) {
        for (let s = 0; s <= capacity.s; s += 1) {
          if (d + s > capacity.c) continue;
          next.add(`${Math.min(requiredDoubles, baseD + d)}|${Math.min(requiredStandard, baseS + s)}`);
        }
      }
    }
    reachable = next;
  }

  const canFinish = reachable.has(`${requiredDoubles}|${requiredStandard}`);
  return {
    remainingWeeks,
    matchWeeks: [...matchWeeks],
    requiredDoubles,
    requiredStandard,
    requiredCombined,
    doublesCapacity,
    standardCapacity,
    combinedCapacity,
    canFinish,
    reason: canFinish ? "ok" : "combined",
  };
}
