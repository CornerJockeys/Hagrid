import type {RawScoutingLine} from "../scouting/calculate";
import type {SprocketFranchise} from "../sprocket/franchises";
import type {FranchisePlayer} from "../sprocket/players";
import type {RoleUsage} from "../sprocket/role-usages";
import type {D1PreparedStatement, Env} from "../types";
import type {
  LeaguePlayerRow,
  LeagueScrimStatRow,
  LeagueTeamRow,
  LeagueUsageRow,
} from "./db";

export type PreviousLeaguePlayer = LeaguePlayerRow;

export interface BulkPromotionInput {
  teams: SprocketFranchise[];
  players: FranchisePlayer[];
  usages: RoleUsage[];
  scrimStats: RawScoutingLine[];
  previousTeams: LeagueTeamRow[];
  previousPlayers: LeaguePlayerRow[];
  previousUsages: LeagueUsageRow[];
  previousScrimStats: LeagueScrimStatRow[];
  sourceHash: string;
  sourceAsOf: string | null;
  now: string;
}

export interface LeagueSnapshotDelta {
  removedTeamNames: string[];
  upsertTeams: SprocketFranchise[];
  removedPlayerIds: string[];
  upsertPlayers: FranchisePlayer[];
  removedUsageKeys: Array<{
    teamName: string;
    seasonNumber: number;
    league: string;
    role: string;
  }>;
  upsertUsages: RoleUsage[];
  removedScrimKeys: Array<{
    sprocketPlayerId: string;
    mode: string;
  }>;
  upsertScrimStats: RawScoutingLine[];
}

export interface LeaguePromotionSummary {
  teamsRemoved: number;
  teamsUpserted: number;
  playersRemoved: number;
  playersUpserted: number;
  usagesRemoved: number;
  usagesUpserted: number;
  scrimStatsRemoved: number;
  scrimStatsUpserted: number;
  historyClosed: number;
  historyInserted: number;
}

function playerStateKey(player: FranchisePlayer | LeaguePlayerRow): string {
  if ("sprocket_player_id" in player) {
    return JSON.stringify([
      player.sprocket_player_id,
      player.member_id,
      player.discord_id,
      player.name,
      player.salary,
      player.skill_group,
      player.game_id,
      player.game_title,
      player.franchise_name,
      player.staff_position,
      player.slot,
      player.current_scrim_points,
      player.eligible_through,
    ]);
  }

  return JSON.stringify([
    player.sprocketPlayerId,
    player.memberId,
    player.discordId,
    player.name,
    player.salary,
    player.skillGroup,
    player.gameId,
    player.gameTitle,
    player.franchise,
    player.staffPosition,
    player.slot,
    player.currentScrimPoints,
    player.eligibleThrough,
  ]);
}

function teamStateKey(team: SprocketFranchise | LeagueTeamRow): string {
  if ("franchise_name" in team) {
    return JSON.stringify([
      team.franchise_code,
      team.conference,
      team.super_division,
      team.division,
    ]);
  }
  return JSON.stringify([
    team.code,
    team.conference,
    team.superDivision,
    team.division,
  ]);
}

function usageIdentity(value: RoleUsage | LeagueUsageRow): string {
  return "team_name" in value
    ? [value.team_name, value.season_number, value.league, value.role].join("\u0000")
    : [value.teamName, value.seasonNumber, value.league, value.role].join("\u0000");
}

function usageStateKey(value: RoleUsage | LeagueUsageRow): string {
  return "team_name" in value
    ? JSON.stringify([value.doubles_uses, value.standard_uses, value.total_uses])
    : JSON.stringify([value.doublesUses, value.standardUses, value.totalUses]);
}

function scrimIdentity(value: RawScoutingLine | LeagueScrimStatRow): string {
  return "sprocket_player_id" in value
    ? `${value.sprocket_player_id}\u0000${value.mode}`
    : `${value.sprocketPlayerId}\u0000${value.mode}`;
}

function scrimStateKey(value: RawScoutingLine | LeagueScrimStatRow): string {
  return "sprocket_player_id" in value
    ? JSON.stringify([
        value.league,
        value.games,
        value.win_pct,
        value.score,
        value.sprocket,
        value.dpi,
        value.opi,
        value.goals,
        value.assists,
        value.saves,
        value.shots,
        value.demos,
      ])
    : JSON.stringify([
        value.league,
        value.games,
        value.winPct,
        value.score,
        value.sprocket,
        value.dpi,
        value.opi,
        value.goals,
        value.assists,
        value.saves,
        value.shots,
        value.demos,
      ]);
}

export function buildLeagueSnapshotDelta(input: Pick<
  BulkPromotionInput,
  | "teams"
  | "players"
  | "usages"
  | "scrimStats"
  | "previousTeams"
  | "previousPlayers"
  | "previousUsages"
  | "previousScrimStats"
>): LeagueSnapshotDelta {
  const previousTeams = new Map(input.previousTeams.map(value => [value.franchise_name, value]));
  const nextTeams = new Map(input.teams.map(value => [value.name, value]));
  const previousPlayers = new Map(input.previousPlayers.map(value => [value.sprocket_player_id, value]));
  const nextPlayers = new Map(input.players.map(value => [value.sprocketPlayerId, value]));
  const previousUsages = new Map(input.previousUsages.map(value => [usageIdentity(value), value]));
  const nextUsages = new Map(input.usages.map(value => [usageIdentity(value), value]));
  const previousScrims = new Map(input.previousScrimStats.map(value => [scrimIdentity(value), value]));
  const nextScrims = new Map(input.scrimStats.map(value => [scrimIdentity(value), value]));

  return {
    removedTeamNames: input.previousTeams
      .filter(value => !nextTeams.has(value.franchise_name))
      .map(value => value.franchise_name),
    upsertTeams: input.teams.filter(value => {
      const previous = previousTeams.get(value.name);
      return !previous || teamStateKey(previous) !== teamStateKey(value);
    }),
    removedPlayerIds: input.previousPlayers
      .filter(value => !nextPlayers.has(value.sprocket_player_id))
      .map(value => value.sprocket_player_id),
    upsertPlayers: input.players.filter(value => {
      const previous = previousPlayers.get(value.sprocketPlayerId);
      return !previous || playerStateKey(previous) !== playerStateKey(value);
    }),
    removedUsageKeys: input.previousUsages
      .filter(value => !nextUsages.has(usageIdentity(value)))
      .map(value => ({
        teamName: value.team_name,
        seasonNumber: value.season_number,
        league: value.league,
        role: value.role,
      })),
    upsertUsages: input.usages.filter(value => {
      const previous = previousUsages.get(usageIdentity(value));
      return !previous || usageStateKey(previous) !== usageStateKey(value);
    }),
    removedScrimKeys: input.previousScrimStats
      .filter(value => !nextScrims.has(scrimIdentity(value)))
      .map(value => ({
        sprocketPlayerId: value.sprocket_player_id,
        mode: value.mode,
      })),
    upsertScrimStats: input.scrimStats.filter(value => {
      const previous = previousScrims.get(scrimIdentity(value));
      return !previous || scrimStateKey(previous) !== scrimStateKey(value);
    }),
  };
}

function changedHistory(
  previousPlayers: LeaguePlayerRow[],
  nextPlayers: FranchisePlayer[],
): {closeIds: string[]; insertPlayers: FranchisePlayer[]} {
  const previous = new Map(previousPlayers.map(player => [player.sprocket_player_id, player]));
  const next = new Map(nextPlayers.map(player => [player.sprocketPlayerId, player]));
  const closeIds: string[] = [];
  const insertPlayers: FranchisePlayer[] = [];

  for (const old of previousPlayers) {
    const current = next.get(old.sprocket_player_id);
    if (!current || playerStateKey(old) !== playerStateKey(current)) {
      closeIds.push(old.sprocket_player_id);
    }
  }

  for (const current of nextPlayers) {
    const old = previous.get(current.sprocketPlayerId);
    if (!old || playerStateKey(old) !== playerStateKey(current)) {
      insertPlayers.push(current);
    }
  }

  return {closeIds, insertPlayers};
}

function teamsStatement(
  env: Env,
  teams: SprocketFranchise[],
  now: string,
): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO league_teams_current (
       franchise_name, franchise_code, conference, super_division, division, refreshed_at
     )
     SELECT
       json_extract(value, '$.name'),
       json_extract(value, '$.code'),
       json_extract(value, '$.conference'),
       json_extract(value, '$.superDivision'),
       json_extract(value, '$.division'),
       ?2
     FROM json_each(?1)
     WHERE true
     ON CONFLICT(franchise_name) DO UPDATE SET
       franchise_code = excluded.franchise_code,
       conference = excluded.conference,
       super_division = excluded.super_division,
       division = excluded.division,
       refreshed_at = excluded.refreshed_at`,
  ).bind(JSON.stringify(teams), now);
}

function playersStatement(
  env: Env,
  players: FranchisePlayer[],
  now: string,
): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO league_players_current (
       sprocket_player_id, member_id, discord_id, name, salary, skill_group, game_id,
       game_title, franchise_name, staff_position, slot, current_scrim_points,
       eligible_through, source_as_of, refreshed_at
     )
     SELECT
       json_extract(value, '$.sprocketPlayerId'),
       json_extract(value, '$.memberId'),
       json_extract(value, '$.discordId'),
       json_extract(value, '$.name'),
       json_extract(value, '$.salary'),
       json_extract(value, '$.skillGroup'),
       json_extract(value, '$.gameId'),
       json_extract(value, '$.gameTitle'),
       json_extract(value, '$.franchise'),
       json_extract(value, '$.staffPosition'),
       json_extract(value, '$.slot'),
       COALESCE(json_extract(value, '$.currentScrimPoints'), 0),
       json_extract(value, '$.eligibleThrough'),
       json_extract(value, '$.sourceAsOf'),
       ?2
     FROM json_each(?1)
     WHERE true
     ON CONFLICT(sprocket_player_id) DO UPDATE SET
       member_id = excluded.member_id,
       discord_id = excluded.discord_id,
       name = excluded.name,
       salary = excluded.salary,
       skill_group = excluded.skill_group,
       game_id = excluded.game_id,
       game_title = excluded.game_title,
       franchise_name = excluded.franchise_name,
       staff_position = excluded.staff_position,
       slot = excluded.slot,
       current_scrim_points = excluded.current_scrim_points,
       eligible_through = excluded.eligible_through,
       source_as_of = excluded.source_as_of,
       refreshed_at = excluded.refreshed_at`,
  ).bind(JSON.stringify(players), now);
}

function usagesStatement(
  env: Env,
  usages: RoleUsage[],
  now: string,
): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO league_role_usage_current (
       team_name, season_number, league, role, doubles_uses, standard_uses,
       total_uses, source_as_of, refreshed_at
     )
     SELECT
       json_extract(value, '$.teamName'),
       json_extract(value, '$.seasonNumber'),
       json_extract(value, '$.league'),
       json_extract(value, '$.role'),
       COALESCE(json_extract(value, '$.doublesUses'), 0),
       COALESCE(json_extract(value, '$.standardUses'), 0),
       COALESCE(json_extract(value, '$.totalUses'), 0),
       json_extract(value, '$.sourceAsOf'),
       ?2
     FROM json_each(?1)
     WHERE true
     ON CONFLICT(team_name, season_number, league, role) DO UPDATE SET
       doubles_uses = excluded.doubles_uses,
       standard_uses = excluded.standard_uses,
       total_uses = excluded.total_uses,
       source_as_of = excluded.source_as_of,
       refreshed_at = excluded.refreshed_at`,
  ).bind(JSON.stringify(usages), now);
}

function scrimStatement(
  env: Env,
  stats: RawScoutingLine[],
  now: string,
): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO league_scrim_stats_current (
       sprocket_player_id, mode, league, games, win_pct, score, sprocket, dpi, opi,
       goals, assists, saves, shots, demos, refreshed_at
     )
     SELECT
       json_extract(value, '$.sprocketPlayerId'),
       json_extract(value, '$.mode'),
       json_extract(value, '$.league'),
       COALESCE(json_extract(value, '$.games'), 0),
       json_extract(value, '$.winPct'),
       json_extract(value, '$.score'),
       json_extract(value, '$.sprocket'),
       json_extract(value, '$.dpi'),
       json_extract(value, '$.opi'),
       json_extract(value, '$.goals'),
       json_extract(value, '$.assists'),
       json_extract(value, '$.saves'),
       json_extract(value, '$.shots'),
       json_extract(value, '$.demos'),
       ?2
     FROM json_each(?1)
     WHERE true
     ON CONFLICT(sprocket_player_id, mode) DO UPDATE SET
       league = excluded.league,
       games = excluded.games,
       win_pct = excluded.win_pct,
       score = excluded.score,
       sprocket = excluded.sprocket,
       dpi = excluded.dpi,
       opi = excluded.opi,
       goals = excluded.goals,
       assists = excluded.assists,
       saves = excluded.saves,
       shots = excluded.shots,
       demos = excluded.demos,
       refreshed_at = excluded.refreshed_at`,
  ).bind(JSON.stringify(stats), now);
}

function deleteTeamsStatement(env: Env, names: string[]): D1PreparedStatement {
  return env.DB.prepare(
    `DELETE FROM league_teams_current
     WHERE franchise_name IN (SELECT value FROM json_each(?1))`,
  ).bind(JSON.stringify(names));
}

function deletePlayersStatement(env: Env, ids: string[]): D1PreparedStatement {
  return env.DB.prepare(
    `DELETE FROM league_players_current
     WHERE sprocket_player_id IN (SELECT value FROM json_each(?1))`,
  ).bind(JSON.stringify(ids));
}

function deleteUsagesStatement(
  env: Env,
  keys: LeagueSnapshotDelta["removedUsageKeys"],
): D1PreparedStatement {
  return env.DB.prepare(
    `DELETE FROM league_role_usage_current
     WHERE EXISTS (
       SELECT 1
       FROM json_each(?1) removed
       WHERE league_role_usage_current.team_name = json_extract(removed.value, '$.teamName')
         AND league_role_usage_current.season_number = json_extract(removed.value, '$.seasonNumber')
         AND league_role_usage_current.league = json_extract(removed.value, '$.league')
         AND league_role_usage_current.role = json_extract(removed.value, '$.role')
     )`,
  ).bind(JSON.stringify(keys));
}

function deleteScrimStatsStatement(
  env: Env,
  keys: LeagueSnapshotDelta["removedScrimKeys"],
): D1PreparedStatement {
  return env.DB.prepare(
    `DELETE FROM league_scrim_stats_current
     WHERE EXISTS (
       SELECT 1
       FROM json_each(?1) removed
       WHERE league_scrim_stats_current.sprocket_player_id =
             json_extract(removed.value, '$.sprocketPlayerId')
         AND league_scrim_stats_current.mode = json_extract(removed.value, '$.mode')
     )`,
  ).bind(JSON.stringify(keys));
}

function historyCloseStatement(
  env: Env,
  ids: string[],
  now: string,
): D1PreparedStatement {
  return env.DB.prepare(
    `UPDATE league_player_history
     SET valid_to = ?2
     WHERE valid_to IS NULL
       AND sprocket_player_id IN (SELECT value FROM json_each(?1))`,
  ).bind(JSON.stringify(ids), now);
}

function historyInsertStatement(
  env: Env,
  players: FranchisePlayer[],
  sourceHash: string,
  now: string,
): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO league_player_history (
       sprocket_player_id, member_id, discord_id, name, salary, skill_group, game_id,
       game_title, franchise_name, staff_position, slot, current_scrim_points,
       eligible_through, source_as_of, source_hash, valid_from
     )
     SELECT
       json_extract(value, '$.sprocketPlayerId'),
       json_extract(value, '$.memberId'),
       json_extract(value, '$.discordId'),
       json_extract(value, '$.name'),
       json_extract(value, '$.salary'),
       json_extract(value, '$.skillGroup'),
       json_extract(value, '$.gameId'),
       json_extract(value, '$.gameTitle'),
       json_extract(value, '$.franchise'),
       json_extract(value, '$.staffPosition'),
       json_extract(value, '$.slot'),
       COALESCE(json_extract(value, '$.currentScrimPoints'), 0),
       json_extract(value, '$.eligibleThrough'),
       json_extract(value, '$.sourceAsOf'),
       ?2,
       ?3
     FROM json_each(?1)`,
  ).bind(JSON.stringify(players), sourceHash, now);
}

export async function promoteLeagueSnapshotBulk(
  env: Env,
  input: BulkPromotionInput,
): Promise<LeaguePromotionSummary> {
  const history = changedHistory(input.previousPlayers, input.players);
  const delta = buildLeagueSnapshotDelta(input);
  const statements: D1PreparedStatement[] = [];

  if (history.closeIds.length > 0) {
    statements.push(historyCloseStatement(env, history.closeIds, input.now));
  }
  if (history.insertPlayers.length > 0) {
    statements.push(
      historyInsertStatement(env, history.insertPlayers, input.sourceHash, input.now),
    );
  }

  if (delta.removedTeamNames.length > 0) {
    statements.push(deleteTeamsStatement(env, delta.removedTeamNames));
  }
  if (delta.upsertTeams.length > 0) {
    statements.push(teamsStatement(env, delta.upsertTeams, input.now));
  }
  if (delta.removedPlayerIds.length > 0) {
    statements.push(deletePlayersStatement(env, delta.removedPlayerIds));
  }
  if (delta.upsertPlayers.length > 0) {
    statements.push(playersStatement(env, delta.upsertPlayers, input.now));
  }
  if (delta.removedUsageKeys.length > 0) {
    statements.push(deleteUsagesStatement(env, delta.removedUsageKeys));
  }
  if (delta.upsertUsages.length > 0) {
    statements.push(usagesStatement(env, delta.upsertUsages, input.now));
  }
  if (delta.removedScrimKeys.length > 0) {
    statements.push(deleteScrimStatsStatement(env, delta.removedScrimKeys));
  }
  if (delta.upsertScrimStats.length > 0) {
    statements.push(scrimStatement(env, delta.upsertScrimStats, input.now));
  }

  statements.push(
    env.DB.prepare(
      `INSERT INTO league_snapshot_state (
         singleton, source_hash, refreshed_at, checked_at, source_as_of, team_count,
         player_count, scrim_stat_count, usage_count
       ) VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(singleton) DO UPDATE SET
         source_hash = excluded.source_hash,
         refreshed_at = excluded.refreshed_at,
         checked_at = excluded.checked_at,
         source_as_of = excluded.source_as_of,
         team_count = excluded.team_count,
         player_count = excluded.player_count,
         scrim_stat_count = excluded.scrim_stat_count,
         usage_count = excluded.usage_count`,
    ).bind(
      input.sourceHash,
      input.now,
      input.now,
      input.sourceAsOf,
      input.teams.length,
      input.players.length,
      input.scrimStats.length,
      input.usages.length,
    ),
  );

  const summary: LeaguePromotionSummary = {
    teamsRemoved: delta.removedTeamNames.length,
    teamsUpserted: delta.upsertTeams.length,
    playersRemoved: delta.removedPlayerIds.length,
    playersUpserted: delta.upsertPlayers.length,
    usagesRemoved: delta.removedUsageKeys.length,
    usagesUpserted: delta.upsertUsages.length,
    scrimStatsRemoved: delta.removedScrimKeys.length,
    scrimStatsUpserted: delta.upsertScrimStats.length,
    historyClosed: history.closeIds.length,
    historyInserted: history.insertPlayers.length,
  };

  try {
    const results = await env.DB.batch(statements);
    const rejected = results
      .map((result, index) => ({index, result}))
      .filter(({result}) => !result.success);

    if (rejected.length > 0) {
      console.error(
        "D1 rejected league snapshot delta promotion statements.",
        JSON.stringify(
          rejected.map(({index, result}) => ({
            statementIndex: index,
            success: result.success,
            error: "error" in result ? result.error : undefined,
            meta: "meta" in result ? result.meta : undefined,
          })),
        ),
      );
      throw new Error("D1 rejected the league snapshot delta promotion.");
    }

    return summary;
  } catch (error) {
    const details =
      error instanceof Error
        ? {
            name: error.name,
            message: error.message,
            stack: error.stack,
            cause: error.cause instanceof Error
              ? {
                  name: error.cause.name,
                  message: error.cause.message,
                  stack: error.cause.stack,
                }
              : error.cause == null
                ? undefined
                : String(error.cause),
          }
        : {value: String(error)};

    console.error(
      "League snapshot D1 delta batch threw.",
      JSON.stringify({
        details,
        statementCount: statements.length,
        ...summary,
        teamCount: input.teams.length,
        playerCount: input.players.length,
        usageCount: input.usages.length,
        scrimStatCount: input.scrimStats.length,
      }),
    );
    throw error;
  }
}
