import {divisionCode} from "../availability/team.ts";
import type {PlayerMatchGame} from "../sprocket/match-stats.ts";
import type {D1Database} from "../types";

export const S20_PLAYOFF_GAME_REQUIREMENT = 15;

interface NcpRoundRow {
  match_id: string | null;
  round_ids_json: string;
  voided_at: string | null;
}

export interface PlayoffModeParticipation {
  recordedGames: number;
  ncpExcludedGames: number;
  countedGames: number;
  requirement: number;
  remaining: number;
  eligible: boolean;
}

export interface PlayoffParticipation {
  sprocketPlayerId: string;
  doubles: PlayoffModeParticipation;
  standard: PlayoffModeParticipation;
}

function sameText(left: string, right: string): boolean {
  return left.trim().localeCompare(right.trim(), "en-US", {sensitivity: "base"}) === 0;
}

export function ncpRoundKeysFromRows(rows: readonly NcpRoundRow[]): Set<string> {
  const keys = new Set<string>();
  for (const row of rows) {
    if (row.voided_at || !row.match_id) continue;
    let roundIds: unknown;
    try {
      roundIds = JSON.parse(row.round_ids_json);
    } catch {
      continue;
    }
    if (!Array.isArray(roundIds)) continue;
    for (const roundId of roundIds) {
      if (typeof roundId !== "string" || !roundId.trim()) continue;
      keys.add(`${row.match_id}|${roundId.trim()}`);
    }
  }
  return keys;
}

export async function getApprovedNcpRoundKeys(
  db: D1Database,
  franchiseName: string,
  seasonNumber: number,
): Promise<Set<string>> {
  const result = await db.prepare(
    `SELECT match_id, round_ids_json, voided_at
     FROM ncp_records
     WHERE LOWER(franchise_name) = LOWER(?)
       AND season_number = ?
       AND status = 'approved'
       AND voided_at IS NULL
       AND match_id IS NOT NULL`,
  ).bind(franchiseName, seasonNumber).all<NcpRoundRow>();

  return ncpRoundKeysFromRows(result.results);
}

function modeParticipation(
  recorded: ReadonlySet<string>,
  excluded: ReadonlySet<string>,
): PlayoffModeParticipation {
  const recordedGames = recorded.size;
  const ncpExcludedGames = excluded.size;
  const countedGames = Math.max(0, recordedGames - ncpExcludedGames);
  return {
    recordedGames,
    ncpExcludedGames,
    countedGames,
    requirement: S20_PLAYOFF_GAME_REQUIREMENT,
    remaining: Math.max(0, S20_PLAYOFF_GAME_REQUIREMENT - countedGames),
    eligible: countedGames >= S20_PLAYOFF_GAME_REQUIREMENT,
  };
}

export function buildPlayoffParticipation(
  roster: readonly {
    sprocketPlayerId: string;
    memberId: string | null;
    skillGroup: string | null;
  }[],
  games: readonly PlayerMatchGame[],
  franchiseName: string,
  ncpRoundKeys: ReadonlySet<string>,
): PlayoffParticipation[] {
  return roster.map(player => {
    const memberId = player.memberId;
    const playerDivision = divisionCode(player.skillGroup);
    const recorded = {
      doubles: new Set<string>(),
      standard: new Set<string>(),
    };
    const excluded = {
      doubles: new Set<string>(),
      standard: new Set<string>(),
    };

    if (memberId) {
      for (const game of games) {
        if (game.memberId !== memberId) continue;
        if (!sameText(game.teamName, franchiseName)) continue;
        if (playerDivision && divisionCode(game.skillGroup) !== playerDivision) continue;

        const target = game.mode === "2s"
          ? "doubles"
          : game.mode === "3s"
            ? "standard"
            : null;
        if (!target) continue;

        const key = `${game.matchId}|${game.roundId}`;
        recorded[target].add(key);
        if (ncpRoundKeys.has(key)) excluded[target].add(key);
      }
    }

    return {
      sprocketPlayerId: player.sprocketPlayerId,
      doubles: modeParticipation(recorded.doubles, excluded.doubles),
      standard: modeParticipation(recorded.standard, excluded.standard),
    };
  });
}
