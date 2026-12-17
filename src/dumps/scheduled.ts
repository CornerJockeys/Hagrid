import {getConfiguredGuilds} from "../db";
import {sendDiscordThreadMessage} from "../discord";
import {CURRENT_MLE_SEASON, S20_ELIGIBILITY_SALARY_LOCK_DATE, S20_FINAL_REGULAR_SEASON_CHECK_DATE, s20WeeklyReportKinds} from "../season-policy";
import {s20MatchWeekForNewWeekDate} from "../schedule/s20";
import type {Env, ScheduledEventLike} from "../types";
import {easternDate, easternHour, easternMinute} from "../reminders/logic";
import {dumpThreadId} from "./config";
import {getEligibilityLockState} from "../eligibility-lock";
import {buildEligibilityLockMessages, buildDumpMessages, buildPlayoffUsageMessages, type DumpKind} from "./format";

async function alreadyPosted(
  env: Env,
  guildId: string,
  date: string,
  kind: DumpKind,
  chunkIndex: number,
): Promise<boolean> {
  const row = await env.DB.prepare(
    `SELECT 1 AS present
     FROM weekly_dump_posts
     WHERE guild_id = ? AND season_number = ? AND report_date = ? AND kind = ? AND chunk_index = ?`,
  ).bind(guildId, CURRENT_MLE_SEASON, date, kind, chunkIndex).first<{present: number}>();
  return Boolean(row?.present);
}

async function markPosted(
  env: Env,
  guildId: string,
  date: string,
  matchWeek: number,
  kind: DumpKind,
  chunkIndex: number,
): Promise<void> {
  await env.DB.prepare(
    `INSERT OR IGNORE INTO weekly_dump_posts (
       guild_id, season_number, report_date, match_week, kind, chunk_index
     ) VALUES (?, ?, ?, ?, ?, ?)`,
  ).bind(guildId, CURRENT_MLE_SEASON, date, matchWeek, kind, chunkIndex).run();
}

export async function runScheduledDumps(env: Env, event: ScheduledEventLike): Promise<void> {
  const now = new Date(event.scheduledTime);
  const date = easternDate(now);
  if (easternHour(now) !== 13 || easternMinute(now) !== 30) return;

  if (date >= S20_ELIGIBILITY_SALARY_LOCK_DATE && date <= S20_FINAL_REGULAR_SEASON_CHECK_DATE) {
    try {
      const state = await getEligibilityLockState(env, now);
      if (state.phase === "locked") {
        const lockWeek = s20MatchWeekForNewWeekDate(S20_ELIGIBILITY_SALARY_LOCK_DATE);
        if (lockWeek) for (const guild of await getConfiguredGuilds(env.DB)) {
          if (await alreadyPosted(env, guild.guild_id, S20_ELIGIBILITY_SALARY_LOCK_DATE, "eligibility", -1)) continue;
          const messages = await buildEligibilityLockMessages(env, guild.franchise_name);
          for (let index = 0; index < messages.length; index++) {
            if (await alreadyPosted(env, guild.guild_id, S20_ELIGIBILITY_SALARY_LOCK_DATE, "eligibility", index)) continue;
            await sendDiscordThreadMessage(env, dumpThreadId("eligibility"), messages[index]);
            await markPosted(env, guild.guild_id, S20_ELIGIBILITY_SALARY_LOCK_DATE, lockWeek, "eligibility", index);
          }
          await markPosted(env, guild.guild_id, S20_ELIGIBILITY_SALARY_LOCK_DATE, lockWeek, "eligibility", -1);
        }
      }
    } catch (error) {
      console.error("Scheduled final eligibility report failed.", error);
    }
  }
  const matchWeek = s20MatchWeekForNewWeekDate(date);
  if (!matchWeek) {
    // No scheduled Match Week begins today (for example a bye week).
    return;
  }

  const kinds = s20WeeklyReportKinds(date).filter(kind => kind !== "eligibility" || date < S20_ELIGIBILITY_SALARY_LOCK_DATE) as DumpKind[];
  if (kinds.length === 0) return;

  const guilds = await getConfiguredGuilds(env.DB);
  for (const guild of guilds) {
    for (const kind of kinds) {
      try {
        const messages = await buildDumpMessages(
          env,
          guild.franchise_name,
          kind,
          matchWeek,
        );
        if (kind === "usage") {
          messages.push(...await buildPlayoffUsageMessages(
            env,
            guild.franchise_name,
            matchWeek,
          ));
        }
        const threadId = dumpThreadId(kind);
        for (let index = 0; index < messages.length; index += 1) {
          if (await alreadyPosted(env, guild.guild_id, date, kind, index)) continue;
          await sendDiscordThreadMessage(env, threadId, messages[index]);
          await markPosted(env, guild.guild_id, date, matchWeek, kind, index);
        }
        console.log(
          `Posted S${CURRENT_MLE_SEASON} ${kind} dump for ${guild.franchise_name}, Match Week ${matchWeek}.`,
        );
      } catch (error) {
        console.error(
          `Scheduled ${kind} dump failed for guild ${guild.guild_id} (${guild.franchise_name}).`,
          error,
        );
      }
    }
  }
}
