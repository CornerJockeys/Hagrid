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
  availableDoubles: number;
  availableStandard: number;
  availableCombined: number;
  canFinish: boolean;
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

  let availableDoubles = 0;
  let availableStandard = 0;
  let availableCombined = 0;

  for (const slot of slots) {
    const doubles = Math.max(0, Math.min(slot.doublesRemaining, remainingWeeks));
    const standard = Math.max(0, Math.min(slot.standardRemaining, remainingWeeks));
    const combined = Math.max(
      0,
      Math.min(slot.combinedRemaining, remainingWeeks * 2, doubles + standard),
    );

    availableDoubles += doubles;
    availableStandard += standard;
    availableCombined += combined;
  }

  return {
    remainingWeeks,
    matchWeeks: [...matchWeeks],
    requiredDoubles,
    requiredStandard,
    requiredCombined,
    availableDoubles,
    availableStandard,
    availableCombined,
    canFinish:
      availableDoubles >= requiredDoubles &&
      availableStandard >= requiredStandard &&
      availableCombined >= requiredCombined,
  };
}
