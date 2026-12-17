import {getEligibilityLockState, lockResult} from "../eligibility-lock";
import {
  divisionCode,
  isCompetitiveAvailabilityPlayer,
  type AvailabilityRosterPlayer,
} from "../availability/team";
import {getCachedGuildConfig} from "../config-cache";
import {buildEligibilityDecay, easternCalendarDate} from "../eligibility-decay";
import {currentLeagueWeekStart, isEligibleForWeek} from "../eligibility";
import {getEligibilityEvents, getLeagueEligibilityRules} from "../sprocket/eligibility-data";
import type {FranchisePlayer} from "../sprocket/players";
import type {Env} from "../types";
import {getPlayerProfileMetadata} from "../player-meta";
import {authenticateActivityRequest, isAuthResponse} from "./auth";
import {activityVisibleDivisions, getActivityAccess} from "./access";
import {getCurrentCompetitiveFranchiseRoster} from "./roster";

type DivisionFilter = "all" | "FL" | "AL" | "CL" | "ML";

function rosterShape(player: FranchisePlayer): AvailabilityRosterPlayer {
  return {
    sprocketPlayerId: player.sprocketPlayerId,
    discordUserId: player.discordId,
    name: player.name,
    division: divisionCode(player.skillGroup),
    salary: player.salary,
    slot: player.slot,
    staffPosition: player.staffPosition,
  };
}

function normalizeDivision(value: string | null): DivisionFilter | null {
  if (!value) return "all";
  const normalized = value.trim().toLocaleUpperCase("en-US");
  if (normalized === "ALL") return "all";
  if (normalized === "FL" || normalized === "AL" || normalized === "CL" || normalized === "ML") {
    return normalized;
  }
  return null;
}

export async function getTeamEligibility(request: Request, env: Env): Promise<Response> {
  const auth = await authenticateActivityRequest(request, env);
  if (isAuthResponse(auth)) return auth;

  const access = await getActivityAccess(env, auth);
  if (!access.rosterMember && !access.staff) {
    return Response.json(
      {error: "Your Discord account is not linked to the configured franchise."},
      {status: 403},
    );
  }
  const visibleDivisions = activityVisibleDivisions(access, auth.roleIds);
  if (visibleDivisions.length === 0) {
    return Response.json({error: "Hagrid could not determine which divisional team you can view."}, {status: 403});
  }

  const config = await getCachedGuildConfig(env, auth.guildId);
  if (!config) {
    return Response.json({error: "No franchise is configured for this Discord server."}, {status: 409});
  }

  const division = normalizeDivision(new URL(request.url).searchParams.get("division"));
  if (division === null) {
    return Response.json({error: "division must be all, FL, AL, CL, or ML."}, {status: 400});
  }
  if (division !== "all" && !visibleDivisions.some(visible => visible === division)) {
    return Response.json({error: "That divisional team is outside your Activity access scope."}, {status: 403});
  }

  const lock = await getEligibilityLockState(env);
  const [players, events, rules] = await Promise.all([
    getCurrentCompetitiveFranchiseRoster(env, auth.guildId),
    lock.phase === "live" ? getEligibilityEvents(env) : Promise.resolve([]),
    lock.phase === "live" ? getLeagueEligibilityRules(env) : Promise.resolve([]),
  ]);
  const metadata = await getPlayerProfileMetadata(
    env.DB,
    players.map(player => player.sprocketPlayerId),
  );

  const today = easternCalendarDate();
  const weekStart = currentLeagueWeekStart();

  const rows = players
    .map(player => ({player, roster: rosterShape(player)}))
    .filter(value => isCompetitiveAvailabilityPlayer(value.roster))
    .filter(value =>
      value.roster.division !== null &&
      visibleDivisions.some(visible => visible === value.roster.division) &&
      (division === "all" || value.roster.division === division)
    )
    .map(({player, roster}) => {
      const locked = lock.phase !== "live" ? lockResult(lock, player.sprocketPlayerId, roster.division) : null;
      const rule = rules.find(value =>
        roster.division
          ? value.leagueCode.toLocaleUpperCase("en-US") === roster.division
          : value.leagueName.localeCompare(player.skillGroup ?? "", "en-US", {sensitivity: "base"}) === 0,
      ) ?? null;

      const playerEvents = events.filter(event => event.playerId === player.sprocketPlayerId);
      const decay = rule ? buildEligibilityDecay(playerEvents, rule.requirement, today) : [];
      const todayPoint = decay.find(point => point.isToday) ?? null;

      return {
        sprocket_player_id: player.sprocketPlayerId,
        name: player.name,
        division: roster.division,
        slot: player.slot,
        salary: player.salary,
        current_scrim_points: locked ? locked.points : player.currentScrimPoints,
        calculated_current_points: locked ? locked.points : todayPoint?.points ?? 0,
        requirement: locked ? locked.requirement : rule?.requirement ?? null,
        current_week_eligible: locked ? locked.eligible : todayPoint?.eligible ?? false,
        source_week_eligible: locked ? locked.eligible : isEligibleForWeek(player.eligibleThrough, weekStart),
        eligible_through: locked ? null : player.eligibleThrough,
        source_as_of: locked ? lock.snapshot?.capturedAt ?? null : player.sourceAsOf,
        joined_date: metadata.get(player.sprocketPlayerId)?.joinedDate ?? null,
        seasons_played: metadata.get(player.sprocketPlayerId)?.seasonsPlayed ?? null,
        seasons: metadata.get(player.sprocketPlayerId)?.seasons ?? [],
      };
    })
    .sort((a, b) =>
      (a.division ?? "").localeCompare(b.division ?? "") ||
      (a.slot ?? "").localeCompare(b.slot ?? "", "en-US", {numeric: true}) ||
      a.name.localeCompare(b.name),
    );

  return Response.json({
    lock_phase: lock.phase,
    franchise: config.franchise_name,
    today,
    week_start: weekStart,
    division,
    visible_divisions: visibleDivisions,
    players: rows,
  });
}
