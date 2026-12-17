import {getEligibilityLockState, lockResult} from "../eligibility-lock";
import {S20_ELIGIBILITY_SALARY_LOCK_DATE} from "../season-policy";
import {
  aggregateTeamAvailability,
  divisionCode,
  type AvailabilityRosterPlayer,
  type AvailabilitySubmission,
  type DivisionCode,
} from "../availability/team";
import {isEligibleForWeek} from "../eligibility";
import type {Env} from "../types";
import {getPlayerProfileMetadata} from "../player-meta";
import {getCurrentCompetitiveFranchiseRoster} from "./roster";
import {activityVisibleDivisions, getActivityAccess} from "./access";
import {
  AVAILABILITY_END_MINUTE,
  AVAILABILITY_RESOLUTION_MINUTES,
  AVAILABILITY_START_MINUTE,
  parseAvailabilitySlots,
  requestedAvailabilityWeek,
  validAvailabilityWeekStart,
} from "./availability";
import {authenticateActivityRequest, isAuthResponse} from "./auth";

interface SubmissionRow {
  discord_user_id: string;
  slots_json: string;
  updated_at: string;
}

interface StaffSubmissionRow {
  sprocket_player_id: string;
  slots_json: string;
  entered_by_discord_id: string;
  updated_at: string;
}

const DIVISIONS = new Set<DivisionCode>(["FL", "AL", "CL", "ML", "PL"]);

function parseDivision(request: Request): DivisionCode | null | Response {
  const raw = new URL(request.url).searchParams.get("division")?.trim() ?? "";
  if (!raw || raw.toLocaleLowerCase("en-US") === "all") return null;
  const normalized = raw.toLocaleUpperCase("en-US") as DivisionCode;
  if (!DIVISIONS.has(normalized)) {
    return Response.json({error: "division must be FL, AL, CL, ML, PL, or all."}, {status: 400});
  }
  return normalized;
}

function submission(row: SubmissionRow): AvailabilitySubmission | null {
  try {
    const slots = parseAvailabilitySlots(JSON.parse(row.slots_json));
    if (!slots) return null;
    return {
      discordUserId: row.discord_user_id,
      sprocketPlayerId: null,
      source: "player",
      enteredByDiscordId: row.discord_user_id,
      slots,
      updatedAt: row.updated_at,
    };
  } catch {
    return null;
  }
}

function staffSubmission(row: StaffSubmissionRow): AvailabilitySubmission | null {
  try {
    const slots = parseAvailabilitySlots(JSON.parse(row.slots_json));
    if (!slots) return null;
    return {
      discordUserId: null,
      sprocketPlayerId: row.sprocket_player_id,
      source: "staff",
      enteredByDiscordId: row.entered_by_discord_id,
      slots,
      updatedAt: row.updated_at,
    };
  } catch {
    return null;
  }
}

export async function getTeamAvailability(request: Request, env: Env): Promise<Response> {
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

  const weekStart = requestedAvailabilityWeek(request);
  if (weekStart instanceof Response) return weekStart;
  const division = parseDivision(request);
  if (division instanceof Response) return division;
  if (division && !visibleDivisions.some(value => value === division)) {
    return Response.json({error: "That divisional team is outside your Activity access scope."}, {status: 403});
  }

  const [rosterPlayers, submissionResult, staffSubmissionResult] = await Promise.all([
    getCurrentCompetitiveFranchiseRoster(env, auth.guildId),
    env.DB.prepare(
      `SELECT discord_user_id, slots_json, updated_at
       FROM availability_submissions
       WHERE guild_id = ? AND week_start = ?`,
    ).bind(auth.guildId, weekStart).all<SubmissionRow>(),
    env.DB.prepare(
      `SELECT sprocket_player_id, slots_json, entered_by_discord_id, updated_at
       FROM availability_staff_entries
       WHERE guild_id = ? AND week_start = ?`,
    ).bind(auth.guildId, weekStart).all<StaffSubmissionRow>(),
  ]);

  const roster: AvailabilityRosterPlayer[] = rosterPlayers
    .map(player => ({
      sprocketPlayerId: player.sprocketPlayerId,
      discordUserId: player.discordId,
      name: player.name,
      division: divisionCode(player.skillGroup),
      salary: player.salary,
      slot: player.slot,
      staffPosition: player.staffPosition,
    }))
    .filter(player => player.division !== null && visibleDivisions.some(value => value === player.division));
  const submissions = [
    ...submissionResult.results.map(submission),
    ...staffSubmissionResult.results.map(staffSubmission),
  ].filter((value): value is AvailabilitySubmission => value !== null);

  const summary = aggregateTeamAvailability(
    roster,
    submissions,
    AVAILABILITY_START_MINUTE,
    AVAILABILITY_END_MINUTE,
    AVAILABILITY_RESOLUTION_MINUTES,
    division,
  );
  const metadata = await getPlayerProfileMetadata(
    env.DB,
    summary.players.map(player => player.sprocketPlayerId),
  );
  const rosterById = new Map(rosterPlayers.map(player => [player.sprocketPlayerId, player]));
  const lock = await getEligibilityLockState(env);
  const useLock = lock.phase !== "live" && weekStart >= S20_ELIGIBILITY_SALARY_LOCK_DATE;
  const withMetadata = (player: typeof summary.players[number]) => ({
    ...player,
    eligibilityLockPhase: useLock ? lock.phase : "live",
    eligibleForWeek: useLock ? lockResult(lock, player.sprocketPlayerId, player.division).eligible : isEligibleForWeek(
      rosterById.get(player.sprocketPlayerId)?.eligibleThrough ?? null,
      weekStart,
    ),
    joined_date: metadata.get(player.sprocketPlayerId)?.joinedDate ?? null,
    seasons_played: metadata.get(player.sprocketPlayerId)?.seasonsPlayed ?? null,
    seasons: metadata.get(player.sprocketPlayerId)?.seasons ?? [],
  });

  return Response.json({
    week_start: weekStart,
    division: division ?? "all",
    can_copy_overlaps: access.captainPlus,
    can_manage_availability: access.captainPlus,
    visible_divisions: visibleDivisions,
    window: {
      start_minute: AVAILABILITY_START_MINUTE,
      end_minute: AVAILABILITY_END_MINUTE,
      base_resolution_minutes: AVAILABILITY_RESOLUTION_MINUTES,
    },
    ...summary,
    players: summary.players.map(withMetadata),
    missing: summary.missing.map(withMetadata),
  });
}


interface RemoveAvailabilityBody {
  week_start?: unknown;
  sprocket_player_id?: unknown;
}

export async function removeTeamPlayerAvailability(request: Request, env: Env): Promise<Response> {
  const auth = await authenticateActivityRequest(request, env);
  if (isAuthResponse(auth)) return auth;

  const access = await getActivityAccess(env, auth);
  if (!access.captainPlus) {
    return Response.json(
      {error: "Only current franchise Captain/AGM/GM/FM staff can remove team availability."},
      {status: 403},
    );
  }

  let body: RemoveAvailabilityBody;
  try {
    body = await request.json() as RemoveAvailabilityBody;
  } catch {
    return Response.json({error: "Request body must be valid JSON."}, {status: 400});
  }

  const weekStart = typeof body.week_start === "string" ? body.week_start.trim() : "";
  const playerId = typeof body.sprocket_player_id === "string"
    ? body.sprocket_player_id.trim()
    : "";
  if (!validAvailabilityWeekStart(weekStart)) {
    return Response.json({error: "week_start must be a Monday in YYYY-MM-DD format."}, {status: 400});
  }
  if (!playerId) {
    return Response.json({error: "sprocket_player_id is required."}, {status: 400});
  }

  const rosterPlayers = await getCurrentCompetitiveFranchiseRoster(env, auth.guildId);
  const player = rosterPlayers.find(value => value.sprocketPlayerId === playerId) ?? null;
  if (!player) {
    return Response.json(
      {error: "That player is no longer on the current competitive roster. Their stored availability is already excluded from Team Availability and copy output."},
      {status: 404},
    );
  }

  const playerDivision = divisionCode(player.skillGroup);
  const visibleDivisions = activityVisibleDivisions(access, auth.roleIds);
  if (!playerDivision || playerDivision === "PL" || !visibleDivisions.includes(playerDivision)) {
    return Response.json({error: "That player is outside your Activity access scope."}, {status: 403});
  }

  const statements = [
    env.DB.prepare(
      `DELETE FROM availability_staff_entries
       WHERE guild_id = ? AND week_start = ? AND sprocket_player_id = ?`,
    ).bind(auth.guildId, weekStart, playerId),
  ];
  if (player.discordId) {
    statements.push(
      env.DB.prepare(
        `DELETE FROM availability_submissions
         WHERE guild_id = ? AND week_start = ? AND discord_user_id = ?`,
      ).bind(auth.guildId, weekStart, player.discordId),
    );
  }

  await env.DB.batch(statements);
  return Response.json({
    ok: true,
    week_start: weekStart,
    sprocket_player_id: playerId,
    name: player.name,
  });
}
