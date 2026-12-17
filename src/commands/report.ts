import {eligibilityLockPassed} from "../eligibility-lock";
import {getCachedGuildConfig} from "../config-cache";
import {discordDeferred, discordMessage, editOriginalInteraction, sendDiscordChannelMessage, sendDiscordThreadMessage} from "../discord";
import {hasReportAccessRole} from "../discord-roles";
import {dumpThreadId} from "../dumps/config";
import {buildReportMessages, type ReportKind} from "../dumps/format";
import {reportPostTarget, type ReportDivision} from "../dumps/report-scope";
import {currentLeagueWeekStart} from "../eligibility";
import {s20MatchWeekForNewWeekDate} from "../schedule/s20";
import type {DiscordCommandOption, DiscordInteraction, Env, ExecutionContextLike} from "../types";

const REPORT_KINDS = new Set<ReportKind>(["eligibility", "eligibility-lock", "salary", "usage", "playoff-usage"]);

function subcommand(interaction: DiscordInteraction): DiscordCommandOption | null {
  return interaction.data?.options?.find(option => option.type === 1) ?? null;
}

function division(option: DiscordCommandOption | null): ReportDivision | null {
  const raw = option?.options?.find(value => value.name === "division")?.value;
  return raw === "FL" || raw === "AL" || raw === "CL" || raw === "ML" ? raw : null;
}

async function postReport(
  interaction: DiscordInteraction,
  env: Env,
  guildId: string,
  kind: ReportKind,
  division: ReportDivision | null,
): Promise<void> {
  const week = s20MatchWeekForNewWeekDate(currentLeagueWeekStart());
  const lockReport = kind === "eligibility-lock" || (kind === "eligibility" && eligibilityLockPassed());
  if (!week && !lockReport) {
    try {
      await editOriginalInteraction(
        interaction,
        "There is no active Season 20 Match Week this Eastern league week. Reports are not labeled as a previous or future Match Week during bye weeks.",
      );
    } catch (responseError) {
      console.error("Failed to report inactive Match Week to Discord", responseError);
    }
    return;
  }

  try {
    const config = await getCachedGuildConfig(env, guildId);
    if (!config) {
      await editOriginalInteraction(interaction, "No franchise is configured for this Discord server.");
      return;
    }

    const messages = await buildReportMessages(env, config.franchise_name, kind, week, division);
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

    if (lockReport) {
      await editOriginalInteraction(interaction, division ? `✅ Posted the **${division} Eligibility Lock** report in this channel.` : `✅ Posted the full **Eligibility Lock** report to <#${threadId}>.`);
      return;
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
        `❌ Hagrid could not build the **${kind}** report${lockReport ? "" : " for Match Week " + week}.\n\nError: \`${detail.slice(0, 1200)}\``,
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
  if (!hasReportAccessRole(interaction)) {
    return discordMessage("You do not have permission to post Hagrid reports.");
  }

  const selected = subcommand(interaction);
  const kind = selected?.name as ReportKind | undefined;
  if (!kind || !REPORT_KINDS.has(kind)) {
    return discordMessage("Choose Eligibility, Eligibility Lock, Salary, Usage, or Playoff Usage.");
  }
  const selectedDivision = division(selected);

  if (!interaction.application_id || !interaction.token) {
    return discordMessage("This Discord interaction cannot be deferred safely. Please try again.");
  }

  ctx.waitUntil(postReport(interaction, env, interaction.guild_id, kind, selectedDivision));
  return discordDeferred();
}
