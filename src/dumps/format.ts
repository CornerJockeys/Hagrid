import {isEligibleForWeek, currentLeagueWeekStart} from "../eligibility";
import {
  getCurrentLeagueSnapshot,
  snapshotFranchisePlayers,
  snapshotFranchiseRoleUsages,
} from "../league/cache";
import {flFiveSlotUsageActive, remainingUsage, slotLabel, teamDivision, usagePolicyForDivision, type TeamDivision} from "../league/view";
import {assessPlayoffUsage} from "../playoffs/usage";
import {buildSlotUsagePlayers} from "../reminders/usage-summary";
import {getFranchisePlayers} from "../sprocket/players";
import {getFranchiseRoleUsagesForSeason} from "../sprocket/role-usages";
import {
  CURRENT_MLE_SEASON,
  capSpaceFromKnownPlayers,
  divisionPolicy,
  teamSalaryFromKnownPlayers,
} from "../season-policy";
import type {Env} from "../types";

export type DumpKind = "eligibility" | "salary" | "usage";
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

function title(franchise: string, matchWeek: number, kind: DumpKind): string {
  const label = kind === "eligibility" ? "Eligibility" : kind === "salary" ? "Salary" : "Usage";
  return `**${franchise} — Match Week ${matchWeek} ${label} Dump**`;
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

export async function buildDumpMessages(
  env: Env,
  franchise: string,
  kind: DumpKind,
  matchWeek: number,
): Promise<string[]> {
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

  const lines = [title(franchise, matchWeek, kind), ""];
  let playoffUsageLines: string[] | null = null;

  if (kind === "eligibility") {
    const weekStart = currentLeagueWeekStart();
    for (const division of DIVISIONS) {
      const roster = players.filter(player => teamDivision(player.skillGroup) === division);
      if (roster.length === 0) continue;
      lines.push(`**${DIVISION_NAMES[division]}**`);
      for (const player of roster) {
        const status = isEligibleForWeek(player.eligibleThrough, weekStart) ? "✅" : "⚠️";
        lines.push(
          `${status} ${slotLabel(player.slot)} · ${player.name} · ${player.currentScrimPoints} SP · eligible through ${player.eligibleThrough ?? "—"}`,
        );
      }
      lines.push("");
    }
  } else if (kind === "salary") {
    for (const division of DIVISIONS) {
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
    const usages = snapshot
      ? snapshotFranchiseRoleUsages(snapshot, franchise, CURRENT_MLE_SEASON)
      : await getFranchiseRoleUsagesForSeason(env, franchise, CURRENT_MLE_SEASON);
    for (const division of DIVISIONS) {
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

    const remainingWeeks = Array.from(
      {length: Math.max(0, 11 - matchWeek)},
      (_, index) => matchWeek + index,
    );
    playoffUsageLines = [
      `**${franchise} — Match Week ${matchWeek} Playoff Usage Report**`,
      "",
      "A team must retain enough slot usage to field valid lineups through Match Week 10.",
      `Remaining schedule: ${remainingWeeks.length > 0 ? `MW ${remainingWeeks.join(", ")}` : "complete"}.`,
      "",
    ];

    for (const division of DIVISIONS) {
      const roster = players.filter(player => teamDivision(player.skillGroup) === division);
      if (roster.length === 0) continue;
      const rows = usages.filter(usage => teamDivision(usage.league) === division);
      if (rows.length === 0) {
        playoffUsageLines.push(`⚠️ **${DIVISION_NAMES[division]}** — awaiting usage data`, "");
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
      playoffUsageLines.push(
        `${icon} **${DIVISION_NAMES[division]} — ${label}**`,
        `Required through MW10: 2s **${assessment.requiredDoubles}** · 3s **${assessment.requiredStandard}** · combined **${assessment.requiredCombined}**`,
        `Available capacity: 2s **${assessment.doublesCapacity}** · 3s **${assessment.standardCapacity}** · combined **${assessment.combinedCapacity}**`,
      );
      for (const value of slotUsage) {
        playoffUsageLines.push(
          `${value.slot} · ${value.player.name} · 2s ${value.doublesRemaining} left · 3s ${value.standardRemaining} left · total ${value.combinedRemaining} left`,
        );
      }
      playoffUsageLines.push("");
    }
  }

  const messages = splitDumpLines(lines);
  if (playoffUsageLines) messages.push(...splitDumpLines(playoffUsageLines));
  return messages;
}
