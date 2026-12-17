import {assessLock, eligibilityLockPassed, getEligibilityLockState, lockPoints, lockResult, lockedStatus} from "../eligibility-lock";
import {eligibilityCalendarDate, isEligibleForWeek} from "../eligibility";
import {eligibilityReachedDuringWeek, easternCalendarDate} from "../eligibility-decay";
import {
  getCurrentLeagueSnapshot,
  snapshotFranchisePlayers,
  snapshotFranchiseRoleUsages,
} from "../league/cache";
import {flFiveSlotUsageActive, remainingUsage, slotLabel, teamDivision, usagePolicyForDivision, type TeamDivision} from "../league/view";
import {assessPlayoffUsage} from "../playoffs/usage";
import {reportDivisions, type ReportDivision} from "./report-scope";
import {buildSlotUsagePlayers} from "../reminders/usage-summary";
import {s20NewWeekDate} from "../schedule/s20";
import {
  CURRENT_MLE_SEASON,
  capSpaceFromKnownPlayers,
  divisionPolicy,
  teamSalaryFromKnownPlayers,
} from "../season-policy";
import {getEligibilityEvents, getLeagueEligibilityRules} from "../sprocket/eligibility-data";
import {getFranchisePlayers} from "../sprocket/players";
import {getFranchiseRoleUsagesForSeason} from "../sprocket/role-usages";
import type {Env} from "../types";

export type DumpKind = "eligibility" | "salary" | "usage";
export type ReportKind = DumpKind | "playoff-usage" | "eligibility-lock";

const DIVISIONS: TeamDivision[] = ["FL", "AL", "CL", "ML"];
const DIVISION_NAMES: Record<TeamDivision, string> = {
  FL: "Foundation League",
  AL: "Academy League",
  CL: "Champion League",
  ML: "Master League",
};

function roleKey(value: string | null): string {
  return (value ?? "").trim().replace(/^PLAYER/i, "").toLocaleUpperCase("en-US");
}

function salaryNumber(value: number): string {
  return Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1);
}

function shortDate(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", {month:"short", day:"numeric", timeZone:"UTC"}).format(date);
}

function title(
  franchise: string,
  matchWeek: number,
  kind: DumpKind,
  division: ReportDivision | null,
): string {
  const label = kind === "eligibility" ? "Eligibility" : kind === "salary" ? "Salary" : "Usage";
  const scope = division ? ` · ${division}` : "";
  return `**${franchise}${scope} — Match Week ${matchWeek} ${label} Report**`;
}

function competitive(player: {slot: string | null; skillGroup: string | null}): boolean {
  return Boolean(player.slot && /^PLAYER[A-Z0-9]+$/i.test(player.slot.trim()) && teamDivision(player.skillGroup));
}

function splitDumpLines(lines: string[]): string[] {
  const messages: string[] = [];
  let current = "";
  for (const line of lines) {
    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length > 1900 && current) {
      messages.push(current);
      current = line;
    } else {
      current = candidate;
    }
  }
  if (current) messages.push(current);
  return messages;
}

async function dumpPlayers(env: Env, franchise: string) {
  const snapshot = await getCurrentLeagueSnapshot(env);
  const players = (snapshot
    ? snapshotFranchisePlayers(snapshot, franchise)
    : await getFranchisePlayers(env, franchise))
    .filter(competitive)
    .sort((a, b) => {
      const ad = teamDivision(a.skillGroup) ?? "FL";
      const bd = teamDivision(b.skillGroup) ?? "FL";
      return DIVISIONS.indexOf(ad) - DIVISIONS.indexOf(bd) ||
        slotLabel(a.slot).localeCompare(slotLabel(b.slot), "en-US", {numeric: true}) ||
        a.name.localeCompare(b.name);
    });
  return {snapshot, players};
}

async function dumpUsages(
  env: Env,
  franchise: string,
  snapshot: Awaited<ReturnType<typeof getCurrentLeagueSnapshot>>,
) {
  return snapshot
    ? snapshotFranchiseRoleUsages(snapshot, franchise, CURRENT_MLE_SEASON)
    : getFranchiseRoleUsagesForSeason(env, franchise, CURRENT_MLE_SEASON);
}

export async function buildDumpMessages(
  env: Env,
  franchise: string,
  kind: DumpKind,
  matchWeek: number,
  division: ReportDivision | null = null,
): Promise<string[]> {
  if (kind === "eligibility" && eligibilityLockPassed()) return buildEligibilityLockMessages(env, franchise, division);
  const {snapshot, players} = await dumpPlayers(env, franchise);
  const divisions = reportDivisions(division);
  const lines = [title(franchise, matchWeek, kind, division), ""];

  if (kind === "eligibility") {
    const weekStart = s20NewWeekDate(matchWeek);
    if (!weekStart) throw new Error(`Match Week ${matchWeek} does not exist in the Season 20 schedule.`);

    const [rules, events] = await Promise.all([
      getLeagueEligibilityRules(env),
      getEligibilityEvents(env),
    ]);
    const throughDate = easternCalendarDate();

    for (const division of divisions) {
      const roster = players.filter(player => teamDivision(player.skillGroup) === division);
      if (roster.length === 0) continue;
      const rule = rules.find(value =>
        value.leagueCode.trim().toLocaleUpperCase("en-US") === division,
      ) ?? null;

      lines.push(`**${DIVISION_NAMES[division]}**`);
      for (const player of roster) {
        const playerEvents = events.filter(event => event.playerId === player.sprocketPlayerId);
        const historical = rule
          ? eligibilityReachedDuringWeek(playerEvents, rule.requirement, weekStart, throughDate)
          : null;
        const eligible = historical?.eligible ?? isEligibleForWeek(player.eligibleThrough, weekStart);
        const detail = historical
          ? historical.eligible && historical.firstEligibleDate
            ? `eligible during week · first reached ${shortDate(historical.firstEligibleDate)}`
            : `not eligible during ${shortDate(weekStart)} Match Week`
          : `eligible through ${player.eligibleThrough ?? "—"}`;

        lines.push(
          `${eligible ? "✅" : "⚠️"} ${slotLabel(player.slot)} · ${player.name} · ${detail} · current ${player.currentScrimPoints} SP`,
        );
      }
      lines.push("");
    }
  } else if (kind === "salary") {
    for (const division of divisions) {
      const roster = players.filter(player => teamDivision(player.skillGroup) === division);
      if (roster.length === 0) continue;
      lines.push(`**${DIVISION_NAMES[division]}**`);
      for (const player of roster) {
        lines.push(`${slotLabel(player.slot)} · ${player.name} · Salary: ${player.salary ?? "—"}`);
      }
      const salaries = roster.map(player => player.salary);
      const teamSalary = teamSalaryFromKnownPlayers(division, salaries);
      const policy = divisionPolicy(division);
      const capSpace = capSpaceFromKnownPlayers(division, salaries);
      lines.push(
        `Team Salary: **${salaryNumber(teamSalary)} / ${salaryNumber(policy.salaryCap)}** · Cap Space: **${salaryNumber(capSpace)}**`,
      );
      lines.push("");
    }
  } else {
    const usages = await dumpUsages(env, franchise, snapshot);
    for (const division of divisions) {
      const roster = players.filter(player => teamDivision(player.skillGroup) === division);
      const bySlot = new Map(roster.map(player => [roleKey(player.slot), player]));
      const rows = usages
        .filter(usage => teamDivision(usage.league) === division)
        .sort((a, b) => roleKey(a.role).localeCompare(roleKey(b.role), "en-US", {numeric: true}));
      if (rows.length === 0) continue;
      const extendedFl = division === "FL" && flFiveSlotUsageActive(
        roster.map(player => ({slot: player.slot, skillGroup: player.skillGroup})),
        rows,
      );
      lines.push(`**${DIVISION_NAMES[division]}**`);
      for (const usage of rows) {
        const remaining = remainingUsage({
          team_name: usage.teamName,
          season_number: usage.seasonNumber,
          league: usage.league,
          role: usage.role,
          doubles_uses: usage.doublesUses,
          standard_uses: usage.standardUses,
          total_uses: usage.totalUses,
          source_as_of: usage.sourceAsOf,
          refreshed_at: "",
        }, division, extendedFl);
        const player = bySlot.get(roleKey(usage.role));
        const policy = usagePolicyForDivision(division, extendedFl);
        lines.push(
          `${roleKey(usage.role)} · ${player?.name ?? "Open/unknown slot"} · 2s ${usage.doublesUses}/${policy.doublesLimit} (${remaining.doubles} left) · 3s ${usage.standardUses}/${policy.standardLimit} (${remaining.standard} left) · total ${usage.totalUses}/${policy.combinedLimit} (${remaining.combined} left)`,
        );
      }
      lines.push("");
    }
  }

  return splitDumpLines(lines);
}

export async function buildPlayoffUsageMessages(
  env: Env,
  franchise: string,
  matchWeek: number,
  division: ReportDivision | null = null,
): Promise<string[]> {
  const {snapshot, players} = await dumpPlayers(env, franchise);
  const usages = await dumpUsages(env, franchise, snapshot);
  const divisions = reportDivisions(division);
  const remainingWeeks = Array.from(
    {length: Math.max(0, 11 - matchWeek)},
    (_, index) => matchWeek + index,
  );

  const lines = [
    `**${franchise}${division ? ` · ${division}` : ""} — Match Week ${matchWeek} Playoff Usage Report**`,
    "",
    "A team must retain enough slot usage to field valid lineups through Match Week 10. Official Sprocket role_usages includes processed NCP usage.",
    `Remaining schedule: ${remainingWeeks.length > 0 ? `MW ${remainingWeeks.join(", ")}` : "complete"}.`,
    "",
  ];

  for (const division of divisions) {
    const roster = players.filter(player => teamDivision(player.skillGroup) === division);
    if (roster.length === 0) continue;
    const rows = usages.filter(usage => teamDivision(usage.league) === division);
    if (rows.length === 0) {
      lines.push(`⚠️ **${DIVISION_NAMES[division]}** — awaiting usage data`, "");
      continue;
    }

    const slotUsage = buildSlotUsagePlayers(division, roster, rows);
    const assessment = assessPlayoffUsage(
      slotUsage.map(value => ({
        slot: value.slot,
        name: value.player.name,
        doublesRemaining: value.doublesRemaining,
        standardRemaining: value.standardRemaining,
        combinedRemaining: value.combinedRemaining,
      })),
      remainingWeeks,
    );
    const icon = assessment.canFinish ? "✅" : "⚠️";
    const label = assessment.canFinish ? "On track" : "At risk";
    lines.push(
      `${icon} **${DIVISION_NAMES[division]} — ${label}**`,
      `Required through MW10: 2s **${assessment.requiredDoubles}** · 3s **${assessment.requiredStandard}** · combined **${assessment.requiredCombined}**`,
      `Available capacity: 2s **${assessment.doublesCapacity}** · 3s **${assessment.standardCapacity}** · combined **${assessment.combinedCapacity}**`,
    );
    for (const value of slotUsage) {
      lines.push(
        `${value.slot} · ${value.player.name} · 2s ${value.doublesRemaining} left · 3s ${value.standardRemaining} left · total ${value.combinedRemaining} left`,
      );
    }
    lines.push("");
  }

  return splitDumpLines(lines);
}

export async function buildEligibilityLockMessages(
  env: Env, franchise: string, division: ReportDivision | null = null,
): Promise<string[]> {
  const state = await getEligibilityLockState(env);
  if (state.phase === "pending") throw new Error("Eligibility is locked at Jan 4 noon ET; the final Sprocket publication is pending. Hagrid will capture the pre-deadline ledger after the publication-delay window.");
  const {players} = await dumpPlayers(env, franchise);
  const live = state.phase === "live";
  const inputs = live ? await getEligibilityEvents(env) : [];
  const rules = live ? await getLeagueEligibilityRules(env) : [];
  const projection = lockPoints(inputs);
  const requirements = Object.fromEntries(rules.map(rule => [rule.leagueCode.trim().toUpperCase(), rule.requirement]));
  const lines = [
    `**${franchise}${division ? " · " + division : ""} — S20 Eligibility Lock**`,
    "January 4, 2027 · Noon Eastern",
    live ? "Projected assuming no additional scrim points." : "Locked results from the pre-deadline ledger.",
    "",
  ];
  for (const code of reportDivisions(division)) {
    const roster = players.filter(player => teamDivision(player.skillGroup) === code);
    if (!roster.length) continue;
    lines.push(`**${DIVISION_NAMES[code]}**`);
    let eligible = 0;
    let unknown = 0;
    for (const player of roster) {
      const result = live ? assessLock(projection, requirements, player.sprocketPlayerId, code) : lockResult(state, player.sprocketPlayerId, code);
      if (result.eligible) eligible++;
      if (result.eligible === null) unknown++;
      const status = live
        ? result.eligible === null ? "Unknown" : result.eligible ? "Projected eligible" : "Projected not eligible"
        : lockedStatus(result);
      const through = live ? eligibilityCalendarDate(player.eligibleThrough) : null;
      const expiry = live && result.eligible === false && through && through < "2027-01-04" ? ` · source through ${shortDate(through)}` : "";
      lines.push(`${result.eligible ? "✅" : "⚠️"} ${slotLabel(player.slot)} · ${player.name} · ${status} · ${result.points ?? "—"}/${result.requirement ?? "—"} SP${expiry}`);
    }
    lines.push(`**${eligible}/${roster.length} ${live ? "projected eligible" : "eligible at lock"}**${unknown ? " · " + unknown + " unknown" : ""}`, "");
  }
  if (state.snapshot) lines.push(`Captured ${state.snapshot.capturedAt} from Sprocket's eligibility ledger.`);
  return splitDumpLines(lines);
}

export async function buildReportMessages(
  env: Env,
  franchise: string,
  kind: ReportKind,
  matchWeek: number | null,
  division: ReportDivision | null = null,
): Promise<string[]> {
  if (kind === "eligibility-lock" || (kind === "eligibility" && eligibilityLockPassed())) return buildEligibilityLockMessages(env, franchise, division);
  if (matchWeek === null) throw new Error("There is no active Match Week.");
  return kind === "playoff-usage"
    ? buildPlayoffUsageMessages(env, franchise, matchWeek, division)
    : buildDumpMessages(env, franchise, kind, matchWeek, division);
}
