import {getCachedGuildConfig} from "../config-cache";
import {discordDeferred, discordMessage, editOriginalInteraction, sendDiscordChannelMessage, sendDiscordThreadMessage} from "../discord";
import {hasAgmPlusRole} from "../discord-roles";
import {dumpThreadId} from "../dumps/config";
import {buildReportMessages, type ReportKind} from "../dumps/format";
import type {TeamDivision} from "../league/view";
import type {DiscordCommandOption, DiscordInteraction, Env, ExecutionContextLike} from "../types";

const REPORT_KINDS = new Set<ReportKind>(["eligibility", "salary", "usage", "playoff-usage"]);

function subcommand(interaction: DiscordInteraction): DiscordCommandOption | null {
  return interaction.data?.options?.find(option => option.type === 1) ?? null;
}

function matchWeek(option: DiscordCommandOption | null): number | null {
  const raw = option?.options?.find(value => value.name === "match_week")?.value;
  const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN;
  return Number.isInteger(value) && value >= 1 && value <= 10 ? value : null;
}

function division(option: DiscordCommandOption | null): TeamDivision | null {
  const raw = option?.options?.find(value => value.name === "division")?.value;
  return raw === "FL" || raw === "AL" || raw === "CL" || raw === "ML" ? raw : null;
}

export function reportPostTarget(
  division: TeamDivision | null,
  channelId: string | undefined,
  reportThreadId: string,
): {kind: "channel" | "thread"; id: string} | null {
  if (division) {
    return channelId ? {kind: "channel", id: channelId} : null;
  }
  return {kind: "thread", id: reportThreadId};
}

async function postReport(
  interaction: DiscordInteraction,
  env: Env,
  franchiseName: string,
  kind: ReportKind,
  week: number,
  division: TeamDivision | null,
): Promise<void> {
  try {
    const messages = await buildReportMessages(env, franchiseName, kind, week, division);
    const threadId = dumpThreadId(kind);
    const target = reportPostTarget(division, interaction.channel_id, threadId);
    if (!target) throw new Error("Discord did not provide the channel where the division report command was run.");

    for (const message of messages) {
      if (target.kind === "channel") {
        await sendDiscordChannelMessage(env, target.id, message);
      } else {
        await sendDiscordThreadMessage(env, target.id, message);
      }
    }

    await editOriginalInteraction(
      interaction,
      division
        ? `✅ Posted the **${division} ${kind === "playoff-usage" ? "Playoff Usage" : kind[0].toUpperCase() + kind.slice(1)}** report for Match Week ${week} in this channel.`
        : `✅ Posted the full **${kind === "playoff-usage" ? "Playoff Usage" : kind[0].toUpperCase() + kind.slice(1)}** report for Match Week ${week} to <#${threadId}>.`,
    );
  } catch (error) {
    console.error("Manual report failed", {kind, week, error});
    const detail = error instanceof Error ? error.message : String(error);
    try {
      await editOriginalInteraction(
        interaction,
        `❌ Hagrid could not build the **${kind}** report for Match Week ${week}.\n\nError: \`${detail.slice(0, 1200)}\``,
      );
    } catch (responseError) {
      console.error("Failed to report manual report error to Discord", responseError);
    }
  }
}

export async function handleReportCommand(
  interaction: DiscordInteraction,
  env: Env,
  ctx: ExecutionContextLike,
): Promise<Response> {
  if (!interaction.guild_id) {
    return discordMessage("Reports can only be run inside a Discord server.");
  }
  if (!hasAgmPlusRole(interaction)) {
    return discordMessage("Only AGM, GM, or FM staff can post official reports.");
  }

  const selected = subcommand(interaction);
  const kind = selected?.name as ReportKind | undefined;
  if (!kind || !REPORT_KINDS.has(kind)) {
    return discordMessage("Choose Eligibility, Salary, Usage, or Playoff Usage.");
  }
  const week = matchWeek(selected);
  if (!week) return discordMessage("Choose a valid Match Week from 1–10.");
  const selectedDivision = division(selected);

  const config = await getCachedGuildConfig(env, interaction.guild_id);
  if (!config) return discordMessage("No franchise is configured for this Discord server.");

  if (!interaction.application_id || !interaction.token) {
    return discordMessage("This Discord interaction cannot be deferred safely. Please try again.");
  }

  ctx.waitUntil(postReport(interaction, env, config.franchise_name, kind, week, selectedDivision));
  return discordDeferred();
}
