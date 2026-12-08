import {divisionCode, isCompetitiveAvailabilityPlayer} from "../availability/team.ts";
import {parseAvailabilityImport} from "../availability/text-import.ts";
import type {Env} from "../types";
import {activityVisibleDivisions, getActivityAccess} from "./access";
import {
  AVAILABILITY_END_MINUTE,
  AVAILABILITY_RESOLUTION_MINUTES,
  AVAILABILITY_START_MINUTE,
  validAvailabilityWeekStart,
} from "./availability";
import {authenticateActivityRequest, isAuthResponse} from "./auth";
import {getCurrentCompetitiveFranchiseRoster} from "./roster";

interface ImportBody {
  week_start?: unknown;
  text?: unknown;
  commit?: unknown;
}

function error(message: string, status = 400): Response {
  return Response.json({error: message}, {status});
}

export async function importTeamAvailability(request: Request, env: Env): Promise<Response> {
  const auth = await authenticateActivityRequest(request, env);
  if (isAuthResponse(auth)) return auth;

  const access = await getActivityAccess(env, auth);
  if (!access.captainPlus) {
    return error("Only current franchise Captain+ staff can enter availability for other players.", 403);
  }

  let body: ImportBody;
  try {
    body = await request.json() as ImportBody;
  } catch {
    return error("Invalid JSON body.");
  }

  if (typeof body.week_start !== "string" || !validAvailabilityWeekStart(body.week_start)) {
    return error("week_start must be a Monday in YYYY-MM-DD format.");
  }
  if (typeof body.text !== "string" || body.text.trim() === "") {
    return error("Paste or type at least one player availability block.");
  }
  if (body.text.length > 12_000) return error("Availability text is too long.");

  const weekStart = body.week_start;
  const importText = body.text;
  const visibleDivisions = activityVisibleDivisions(access, auth.roleIds);
  const roster = (await getCurrentCompetitiveFranchiseRoster(env, auth.guildId))
    .map(player => ({
      sprocketPlayerId: player.sprocketPlayerId,
      name: player.name,
      division: divisionCode(player.skillGroup),
      salary: player.salary,
      slot: player.slot,
      staffPosition: player.staffPosition,
      discordUserId: player.discordId,
    }))
    .filter(isCompetitiveAvailabilityPlayer)
    .filter(player => player.division !== null && visibleDivisions.some(value => value === player.division));

  const parsed = parseAvailabilityImport(
    importText,
    roster.map(player => ({
      sprocketPlayerId: player.sprocketPlayerId,
      name: player.name,
    })),
    AVAILABILITY_START_MINUTE,
    AVAILABILITY_END_MINUTE,
    AVAILABILITY_RESOLUTION_MINUTES,
  );

  const commit = body.commit === true;
  if (commit && parsed.errors.length > 0) {
    return Response.json({
      ok: false,
      committed: false,
      errors: parsed.errors,
      entries: parsed.entries,
    }, {status: 409});
  }
  if (commit && parsed.entries.length === 0) {
    return error("No player availability could be parsed.");
  }

  if (commit) {
    const statements = parsed.entries.map(entry =>
      env.DB.prepare(
        `INSERT INTO availability_staff_entries (
           guild_id, week_start, sprocket_player_id, slots_json,
           entered_by_discord_id, source_text, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
         ON CONFLICT(guild_id, week_start, sprocket_player_id)
         DO UPDATE SET
           slots_json = excluded.slots_json,
           entered_by_discord_id = excluded.entered_by_discord_id,
           source_text = excluded.source_text,
           updated_at = CURRENT_TIMESTAMP`,
      ).bind(
        auth.guildId,
        weekStart,
        entry.sprocketPlayerId,
        JSON.stringify(entry.slots),
        auth.userId,
        entry.sourceLines.join("\n"),
      ),
    );
    const results = await env.DB.batch(statements);
    if (results.some(result => !result.success)) {
      throw new Error("D1 rejected one or more captain-entered availability submissions.");
    }
  }

  return Response.json({
    ok: true,
    committed: commit,
    week_start: weekStart,
    entries: parsed.entries,
    errors: parsed.errors,
  });
}
