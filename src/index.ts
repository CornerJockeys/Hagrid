import {handleActivityApi} from "./activity/http";
import {runScheduledAutoRole} from "./auto-role";
import {handleFranchiseCommand} from "./commands/franchise";
import {handleFaCommand, handleFaComponent} from "./commands/pool";
import {handlePlayerAutocomplete, handlePlayerCommand} from "./commands/player";
import {handleNcpCommand, handleNcpComponent, handleNcpDummyCommand, handleNcpRemoveCommand} from "./commands/ncp";
import {handleReplayCommand} from "./commands/replay";
import {handleReportCommand} from "./commands/report";
import {handleRulebookWatchCommand} from "./commands/rulebook-watch";
import {handleRemindCommand, handleRemindComponent, handleRemindDummyCommand, handleRemindModal} from "./commands/remind";
import {handleRemindersCommand} from "./commands/reminders";
import {handleStandingsCommand} from "./commands/standings";
import {handleSyncCommand} from "./commands/sync";
import {handleTeamAutocomplete, handleTeamCommand} from "./commands/team";
import {handleTestCommand, handleTestComponent} from "./commands/test";
import {discordMessage, discordPong, verifyDiscordRequest} from "./discord";
import {runScheduledEligibilityLock} from "./eligibility-lock";
import {runScheduledLeagueRefresh} from "./league/refresh";
import {
  rulebookWatchPublicStatus,
  runScheduledRulebookWatch,
} from "./rulebooks/watch";
import {runScheduledDumps} from "./dumps/scheduled";
import {readinessResponse} from "./readiness";
import {runScheduledReminders} from "./reminders/runner";
import {runScheduledScoutingRefresh} from "./scouting/refresh";
import {runScheduledRosterRoleReconciliation} from "./roster-roles";
import {runScheduledSyncs} from "./sync/scheduled";
import type {
  DiscordInteraction,
  Env,
  ExecutionContextLike,
  ScheduledEventLike,
} from "./types";

async function handleInteraction(
  request: Request,
  env: Env,
  ctx: ExecutionContextLike,
): Promise<Response> {
  const rawBody = await verifyDiscordRequest(request, env.DISCORD_PUBLIC_KEY);
  if (!rawBody) {
    return new Response("Invalid request signature.", {status: 401});
  }

  let interaction: DiscordInteraction;
  try {
    interaction = JSON.parse(rawBody) as DiscordInteraction;
  } catch {
    return new Response("Invalid JSON.", {status: 400});
  }

  if (interaction.type === 1) {
    return discordPong();
  }

  try {
    if (interaction.type === 3) {
      if (interaction.data?.custom_id?.startsWith("fa:")) {
        return await handleFaComponent(interaction, env);
      }
      if (interaction.data?.custom_id?.startsWith("remind:")) {
        return await handleRemindComponent(interaction, env);
      }
      if (interaction.data?.custom_id?.startsWith("ncp:")) {
        return await handleNcpComponent(interaction, env);
      }
      if (interaction.data?.custom_id?.startsWith("test:")) {
        return await handleTestComponent(interaction, env);
      }
      return discordMessage("That Discord component is not supported yet.");
    }

    if (interaction.type === 5) {
      if (interaction.data?.custom_id?.startsWith("remind:date:")) {
        return await handleRemindModal(interaction, env);
      }
      return discordMessage("That Discord form is not supported yet.");
    }

    if (interaction.type === 4) {
      switch (interaction.data?.name) {
        case "team":
          return await handleTeamAutocomplete(interaction, env);
        case "player":
          return await handlePlayerAutocomplete(interaction, env);
        default:
          return Response.json({type: 8, data: {choices: []}});
      }
    }

    if (interaction.type !== 2) {
      return discordMessage("That Discord interaction type is not supported yet.");
    }

    switch (interaction.data?.name) {
      case "franchise":
        return await handleFranchiseCommand(interaction, env);
      case "ncp":
        return await handleNcpCommand(interaction, env);
      case "ncpdummy":
        return await handleNcpDummyCommand(interaction, env);
      case "ncpremove":
        return await handleNcpRemoveCommand(interaction, env);
      case "fa":
        return await handleFaCommand(interaction, env, ctx);
      case "player":
        return await handlePlayerCommand(interaction, env, ctx);
      case "replay":
        return await handleReplayCommand(interaction, env, ctx);
      case "report":
        return await handleReportCommand(interaction, env, ctx);
      case "rulebookwatch":
        return await handleRulebookWatchCommand(interaction, env);
      case "remind":
        return await handleRemindCommand(interaction, env);
      case "reminddummy":
        return await handleRemindDummyCommand(interaction, env);
      case "reminders":
        return await handleRemindersCommand(interaction, env, ctx);
      case "standings":
        return await handleStandingsCommand(interaction, env, ctx);
      case "sync":
        return await handleSyncCommand(interaction, env, ctx);
      case "team":
        return await handleTeamCommand(interaction, env, ctx);
      case "test":
        return await handleTestCommand(interaction);
      default:
        return discordMessage("Unknown command.");
    }
  } catch (error) {
    console.error("Interaction failed", error);
    return discordMessage("Hagrid hit an internal error while processing that command.");
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContextLike): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/health") {
      return Response.json({
        ok: true,
        service: "hagrid",
      });
    }

    if (request.method === "GET" && url.pathname === "/ready") {
      return readinessResponse(env);
    }

    if (request.method === "POST" && url.pathname === "/interactions") {
      return handleInteraction(request, env, ctx);
    }

    if (request.method === "GET" && url.pathname === "/api/rulebook/watch-state") {
      return rulebookWatchPublicStatus(env);
    }

    if (url.pathname.startsWith("/api/activity/")) {
      try {
        return await handleActivityApi(request, env);
      } catch (error) {
        console.error("Activity API failed", error);
        return Response.json({error: "Hagrid hit an internal Activity error."}, {status: 500});
      }
    }

    return new Response("Hagrid", {status: 200});
  },

  scheduled(event: ScheduledEventLike, env: Env, ctx: ExecutionContextLike): void {
    ctx.waitUntil(Promise.all([
      runScheduledSyncs(env, event),
      runScheduledDumps(env, event),
      runScheduledScoutingRefresh(env, event),
      runScheduledLeagueRefresh(env, event),
      runScheduledEligibilityLock(env, event),
      runScheduledReminders(env, event),
      runScheduledRulebookWatch(env, event),
      runScheduledAutoRole(env, event),
      runScheduledRosterRoleReconciliation(env, event),
    ]));
  },
};
