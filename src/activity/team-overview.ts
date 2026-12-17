import {getEligibilityLockState, lockResult} from "../eligibility-lock";
import {divisionCode} from "../availability/team";
import {getCachedGuildConfig} from "../config-cache";
import {buildEligibilityDecay, easternCalendarDate} from "../eligibility-decay";
import {currentLeagueWeekStart, isEligibleForWeek} from "../eligibility";
import {
  getCurrentLeagueSnapshot,
  snapshotFranchiseRoleUsages,
} from "../league/cache";
import type {TeamDivision} from "../league/view";
import {buildPlayoffParticipation, getApprovedNcpRoundKeys} from "../playoffs/participation";
import {assessPlayoffUsage, remainingFranchiseMatchWeeks} from "../playoffs/usage";
import {buildSlotUsagePlayers} from "../reminders/usage-summary";
import {easternDate} from "../reminders/logic";
import {
  CURRENT_MLE_SEASON,
  S20_USAGE_REPORT_START_DATE,
  capSpaceFromKnownPlayers,
  divisionPolicy,
  teamSalaryFromKnownPlayers,
} from "../season-policy";
import {getEligibilityEvents, getLeagueEligibilityRules} from "../sprocket/eligibility-data";
import {getSeason20PlayerMatchGames} from "../sprocket/match-stats";
import {getFranchiseRoleUsagesForSeason, type RoleUsage} from "../sprocket/role-usages";
import type {Env} from "../types";
import {activityVisibleDivisions, getActivityAccess} from "./access";
import {authenticateActivityRequest, isAuthResponse} from "./auth";
import {getCurrentCompetitiveFranchiseRoster} from "./roster";
import {currentEasternWeekStart} from "./week";

interface SubmissionRow {
  discord_user_id: string;
}

interface StaffSubmissionRow {
  sprocket_player_id: string;
}

function salaryNumber(value: number): number {
  return Math.round(value * 10) / 10;
}

async function currentUsage(
  env: Env,
  franchise: string,
): Promise<RoleUsage[]> {
  const snapshot = await getCurrentLeagueSnapshot(env);
  const cached = snapshot
    ? snapshotFranchiseRoleUsages(snapshot, franchise, CURRENT_MLE_SEASON)
    : [];
  return cached.length > 0
    ? cached
    : getFranchiseRoleUsagesForSeason(env, franchise, CURRENT_MLE_SEASON);
}

export async function getTeamOverview(request: Request, env: Env): Promise<Response> {
  const auth = await authenticateActivityRequest(request, env);
  if (isAuthResponse(auth)) return auth;

  const access = await getActivityAccess(env, auth);
  if (!access.rosterMember && !access.staff) {
    return Response.json(
      {error: "Your Discord account is not linked to the configured franchise."},
      {status: 403},
    );
  }

  const config = await getCachedGuildConfig(env, auth.guildId);
  if (!config) {
    return Response.json({error: "No franchise is configured for this Discord server."}, {status: 409});
  }

  const visibleDivisions = activityVisibleDivisions(access, auth.roleIds);
  if (visibleDivisions.length === 0) {
    return Response.json({error: "Hagrid could not determine which divisional team you can view."}, {status: 403});
  }

  const weekStart = currentEasternWeekStart();
  const today = easternDate();
  const eligibilityToday = easternCalendarDate();
  const eligibilityWeekStart = currentLeagueWeekStart();
  const usageActive = today >= S20_USAGE_REPORT_START_DATE;
  const remainingMatchWeeks = remainingFranchiseMatchWeeks(config.franchise_name, today);

  const lock = await getEligibilityLockState(env);
  const [players, submissionResult, staffSubmissionResult, eligibilityRules, eligibilityEvents, usages, matchGames, ncpRoundKeys] = await Promise.all([
    getCurrentCompetitiveFranchiseRoster(env, auth.guildId),
    env.DB.prepare(
      `SELECT discord_user_id
       FROM availability_submissions
       WHERE guild_id = ? AND week_start = ?`,
    ).bind(auth.guildId, weekStart).all<SubmissionRow>(),
    env.DB.prepare(
      `SELECT sprocket_player_id
       FROM availability_staff_entries
       WHERE guild_id = ? AND week_start = ?`,
    ).bind(auth.guildId, weekStart).all<StaffSubmissionRow>(),
    lock.phase === "live" ? getLeagueEligibilityRules(env).catch(error => {
      console.error("Team Overview eligibility rules unavailable.", error);
      return [];
    }) : Promise.resolve([]),
    lock.phase === "live" ? getEligibilityEvents(env).catch(error => {
      console.error("Team Overview eligibility events unavailable.", error);
      return [];
    }) : Promise.resolve([]),
    usageActive
      ? currentUsage(env, config.franchise_name).catch(error => {
          console.error("Team Overview usage unavailable.", error);
          return [];
        })
      : Promise.resolve([] as RoleUsage[]),
    getSeason20PlayerMatchGames(env).catch(error => {
      console.error("Team Overview playoff participation source unavailable.", error);
      return [];
    }),
    getApprovedNcpRoundKeys(env.DB, config.franchise_name, CURRENT_MLE_SEASON).catch(error => {
      console.error("Team Overview NCP round exclusions unavailable.", error);
      return new Set<string>();
    }),
  ]);

  const submittedIds = new Set(submissionResult.results.map(row => row.discord_user_id));
  const staffSubmittedPlayerIds = new Set(staffSubmissionResult.results.map(row => row.sprocket_player_id));

  const teams = visibleDivisions.map(division => {
    const roster = players
      .filter(player => divisionCode(player.skillGroup) === division)
      .sort((left, right) =>
        (left.slot ?? "").localeCompare(right.slot ?? "", "en-US", {numeric: true}) ||
        left.name.localeCompare(right.name),
      );

    const eligibilityRule = eligibilityRules.find(value =>
      value.leagueCode.trim().toLocaleUpperCase("en-US") === division,
    ) ?? null;
    const eligibilityPlayers = roster.map(player => {
      const locked = lock.phase !== "live" ? lockResult(lock, player.sprocketPlayerId, division) : null;
      const events = eligibilityEvents.filter(event => event.playerId === player.sprocketPlayerId);
      const decay = eligibilityRule
        ? buildEligibilityDecay(events, eligibilityRule.requirement, eligibilityToday)
        : [];
      const todayPoint = decay.find(point => point.isToday) ?? null;
      const eligible = locked ? locked.eligible : todayPoint?.eligible ??
        isEligibleForWeek(player.eligibleThrough, eligibilityWeekStart);
      return {
        sprocket_player_id: player.sprocketPlayerId,
        name: player.name,
        slot: player.slot ? player.slot.replace(/^PLAYER/i, "") : "—",
        points: locked ? locked.points : todayPoint?.points ?? player.currentScrimPoints,
        requirement: locked ? locked.requirement : eligibilityRule?.requirement ?? null,
        eligible,
      };
    });
    const eligibleCount = eligibilityPlayers.filter(player => player.eligible).length;

    const policy = divisionPolicy(division);
    const salaries = roster.map(player => player.salary);
    const teamSalary = teamSalaryFromKnownPlayers(division, salaries);
    const capSpace = capSpaceFromKnownPlayers(division, salaries);
    const countedSalaryIds = new Set(
      roster
        .filter(player => typeof player.salary === "number" && Number.isFinite(player.salary))
        .sort((left, right) =>
          (right.salary ?? Number.NEGATIVE_INFINITY) - (left.salary ?? Number.NEGATIVE_INFINITY) ||
          (left.slot ?? "").localeCompare(right.slot ?? "", "en-US", {numeric: true}),
        )
        .slice(0, policy.teamSalaryPlayers)
        .map(player => player.sprocketPlayerId),
    );

    const participationById = new Map(
      buildPlayoffParticipation(roster, matchGames, config.franchise_name, ncpRoundKeys)
        .map(value => [value.sprocketPlayerId, value]),
    );

    const divisionUsages = usages.filter(usage => {
      const code = divisionCode(usage.league);
      return code === division;
    });
    const slotUsage = usageActive
      ? buildSlotUsagePlayers(division, roster, divisionUsages)
      : [];
    const playoffUsage = usageActive && divisionUsages.length > 0
      ? assessPlayoffUsage(
          slotUsage.map(value => ({
            slot: value.slot,
            name: value.player.name,
            doublesRemaining: value.doublesRemaining,
            standardRemaining: value.standardRemaining,
            combinedRemaining: value.combinedRemaining,
          })),
          remainingMatchWeeks,
        )
      : null;

    const linked = roster.filter(player => Boolean(player.discordId)).length;
    const submitted = roster.filter(player =>
      Boolean(
        (player.discordId && submittedIds.has(player.discordId)) ||
        staffSubmittedPlayerIds.has(player.sprocketPlayerId),
      ),
    ).length;

    return {
      division,
      roster_count: roster.length,
      roster_limit: policy.rosterSlots,
      eligibility: {
        lock_phase: lock.phase,
        unknown: eligibilityPlayers.filter(player => player.eligible === null).length,
        eligible: eligibleCount,
        attention: Math.max(0, roster.length - eligibleCount),
        players: eligibilityPlayers,
      },
      salary: {
        team_salary: salaryNumber(teamSalary),
        cap: policy.salaryCap,
        cap_space: salaryNumber(capSpace),
        counted_players: Math.min(
          roster.filter(player => typeof player.salary === "number").length,
          policy.teamSalaryPlayers,
        ),
        salary_player_limit: policy.teamSalaryPlayers,
        players: roster.map(player => ({
          sprocket_player_id: player.sprocketPlayerId,
          name: player.name,
          slot: player.slot ? player.slot.replace(/^PLAYER/i, "") : "—",
          salary: player.salary,
          counted: countedSalaryIds.has(player.sprocketPlayerId),
        })),
      },
      playoff_participation: {
        requirement: 15,
        doubles_eligible: roster.filter(player => participationById.get(player.sprocketPlayerId)?.doubles.eligible).length,
        standard_eligible: roster.filter(player => participationById.get(player.sprocketPlayerId)?.standard.eligible).length,
        roster: roster.length,
        players: roster.map(player => {
          const participation = participationById.get(player.sprocketPlayerId);
          const emptyMode = {
            recordedGames: 0,
            ncpExcludedGames: 0,
            countedGames: 0,
            requirement: 15,
            remaining: 15,
            eligible: false,
          };
          const doubles = participation?.doubles ?? emptyMode;
          const standard = participation?.standard ?? emptyMode;
          return {
            sprocket_player_id: player.sprocketPlayerId,
            name: player.name,
            slot: player.slot ? player.slot.replace(/^PLAYER/i, "") : "—",
            doubles: {
              recorded_games: doubles.recordedGames,
              ncp_excluded_games: doubles.ncpExcludedGames,
              counted_games: doubles.countedGames,
              remaining: doubles.remaining,
              eligible: doubles.eligible,
            },
            standard: {
              recorded_games: standard.recordedGames,
              ncp_excluded_games: standard.ncpExcludedGames,
              counted_games: standard.countedGames,
              remaining: standard.remaining,
              eligible: standard.eligible,
            },
          };
        }),
      },
      playoff_usage: {
        active: usageActive,
        data_available: divisionUsages.length > 0,
        remaining_weeks: playoffUsage?.remainingWeeks ?? remainingMatchWeeks.length,
        match_weeks: playoffUsage?.matchWeeks ?? remainingMatchWeeks,
        can_finish: playoffUsage?.canFinish ?? null,
        reason: playoffUsage?.reason ?? null,
        required: {
          doubles: playoffUsage?.requiredDoubles ?? remainingMatchWeeks.length * 2,
          standard: playoffUsage?.requiredStandard ?? remainingMatchWeeks.length * 3,
          combined: playoffUsage?.requiredCombined ?? remainingMatchWeeks.length * 5,
        },
        capacity: {
          doubles: playoffUsage?.doublesCapacity ?? null,
          standard: playoffUsage?.standardCapacity ?? null,
          combined: playoffUsage?.combinedCapacity ?? null,
        },
        slots: slotUsage.map(value => ({
          slot: value.slot,
          name: value.player.name,
          doubles_remaining: value.doublesRemaining,
          standard_remaining: value.standardRemaining,
          combined_remaining: value.combinedRemaining,
        })),
      },
      slots: {
        filled: roster.length,
        limit: policy.rosterSlots,
        open: Math.max(0, policy.rosterSlots - roster.length),
      },
      high_usage: {
        active: usageActive,
        data_available: divisionUsages.length > 0,
        starts_on: S20_USAGE_REPORT_START_DATE,
        players: slotUsage.map(value => ({
          sprocket_player_id: value.player.sprocketPlayerId,
          name: value.player.name,
          slot: value.slot,
          high_usage: value.highUsage,
          doubles: {
            used: value.doublesUses,
            limit: value.doublesLimit,
            remaining: value.doublesRemaining,
          },
          standard: {
            used: value.standardUses,
            limit: value.standardLimit,
            remaining: value.standardRemaining,
          },
          combined: {
            used: value.totalUses,
            limit: value.combinedLimit,
            remaining: value.combinedRemaining,
          },
        })),
      },
      availability: {
        week_start: weekStart,
        submitted,
        missing: Math.max(0, roster.length - submitted),
        linked,
        roster: roster.length,
      },
    };
  });

  return Response.json({
    franchise: config.franchise_name,
    today,
    week_start: weekStart,
    visible_divisions: visibleDivisions,
    teams,
  });
}
