import {getCachedGuildConfig} from "../config-cache";
import {discordMessage, discordUpdateMessage, sendDiscordThreadMessage} from "../discord";
import {captainDivisions, hasAgmPlusRole, hasCaptainPlusRole, hasCaptainRole} from "../discord-roles";
import type {DiscordInteraction, Env} from "../types";
import {slotLabel, teamDivision, type TeamDivision} from "../league/view";
import type {FranchisePlayer} from "../sprocket/players";
import {getScheduleMatches, getSeason20PlayerMatchGames, type PlayerMatchGame, type ScheduleMatch} from "../sprocket/match-stats";
import {getCurrentCompetitiveFranchiseRoster} from "../activity/roster";
import {CURRENT_MLE_SEASON} from "../season-policy";

const DIVISIONS: TeamDivision[] = ["FL", "AL", "CL", "ML"];
const NCP_THREAD_ID = "1553513630333665461";

function invokerId(interaction: DiscordInteraction): string | null {
  return interaction.member?.user?.id ?? interaction.user?.id ?? null;
}

function selectedValue(interaction: DiscordInteraction): string | null {
  const value = interaction.data?.values?.[0];
  return typeof value === "string" && value ? value : null;
}

function selectedValues(interaction: DiscordInteraction): string[] {
  return (interaction.data?.values ?? [])
    .filter((value): value is string => typeof value === "string" && value.length > 0);
}

function availableDivisions(interaction: DiscordInteraction): TeamDivision[] {
  if (hasAgmPlusRole(interaction)) return DIVISIONS;
  if (hasCaptainRole(interaction)) return captainDivisions(interaction);
  return [];
}

function canUseDivision(interaction: DiscordInteraction, division: TeamDivision): boolean {
  return availableDivisions(interaction).includes(division);
}

interface NcpStoredPlayer {
  sprocketPlayerId: string;
  memberId: string | null;
  discordId: string | null;
  name: string;
  slot: string;
}

interface NcpRecordRow {
  interaction_id: string;
  guild_id: string;
  franchise_name: string;
  season_number: number;
  division: string;
  mode: string;
  ncp_game_count: number | null;
  franchise_fault: "at_fault" | "not_at_fault" | "unknown";
  players_json: string;
  slots_json: string;
  created_by_discord_id: string;
  created_at: string;
  status: "pending" | "approved" | "rejected";
  reviewed_by_discord_id: string | null;
  reviewed_at: string | null;
  match_id: string | null;
  match_label: string | null;
  round_ids_json: string;
}

function parseStoredSlots(record: NcpRecordRow): string[] {
  try {
    const value = JSON.parse(record.slots_json) as unknown;
    if (!Array.isArray(value)) return [];
    return value
      .filter((slot): slot is string => typeof slot === "string" && slot.trim().length > 0)
      .map(slot => slot.trim().replace(/^PLAYER/i, "").toLocaleUpperCase("en-US"));
  } catch {
    return [];
  }
}

function parseStoredPlayers(record: NcpRecordRow): NcpStoredPlayer[] {
  try {
    const value = JSON.parse(record.players_json) as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter((player): player is NcpStoredPlayer =>
      Boolean(
        player &&
        typeof player === "object" &&
        typeof (player as NcpStoredPlayer).name === "string" &&
        typeof (player as NcpStoredPlayer).slot === "string",
      ),
    );
  } catch {
    return [];
  }
}

function divisionComponents(
  userId: string,
  dummy: boolean,
  divisions: TeamDivision[],
): unknown[] {
  return [{
    type: 1,
    components: [{
      type: 3,
      custom_id: `ncp:division:${userId}:${dummy ? "dummy" : "submit"}`,
      placeholder: "Choose a division",
      min_values: 1,
      max_values: 1,
      options: divisions.map(value => ({
        label: value,
        value,
      })),
    }],
  }];
}

function modeComponents(userId: string, division: TeamDivision, dummy: boolean): unknown[] {
  return [{
    type: 1,
    components: [{
      type: 3,
      custom_id: `ncp:mode:${userId}:${dummy ? "dummy" : "submit"}:${division}`,
      placeholder: "Choose a mode",
      min_values: 1,
      max_values: 1,
      options: [
        {label: "Doubles (2s)", value: "2s"},
        {label: "Standard (3s)", value: "3s"},
      ],
    }],
  }];
}



function sameText(left: string, right: string): boolean {
  return left.trim().localeCompare(right.trim(), "en-US", {sensitivity: "base"}) === 0;
}

function opponentForMatch(match: ScheduleMatch, franchise: string): string {
  if (sameText(match.home, franchise)) return match.away;
  if (sameText(match.away, franchise)) return match.home;
  return "Unknown opponent";
}

function matchLabel(match: ScheduleMatch, franchise: string): string {
  return `vs ${opponentForMatch(match, franchise)} · Match ${match.matchId}`;
}

function ncpMatches(
  matches: readonly ScheduleMatch[],
  games: readonly PlayerMatchGame[],
  franchise: string,
  division: TeamDivision,
  mode: "2s" | "3s",
): ScheduleMatch[] {
  const playable = new Set(
    games
      .filter(game =>
        sameText(game.teamName, franchise) &&
        teamDivision(game.skillGroup) === division &&
        game.mode === mode,
      )
      .map(game => game.matchId),
  );

  return matches
    .filter(match =>
      playable.has(match.matchId) &&
      (sameText(match.home, franchise) || sameText(match.away, franchise)) &&
      teamDivision(match.league) === division &&
      match.mode === mode,
    )
    .sort((left, right) => {
      const leftTime = Date.parse(left.scheduledTime ?? left.schedulingStartTime ?? "");
      const rightTime = Date.parse(right.scheduledTime ?? right.schedulingStartTime ?? "");
      if (Number.isFinite(leftTime) && Number.isFinite(rightTime) && leftTime !== rightTime) {
        return rightTime - leftTime;
      }
      return Number(right.matchId) - Number(left.matchId);
    });
}

function matchComponents(
  userId: string,
  kind: "dummy" | "submit",
  division: TeamDivision,
  mode: "2s" | "3s",
  franchise: string,
  matches: readonly ScheduleMatch[],
): unknown[] {
  return [{
    type: 1,
    components: [{
      type: 3,
      custom_id: `ncp:match:${userId}:${kind}:${division}:${mode}`,
      placeholder: "Choose the processed NCP match",
      min_values: 1,
      max_values: 1,
      options: matches.slice(0, 25).map(match => ({
        label: matchLabel(match, franchise).slice(0, 100),
        value: match.matchId,
        description: (match.scheduledTime ?? match.schedulingStartTime ?? "Published S20 match").slice(0, 100),
      })),
    }],
  }];
}

function roundIdsForMatch(
  games: readonly PlayerMatchGame[],
  franchise: string,
  division: TeamDivision,
  mode: "2s" | "3s",
  matchId: string,
): string[] {
  return [...new Set(
    games
      .filter(game =>
        game.matchId === matchId &&
        sameText(game.teamName, franchise) &&
        teamDivision(game.skillGroup) === division &&
        game.mode === mode,
      )
      .map(game => game.roundId),
  )].sort((left, right) => Number(left) - Number(right));
}

function roundPlayers(
  games: readonly PlayerMatchGame[],
  roster: readonly FranchisePlayer[],
  franchise: string,
  matchId: string,
  roundId: string,
): FranchisePlayer[] {
  const memberIds = new Set(
    games
      .filter(game =>
        game.matchId === matchId &&
        game.roundId === roundId &&
        sameText(game.teamName, franchise),
      )
      .map(game => game.memberId),
  );
  return roster.filter(player => Boolean(player.memberId && memberIds.has(player.memberId)));
}

function roundComponents(
  userId: string,
  kind: "dummy" | "submit",
  division: TeamDivision,
  mode: "2s" | "3s",
  matchId: string,
  roundIds: readonly string[],
): unknown[] {
  return [{
    type: 1,
    components: [{
      type: 3,
      custom_id: `ncp:rounds:${userId}:${kind}:${division}:${mode}:${matchId}`,
      placeholder: "Choose every NCP'd game/round",
      min_values: 1,
      max_values: Math.min(25, roundIds.length),
      options: roundIds.slice(0, 25).map((roundId, index) => ({
        label: `Game ${index + 1} · Round ${roundId}`,
        value: roundId,
        description: "This exact Sprocket round will be excluded from playoff game counts",
      })),
    }],
  }];
}

function processedConfirmationComponents(
  userId: string,
  kind: "dummy" | "submit",
  division: TeamDivision,
  mode: "2s" | "3s",
  matchId: string,
  roundIds: readonly string[],
): unknown[] {
  return [{
    type: 1,
    components: [
      {
        type: 2,
        style: 3,
        label: kind === "dummy" ? "Finish Demo" : "Confirm NCP Rounds",
        custom_id: `ncp:confirm-rounds:${userId}:${kind}:${division}:${mode}:${matchId}:${roundIds.join(",")}`,
      },
      {type: 2, style: 4, label: "Cancel", custom_id: `ncp:cancel:${userId}`},
    ],
  }];
}

function processedNcpReview(
  franchise: string,
  division: TeamDivision,
  mode: "2s" | "3s",
  match: ScheduleMatch,
  roundIds: readonly string[],
  games: readonly PlayerMatchGame[],
  roster: readonly FranchisePlayer[],
  dummy: boolean,
): string {
  const lines = [
    `**${dummy ? "[DUMMY] " : ""}Processed NCP Review — ${franchise} · ${division} · ${mode}**`,
    "",
    `Match: **${matchLabel(match, franchise)}**`,
    `NCP rounds: **${roundIds.join(", ")}**`,
    "",
    "**Players Hagrid will exclude from the 15-game count**",
  ];

  for (const roundId of roundIds) {
    const players = roundPlayers(games, roster, franchise, match.matchId, roundId);
    lines.push(
      `• Round ${roundId}: ${players.length > 0
        ? players.map(player => `${player.name} (Slot ${slotLabel(player.slot)})`).join(", ")
        : "player rows found in Sprocket stats but no current-roster name match"}`,
    );
  }

  lines.push(
    "",
    "**Slot usage:** no local change; Sprocket role_usages remains authoritative.",
    "**Playoff games:** these exact rounds are excluded from each player who appears in that Sprocket round.",
  );
  if (dummy) lines.push("", "_Dummy only — nothing is saved or posted._");
  return lines.join("\n");
}

function ncpRemovalSelectComponents(
  userId: string,
  records: NcpRecordRow[],
): unknown[] {
  return [{
    type: 1,
    components: [{
      type: 3,
      custom_id: `ncp:remove:select:${userId}`,
      placeholder: "Choose processed NCP rounds to void",
      min_values: 1,
      max_values: 1,
      options: records.slice(0, 25).map(record => {
        const slots = parseStoredSlots(record);
        const scope = record.ncp_game_count === 1 ? "1 game" : record.ncp_game_count === 5 ? "full series" : "historical";
        return {
          label: `${record.division} ${record.mode} · Slots ${slots.join("/") || "unknown"}`.slice(0, 100),
          value: record.interaction_id,
          description: `${scope} · requested ${record.created_at}`.slice(0, 100),
        };
      }),
    }],
  }];
}

function ncpRemovalConfirmComponents(userId: string, requestId: string): unknown[] {
  return [{
    type: 1,
    components: [
      {
        type: 2,
        style: 4,
        label: "Void NCP Rounds",
        custom_id: `ncp:remove:confirm:${userId}:${requestId}`,
      },
      {
        type: 2,
        style: 2,
        label: "Cancel",
        custom_id: `ncp:remove:cancel:${userId}`,
      },
    ],
  }];
}

function ncpRemovalReview(record: NcpRecordRow): string {
  const rounds = parsedRoundIds(record);
  return [
    `**Remove processed NCP — ${record.franchise_name} · ${record.division} · ${record.mode}**`,
    "",
    `Match: **${record.match_label ?? record.match_id ?? "historical / unknown"}**`,
    `NCP rounds: **${rounds.length > 0 ? rounds.join(", ") : "historical / unknown"}**`,
    "",
    "Removing this record will stop Hagrid from excluding those rounds from player playoff-game counts.",
    "**The original approval record remains stored for audit purposes.**",
  ].join("\n");
}

function ncpVoidedAuditSummary(record: NcpRecordRow, actorId: string): string {
  const rounds = parsedRoundIds(record);
  return [
    `**Processed NCP Correction — ${record.franchise_name} · ${record.division} · ${record.mode}**`,
    "",
    `Match: **${record.match_label ?? record.match_id ?? "historical / unknown"}**`,
    `Voided NCP rounds: **${rounds.length > 0 ? rounds.join(", ") : "historical / unknown"}**`,
    "Those rounds no longer affect Hagrid's playoff-game exclusions.",
    `Corrected by: <@${actorId}>`,
  ].join("\n");
}

async function activeApprovedNcps(
  env: Env,
  guildId: string,
  franchiseName: string,
): Promise<NcpRecordRow[]> {
  const result = await env.DB.prepare(
    `SELECT interaction_id, guild_id, franchise_name, season_number, division, mode, ncp_game_count, franchise_fault,
            players_json, slots_json, created_by_discord_id, created_at, status,
            reviewed_by_discord_id, reviewed_at, match_id, match_label, round_ids_json
     FROM ncp_records
     WHERE guild_id = ?
       AND LOWER(franchise_name) = LOWER(?)
       AND season_number = ?
       AND status = 'approved'
       AND voided_at IS NULL
     ORDER BY reviewed_at DESC, created_at DESC
     LIMIT 25`,
  ).bind(guildId, franchiseName, CURRENT_MLE_SEASON).all<NcpRecordRow>();
  return result.results;
}

async function activeApprovedNcp(
  env: Env,
  guildId: string,
  franchiseName: string,
  requestId: string,
): Promise<NcpRecordRow | null> {
  return env.DB.prepare(
    `SELECT interaction_id, guild_id, franchise_name, season_number, division, mode, ncp_game_count, franchise_fault,
            players_json, slots_json, created_by_discord_id, created_at, status,
            reviewed_by_discord_id, reviewed_at, match_id, match_label, round_ids_json
     FROM ncp_records
     WHERE interaction_id = ?
       AND guild_id = ?
       AND LOWER(franchise_name) = LOWER(?)
       AND season_number = ?
       AND status = 'approved'
       AND voided_at IS NULL`,
  ).bind(requestId, guildId, franchiseName, CURRENT_MLE_SEASON).first<NcpRecordRow>();
}

async function handleNcpRemoveComponent(
  interaction: DiscordInteraction,
  env: Env,
  parts: string[],
): Promise<Response> {
  if (!interaction.guild_id) return discordMessage("That NCP removal control is no longer valid.");
  const action = parts[2];
  const userId = parts[3];
  const actorId = invokerId(interaction);
  if (!actorId || actorId !== userId) {
    return discordMessage("Only the AGM+ staff member who started this correction can continue it.");
  }
  if (!hasAgmPlusRole(interaction)) {
    return discordMessage("Only AGM, GM, or FM staff can remove an approved processed NCP round record.");
  }

  if (action === "cancel") {
    return discordUpdateMessage("NCP removal cancelled.", []);
  }

  const config = await getCachedGuildConfig(env, interaction.guild_id);
  if (!config) return discordMessage("No franchise is configured for this Discord server.");

  if (action === "select") {
    const requestId = selectedValue(interaction);
    if (!requestId) return discordMessage("Choose an approved NCP to remove.");
    const record = await activeApprovedNcp(env, interaction.guild_id, config.franchise_name, requestId);
    if (!record) {
      return discordUpdateMessage("That approved processed NCP round record is no longer active.", []);
    }
    return discordUpdateMessage(
      ncpRemovalReview(record),
      ncpRemovalConfirmComponents(userId, record.interaction_id),
    );
  }

  if (action === "confirm") {
    const requestId = parts[4];
    if (!requestId) return discordMessage("That NCP removal control is no longer valid.");
    const record = await activeApprovedNcp(env, interaction.guild_id, config.franchise_name, requestId);
    if (!record) {
      return discordUpdateMessage("That approved NCP was already removed or is no longer active.", []);
    }

    const update = await env.DB.prepare(
      `UPDATE ncp_records
       SET voided_by_discord_id = ?, voided_at = CURRENT_TIMESTAMP
       WHERE interaction_id = ?
         AND guild_id = ?
         AND status = 'approved'
         AND voided_at IS NULL`,
    ).bind(actorId, requestId, interaction.guild_id).run();
    if (!update.success) {
      return discordUpdateMessage("Hagrid could not void that processed NCP round record.", []);
    }

    try {
      await sendDiscordThreadMessage(env, NCP_THREAD_ID, ncpVoidedAuditSummary(record, actorId));
    } catch (error) {
      console.error("NCP usage correction succeeded but audit post failed.", error);
    }

    return discordUpdateMessage(
      `✅ Voided the approved **${record.division} ${record.mode}** processed NCP round record. The original record is retained as voided for audit history.`,
      [],
    );
  }

  return discordMessage("That NCP removal control is no longer valid.");
}

function approvalComponents(requestId: string): unknown[] {
  return [{
    type: 1,
    components: [
      {
        type: 2,
        style: 3,
        label: "Approve NCP",
        custom_id: `ncp:review:${requestId}:approve`,
      },
      {
        type: 2,
        style: 4,
        label: "Reject NCP",
        custom_id: `ncp:review:${requestId}:reject`,
      },
    ],
  }];
}

function parsedRoundIds(record: NcpRecordRow): string[] {
  try {
    const value = JSON.parse(record.round_ids_json) as unknown;
    if (!Array.isArray(value)) return [];
    return value.filter((roundId): roundId is string => typeof roundId === "string" && roundId.trim().length > 0);
  } catch {
    return [];
  }
}

function reviewedSummary(
  record: NcpRecordRow,
  status: "approved" | "rejected",
  reviewerId: string,
): string {
  const approved = status === "approved";
  const rounds = parsedRoundIds(record);
  return [
    `**Processed NCP ${approved ? "Approved" : "Rejected"} — ${record.franchise_name} · ${record.division} · ${record.mode}**`,
    "",
    `Match: **${record.match_label ?? record.match_id ?? "historical / unknown"}**`,
    `NCP rounds: **${rounds.length > 0 ? rounds.join(", ") : "historical / unknown"}**`,
    "",
    approved
      ? "These exact published rounds will be excluded from player playoff-game counts."
      : "No playoff-game exclusions were applied.",
    "**Slot usage is not changed locally.** Sprocket role_usages remains authoritative.",
    `Requested by: <@${record.created_by_discord_id}>`,
    `${approved ? "Approved" : "Rejected"} by: <@${reviewerId}>`,
  ].join("\n");
}

async function handleNcpReview(
  interaction: DiscordInteraction,
  env: Env,
  requestId: string,
  decision: string,
): Promise<Response> {
  if (!interaction.guild_id) {
    return discordMessage("NCP approval can only be completed inside the configured Discord server.");
  }
  const reviewerId = invokerId(interaction);
  if (!reviewerId) return discordMessage("Hagrid could not identify your Discord account.");
  if (!hasAgmPlusRole(interaction)) {
    return discordMessage("Only AGM, GM, or FM staff can approve or reject an NCP.");
  }
  if (interaction.channel_id !== NCP_THREAD_ID) {
    return discordMessage("NCP approval must be completed from the configured NCP thread.");
  }
  if (decision !== "approve" && decision !== "reject") {
    return discordMessage("That NCP review action is no longer valid.");
  }

  const record = await env.DB.prepare(
    `SELECT interaction_id, guild_id, franchise_name, season_number, division, mode, ncp_game_count, franchise_fault,
            players_json, slots_json, created_by_discord_id, created_at, status,
            reviewed_by_discord_id, reviewed_at, match_id, match_label, round_ids_json
     FROM ncp_records
     WHERE interaction_id = ? AND guild_id = ?`,
  ).bind(requestId, interaction.guild_id).first<NcpRecordRow>();

  if (!record) {
    return discordMessage("Hagrid could not find that pending NCP request.");
  }

  const config = await getCachedGuildConfig(env, interaction.guild_id);
  if (!config || config.franchise_name.trim().toLocaleLowerCase("en-US") !== record.franchise_name.trim().toLocaleLowerCase("en-US")) {
    return discordMessage("That NCP request is not tied to this server's currently configured franchise.");
  }

  if (record.status !== "pending") {
    return discordMessage(
      `That NCP was already ${record.status}${record.reviewed_by_discord_id ? ` by <@${record.reviewed_by_discord_id}>` : ""}.`,
    );
  }

  const nextStatus = decision === "approve" ? "approved" : "rejected";
  const update = await env.DB.prepare(
    `UPDATE ncp_records
     SET status = ?, reviewed_by_discord_id = ?, reviewed_at = CURRENT_TIMESTAMP
     WHERE interaction_id = ? AND guild_id = ? AND status = 'pending'`,
  ).bind(nextStatus, reviewerId, requestId, interaction.guild_id).run();
  if (!update.success) {
    return discordMessage("Hagrid could not save that NCP review.");
  }

  const reviewed = await env.DB.prepare(
    `SELECT interaction_id, guild_id, franchise_name, season_number, division, mode, ncp_game_count, franchise_fault,
            players_json, slots_json, created_by_discord_id, created_at, status,
            reviewed_by_discord_id, reviewed_at, match_id, match_label, round_ids_json
     FROM ncp_records
     WHERE interaction_id = ? AND guild_id = ?`,
  ).bind(requestId, interaction.guild_id).first<NcpRecordRow>();

  if (
    !reviewed ||
    reviewed.status !== nextStatus ||
    reviewed.reviewed_by_discord_id !== reviewerId
  ) {
    return discordMessage("That NCP was reviewed by someone else before this action completed.");
  }

  return discordUpdateMessage(
    reviewedSummary(reviewed, nextStatus, reviewerId),
    [],
  );
}
export async function handleNcpRemoveCommand(
  interaction: DiscordInteraction,
  env: Env,
): Promise<Response> {
  if (!interaction.guild_id || !interaction.channel_id) {
    return discordMessage("NCP corrections can only be used inside a Discord server channel.");
  }
  const userId = invokerId(interaction);
  if (!userId) return discordMessage("Hagrid could not identify your Discord account.");
  if (!hasAgmPlusRole(interaction)) {
    return discordMessage("Only AGM, GM, or FM staff can remove an approved processed NCP round record.");
  }

  const config = await getCachedGuildConfig(env, interaction.guild_id);
  if (!config) return discordMessage("No franchise is configured for this Discord server.");
  const records = await activeApprovedNcps(env, interaction.guild_id, config.franchise_name);
  if (records.length === 0) {
    return discordMessage("There are no active approved processed NCP round records to remove.");
  }

  return discordMessage(
    "**Remove processed NCP rounds**\nChoose the approved round record that should no longer be excluded from playoff-game counts. The original record will remain in audit history.",
    true,
    ncpRemovalSelectComponents(userId, records),
  );
}

export async function handleNcpDummyCommand(
  interaction: DiscordInteraction,
  env: Env,
): Promise<Response> {
  if (!interaction.guild_id || !interaction.channel_id) {
    return discordMessage("NCP demos can only be used inside a Discord server channel.");
  }
  const userId = invokerId(interaction);
  if (!userId) return discordMessage("Hagrid could not identify your Discord account.");
  const divisions = availableDivisions(interaction);
  if (!hasCaptainPlusRole(interaction) || divisions.length === 0) {
    return discordMessage("Only current franchise Captain+ staff can preview NCP workflows.");
  }

  return discordMessage(
    "**NCP dummy / demo**\nChoose a division. Nothing will be saved or changed.",
    true,
    divisionComponents(userId, true, divisions),
  );
}

export async function handleNcpCommand(
  interaction: DiscordInteraction,
  env: Env,
): Promise<Response> {
  if (!interaction.guild_id || !interaction.channel_id) {
    return discordMessage("NCP management can only be used inside a Discord server channel.");
  }
  const userId = invokerId(interaction);
  if (!userId) return discordMessage("Hagrid could not identify your Discord account.");
  const divisions = availableDivisions(interaction);
  if (!hasCaptainPlusRole(interaction) || divisions.length === 0) {
    return discordMessage("Only current franchise Captain+ staff can submit NCPs.");
  }

  return discordMessage(
    "**Submit NCP**\nChoose a division. Every NCP submission requires AGM+ approval in the NCP thread.",
    true,
    divisionComponents(userId, false, divisions),
  );
}

export async function handleNcpComponent(
  interaction: DiscordInteraction,
  env: Env,
): Promise<Response> {
  if (!interaction.guild_id) return discordMessage("That NCP control is no longer valid.");
  const parts = (interaction.data?.custom_id ?? "").split(":");
  if (parts[0] !== "ncp") return discordMessage("That NCP control is no longer valid.");

  if (parts[1] === "review") {
    return handleNcpReview(interaction, env, parts[2] ?? "", parts[3] ?? "");
  }
  if (parts[1] === "remove") {
    return handleNcpRemoveComponent(interaction, env, parts);
  }

  const userId = parts[2];
  const actorId = invokerId(interaction);
  if (!actorId || actorId !== userId) {
    return discordMessage("Only the Captain+ staff member who started this flow can continue it.");
  }
  if (!hasCaptainPlusRole(interaction)) {
    return discordMessage("You no longer have Captain+ permission for NCP management.");
  }

  if (parts[1] === "division") {
    const kind = parts[3];
    const division = selectedValue(interaction)?.toLocaleUpperCase("en-US") as TeamDivision | undefined;
    if (!division || !DIVISIONS.includes(division) || !canUseDivision(interaction, division)) {
      return discordMessage("Choose a division you are authorized to manage.");
    }
    return discordUpdateMessage(
      `**${kind === "dummy" ? "NCP dummy / demo" : "Submit NCP"} — ${division}**\nChoose the mode.`,
      modeComponents(userId, division, kind === "dummy"),
    );
  }

  if (parts[1] === "cancel") {
    return discordUpdateMessage("NCP submission cancelled.", []);
  }

  if (parts[1] === "mode") {
    const kind = parts[3] as "dummy" | "submit";
    const division = parts[4] as TeamDivision;
    const mode = selectedValue(interaction) as "2s" | "3s" | null;
    if (
      !["dummy", "submit"].includes(kind) ||
      !DIVISIONS.includes(division) ||
      !canUseDivision(interaction, division) ||
      (mode !== "2s" && mode !== "3s")
    ) {
      return discordMessage("That NCP selection is no longer valid.");
    }

    const config = await getCachedGuildConfig(env, interaction.guild_id);
    if (!config) return discordMessage("No franchise is configured for this Discord server.");
    const [games, matches] = await Promise.all([
      getSeason20PlayerMatchGames(env),
      getScheduleMatches(env),
    ]);
    const options = ncpMatches(matches, games, config.franchise_name, division, mode);
    if (options.length === 0) {
      return discordUpdateMessage(
        `Hagrid could not find a published Season 20 ${division} ${mode} match with player-stat rounds for ${config.franchise_name}.`,
        [],
      );
    }

    return discordUpdateMessage(
      `**${kind === "dummy" ? "NCP dummy / demo" : "Record processed NCP"} — ${division} · ${mode}**\nChoose the published Sprocket match that League Ops processed as NCP.`,
      matchComponents(userId, kind, division, mode, config.franchise_name, options),
    );
  }

  if (parts[1] === "match") {
    const kind = parts[3] as "dummy" | "submit";
    const division = parts[4] as TeamDivision;
    const mode = parts[5] as "2s" | "3s";
    const matchId = selectedValue(interaction);
    if (
      !["dummy", "submit"].includes(kind) ||
      !DIVISIONS.includes(division) ||
      !canUseDivision(interaction, division) ||
      (mode !== "2s" && mode !== "3s") ||
      !matchId
    ) {
      return discordMessage("That NCP match selection is no longer valid.");
    }

    const config = await getCachedGuildConfig(env, interaction.guild_id);
    if (!config) return discordMessage("No franchise is configured for this Discord server.");
    const [games, matches] = await Promise.all([
      getSeason20PlayerMatchGames(env),
      getScheduleMatches(env),
    ]);
    const match = ncpMatches(matches, games, config.franchise_name, division, mode)
      .find(value => value.matchId === matchId);
    if (!match) return discordMessage("That published match is no longer available for this NCP flow.");

    const roundIds = roundIdsForMatch(games, config.franchise_name, division, mode, matchId);
    if (roundIds.length === 0) {
      return discordUpdateMessage("Hagrid found the match but no published player-stat rounds to identify.", []);
    }

    return discordUpdateMessage(
      `**${kind === "dummy" ? "NCP dummy / demo" : "Record processed NCP"} — ${division} · ${mode}**\n${matchLabel(match, config.franchise_name)}\nChoose every game/round that League Ops processed as NCP.`,
      roundComponents(userId, kind, division, mode, matchId, roundIds),
    );
  }

  if (parts[1] === "rounds") {
    const kind = parts[3] as "dummy" | "submit";
    const division = parts[4] as TeamDivision;
    const mode = parts[5] as "2s" | "3s";
    const matchId = parts[6];
    const selectedRoundIds = selectedValues(interaction);
    if (
      !["dummy", "submit"].includes(kind) ||
      !DIVISIONS.includes(division) ||
      !canUseDivision(interaction, division) ||
      (mode !== "2s" && mode !== "3s") ||
      !matchId ||
      selectedRoundIds.length === 0
    ) {
      return discordMessage("That NCP round selection is no longer valid.");
    }

    const config = await getCachedGuildConfig(env, interaction.guild_id);
    if (!config) return discordMessage("No franchise is configured for this Discord server.");
    const [games, matches, roster] = await Promise.all([
      getSeason20PlayerMatchGames(env),
      getScheduleMatches(env),
      getCurrentCompetitiveFranchiseRoster(env, interaction.guild_id),
    ]);
    const match = ncpMatches(matches, games, config.franchise_name, division, mode)
      .find(value => value.matchId === matchId);
    if (!match) return discordMessage("That published match is no longer available for this NCP flow.");
    const allowedRounds = new Set(roundIdsForMatch(games, config.franchise_name, division, mode, matchId));
    const roundIds = [...new Set(selectedRoundIds)].filter(value => allowedRounds.has(value));
    if (roundIds.length !== [...new Set(selectedRoundIds)].length) {
      return discordMessage("One or more selected rounds are no longer present in the published player stats.");
    }

    return discordUpdateMessage(
      processedNcpReview(config.franchise_name, division, mode, match, roundIds, games, roster, kind === "dummy"),
      processedConfirmationComponents(userId, kind, division, mode, matchId, roundIds),
    );
  }

  if (parts[1] === "confirm-rounds") {
    const kind = parts[3] as "dummy" | "submit";
    const division = parts[4] as TeamDivision;
    const mode = parts[5] as "2s" | "3s";
    const matchId = parts[6];
    const roundIds = (parts[7] ?? "").split(",").filter(Boolean);
    if (
      !["dummy", "submit"].includes(kind) ||
      !DIVISIONS.includes(division) ||
      !canUseDivision(interaction, division) ||
      (mode !== "2s" && mode !== "3s") ||
      !matchId ||
      roundIds.length === 0
    ) {
      return discordMessage("That NCP confirmation is no longer valid.");
    }

    const config = await getCachedGuildConfig(env, interaction.guild_id);
    if (!config) return discordMessage("No franchise is configured for this Discord server.");
    const [games, matches, roster] = await Promise.all([
      getSeason20PlayerMatchGames(env),
      getScheduleMatches(env),
      getCurrentCompetitiveFranchiseRoster(env, interaction.guild_id),
    ]);
    const match = ncpMatches(matches, games, config.franchise_name, division, mode)
      .find(value => value.matchId === matchId);
    if (!match) return discordUpdateMessage("That published match changed before confirmation. Start the NCP flow again.", []);
    const allowedRounds = new Set(roundIdsForMatch(games, config.franchise_name, division, mode, matchId));
    if (roundIds.some(value => !allowedRounds.has(value))) {
      return discordUpdateMessage("The published rounds changed before confirmation. Start the NCP flow again.", []);
    }

    const review = processedNcpReview(config.franchise_name, division, mode, match, roundIds, games, roster, kind === "dummy");
    if (kind === "dummy") {
      return discordUpdateMessage(review + "\n\n✅ Demo completed. Nothing was saved or posted.", []);
    }

    const affectedPlayers = new Map<string, FranchisePlayer>();
    for (const roundId of roundIds) {
      for (const player of roundPlayers(games, roster, config.franchise_name, matchId, roundId)) {
        affectedPlayers.set(player.sprocketPlayerId, player);
      }
    }
    const selected = [...affectedPlayers.values()];
    const requestId = interaction.id ?? crypto.randomUUID();
    const playersJson = JSON.stringify(selected.map(player => ({
      sprocketPlayerId: player.sprocketPlayerId,
      memberId: player.memberId,
      discordId: player.discordId,
      name: player.name,
      slot: slotLabel(player.slot),
    })));
    const slotsJson = JSON.stringify(selected.map(player => slotLabel(player.slot)));
    const gameCount = roundIds.length === 1 ? 1 : roundIds.length === 5 ? 5 : null;
    const write = await env.DB.prepare(
      `INSERT OR IGNORE INTO ncp_records (
         interaction_id, guild_id, franchise_name, season_number, division, mode,
         match_id, match_label, round_ids_json, ncp_game_count, franchise_fault,
         players_json, slots_json, created_by_discord_id, status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', ?, ?, ?, 'pending')`,
    ).bind(
      requestId,
      interaction.guild_id,
      config.franchise_name,
      CURRENT_MLE_SEASON,
      division,
      mode,
      matchId,
      matchLabel(match, config.franchise_name),
      JSON.stringify(roundIds),
      gameCount,
      playersJson,
      slotsJson,
      actorId,
    ).run();
    if (!write.success) {
      return discordUpdateMessage("Hagrid could not save that processed NCP record. Nothing was posted.", []);
    }

    try {
      await sendDiscordThreadMessage(
        env,
        NCP_THREAD_ID,
        [
          `**Processed NCP Pending AGM+ Approval — ${config.franchise_name} · ${division} · ${mode}**`,
          "",
          `Match: **${matchLabel(match, config.franchise_name)}**`,
          `NCP rounds: **${roundIds.join(", ")}**`,
          "",
          "If approved, those exact Sprocket rounds will be excluded from playoff-game counts for the players who appear in them.",
          "**Slot usage is not changed locally.**",
          `Requested by: <@${actorId}>`,
        ].join("\n"),
        approvalComponents(requestId),
      );
    } catch (error) {
      await env.DB.prepare(
        "DELETE FROM ncp_records WHERE interaction_id = ? AND guild_id = ? AND status = 'pending'",
      ).bind(requestId, interaction.guild_id).run();
      const detail = error instanceof Error ? error.message : String(error);
      console.error("Processed NCP could not be posted for AGM+ review.", error);
      return discordUpdateMessage(
        `Hagrid could not post that processed NCP for AGM+ approval, so the pending record was cancelled.\n\nError: \`${detail.slice(0, 900)}\``,
        [],
      );
    }

    return discordUpdateMessage(
      `✅ Processed NCP rounds submitted for **${config.franchise_name} ${division} ${mode}**. AGM+ approval in <#${NCP_THREAD_ID}> will activate those round exclusions for playoff-game counts.`,
      [],
    );
  }

  return discordMessage("That NCP control is no longer valid.");
}
