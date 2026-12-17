import {mountEligibilityPanel} from "./eligibility";
import {
  mountPersonalAvailabilityPanel,
  type AvailabilityWindow,
} from "./personal-availability";
import {mountTeamAvailabilityPanel} from "./team-availability";
import {mountTeamEligibilityPanel} from "./team-eligibility";

export type TeamOverviewApi = <T>(path: string, init?: RequestInit) => Promise<T>;
export type TeamOverviewStatus = (
  message: string,
  kind?: "normal" | "success" | "error",
) => void;

type Division = "FL" | "AL" | "CL" | "ML";

interface UsageBand {
  used: number;
  limit: number;
  remaining: number;
}

interface HighUsagePlayer {
  sprocket_player_id: string | null;
  name: string;
  slot: string;
  high_usage: boolean;
  doubles: UsageBand;
  standard: UsageBand;
  combined: UsageBand;
}

interface EligibilityPlayer {
  sprocket_player_id: string;
  name: string;
  slot: string;
  points: number | null;
  requirement: number | null;
  eligible: boolean | null;
}

interface SalaryPlayer {
  sprocket_player_id: string;
  name: string;
  slot: string;
  salary: number | null;
  counted: boolean;
}

interface PlayoffModeGames {
  recorded_games: number;
  ncp_excluded_games: number;
  counted_games: number;
  remaining: number;
  eligible: boolean;
}

interface PlayoffPlayer {
  sprocket_player_id: string;
  name: string;
  slot: string;
  doubles: PlayoffModeGames;
  standard: PlayoffModeGames;
}

interface PlayoffUsageSlot {
  slot: string;
  name: string;
  doubles_remaining: number;
  standard_remaining: number;
  combined_remaining: number;
}

interface PlayoffUsage {
  active: boolean;
  data_available: boolean;
  remaining_weeks: number;
  match_weeks: number[];
  can_finish: boolean | null;
  reason: "ok" | "2s" | "3s" | "combined" | null;
  required: {doubles: number; standard: number; combined: number};
  capacity: {doubles: number | null; standard: number | null; combined: number | null};
  slots: PlayoffUsageSlot[];
}

interface TeamOverviewRow {
  division: Division;
  roster_count: number;
  roster_limit: number;
  eligibility: {
    lock_phase?: "live" | "pending" | "locked";
    unknown?: number;
    eligible: number;
    attention: number;
    players: EligibilityPlayer[];
  };
  salary: {
    team_salary: number;
    cap: number;
    cap_space: number;
    counted_players: number;
    salary_player_limit: number;
    players: SalaryPlayer[];
  };
  playoff_participation: {
    requirement: number;
    doubles_eligible: number;
    standard_eligible: number;
    roster: number;
    players: PlayoffPlayer[];
  };
  playoff_usage: PlayoffUsage;
  slots: {
    filled: number;
    limit: number;
    open: number;
  };
  high_usage: {
    active: boolean;
    data_available: boolean;
    starts_on: string;
    players: HighUsagePlayer[];
  };
  availability: {
    week_start: string;
    submitted: number;
    missing: number;
    linked: number;
    roster: number;
  };
}

interface TeamOverviewResponse {
  franchise: string;
  today: string;
  week_start: string;
  visible_divisions: Division[];
  teams: TeamOverviewRow[];
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "'": "&#39;",
    '"': "&quot;",
  })[char] ?? char);
}

function number(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function shortDate(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

export function mountTeamOverviewPanel(
  panel: HTMLElement,
  api: TeamOverviewApi,
  setStatus: TeamOverviewStatus,
  currentWeekStart: string,
  windowConfig: AvailabilityWindow,
  ownPlayerId: string | null,
  canEditOwnAvailability: boolean,
): void {
  let overview: TeamOverviewResponse | null = null;
  let eligibilityMounted = false;
  let availabilityMounted = false;
  let personalAvailabilityLoad: (() => Promise<void>) | null = null;
  let personalAvailabilityLoaded = false;

  panel.innerHTML = `
    <div class="team-hub-heading">
      <div>
        <div class="eyebrow">Franchise Operations</div>
        <h2>Team Overview</h2>
        <p>Roster health at a glance. Your Discord role controls which divisional teams are visible.</p>
      </div>
      <button id="team-overview-refresh" class="secondary-button">Refresh</button>
    </div>
    <div class="team-hub-nav" role="tablist" aria-label="Team Overview pages">
      <button class="team-hub-tab active" data-team-page="overview" role="tab">Overview</button>
      <button class="team-hub-tab" data-team-page="eligibility" role="tab">Eligibility</button>
      <button class="team-hub-tab" data-team-page="availability" role="tab">Availability</button>
    </div>
    <section class="team-hub-page" data-team-page-panel="overview">
      <div id="team-overview-cards" class="team-overview-grid">
        <div class="table-empty"><strong>Loading team overview…</strong></div>
      </div>
    </section>
    <section class="team-hub-page hidden" data-team-page-panel="eligibility">
      <div class="team-hub-stack">
        <div id="combined-team-eligibility"></div>
        <div id="combined-player-eligibility"></div>
      </div>
    </section>
    <section class="team-hub-page hidden" data-team-page-panel="availability">
      <div class="team-hub-stack">
        <div id="combined-my-availability"></div>
        <div id="combined-team-availability"></div>
      </div>
    </section>
    <div id="high-usage-modal"></div>`;

  const cards = panel.querySelector<HTMLElement>("#team-overview-cards");
  const modalRoot = panel.querySelector<HTMLElement>("#high-usage-modal");
  if (!cards || !modalRoot) return;

  const closeHighUsage = (): void => {
    modalRoot.innerHTML = "";
    document.body.classList.remove("modal-open");
  };

  const openSalary = (team: TeamOverviewRow): void => {
    const rows = [...team.salary.players]
      .sort((left, right) =>
        Number(right.counted) - Number(left.counted) ||
        (right.salary ?? Number.NEGATIVE_INFINITY) - (left.salary ?? Number.NEGATIVE_INFINITY) ||
        left.slot.localeCompare(right.slot, "en-US", {numeric: true}),
      )
      .map(player => `
        <div class="usage-detail-player">
          <div class="usage-detail-player-heading">
            <strong>${escapeHtml(player.name)}</strong>
            <span>Slot ${escapeHtml(player.slot)}${player.counted ? " · Counted" : ""}</span>
          </div>
          <div class="detail-metric">
            <span>Salary</span>
            <strong>${player.salary === null ? "—" : number(player.salary)}</strong>
          </div>
        </div>`).join("");

    modalRoot.innerHTML = `
      <div class="prospect-modal" role="dialog" aria-modal="true" aria-label="${team.division} salary detail">
        <button class="modal-backdrop" data-close-high-usage aria-label="Close"></button>
        <div class="prospect-modal-card usage-modal-card">
          <div class="modal-heading">
            <div>
              <div class="eyebrow">${escapeHtml(overview?.franchise ?? "")} · ${team.division}</div>
              <h2>Team Salary</h2>
              <p class="usage-modal-help">The highest ${team.salary.salary_player_limit} salaries count toward Team Salary.</p>
            </div>
            <button class="icon-button" data-close-high-usage aria-label="Close">×</button>
          </div>
          <div class="detail-summary">
            <div class="detail-metric"><span>Team Salary</span><strong>${number(team.salary.team_salary)} / ${number(team.salary.cap)}</strong></div>
            <div class="detail-metric"><span>Cap Space</span><strong>${number(team.salary.cap_space)}</strong></div>
          </div>
          <div class="usage-detail-list">${rows}</div>
        </div>
      </div>`;
    document.body.classList.add("modal-open");
    modalRoot.querySelectorAll<HTMLElement>("[data-close-high-usage]").forEach(element => {
      element.addEventListener("click", closeHighUsage);
    });
  };

  const openPlayoffParticipation = (team: TeamOverviewRow): void => {
    const rows = [...team.playoff_participation.players]
      .sort((left, right) =>
        Number(left.doubles.eligible && left.standard.eligible) -
          Number(right.doubles.eligible && right.standard.eligible) ||
        Math.min(left.doubles.counted_games, left.standard.counted_games) -
          Math.min(right.doubles.counted_games, right.standard.counted_games) ||
        left.slot.localeCompare(right.slot, "en-US", {numeric: true}),
      )
      .map(player => {
        const doublesState = player.doubles.eligible
          ? "Eligible"
          : `${player.doubles.remaining} needed`;
        const standardState = player.standard.eligible
          ? "Eligible"
          : `${player.standard.remaining} needed`;
        return `
        <div class="usage-detail-player">
          <div class="usage-detail-player-heading">
            <strong>${escapeHtml(player.name)}</strong>
            <span>Slot ${escapeHtml(player.slot)}</span>
          </div>
          <div class="playoff-mode-grid">
            <div class="detail-metric">
              <span>2s</span>
              <strong>${player.doubles.counted_games}/${team.playoff_participation.requirement}</strong>
              <small>${doublesState} · ${player.doubles.recorded_games} recorded · ${player.doubles.ncp_excluded_games} NCP excluded</small>
            </div>
            <div class="detail-metric">
              <span>3s</span>
              <strong>${player.standard.counted_games}/${team.playoff_participation.requirement}</strong>
              <small>${standardState} · ${player.standard.recorded_games} recorded · ${player.standard.ncp_excluded_games} NCP excluded</small>
            </div>
          </div>
        </div>`;
      }).join("");

    modalRoot.innerHTML = `
      <div class="prospect-modal" role="dialog" aria-modal="true" aria-label="${team.division} playoff participation">
        <button class="modal-backdrop" data-close-high-usage aria-label="Close"></button>
        <div class="prospect-modal-card usage-modal-card">
          <div class="modal-heading">
            <div>
              <div class="eyebrow">${escapeHtml(overview?.franchise ?? "")} · ${team.division}</div>
              <h2>Playoff Games</h2>
              <p class="usage-modal-help">2s and 3s playoff game eligibility are tracked separately. Players need ${team.playoff_participation.requirement} counted regular-season games in each mode. Processed NCP rounds are excluded from the mode they belong to.</p>
            </div>
            <button class="icon-button" data-close-high-usage aria-label="Close">×</button>
          </div>
          <div class="detail-summary">
            <div class="detail-metric"><span>2s eligible</span><strong>${team.playoff_participation.doubles_eligible}/${team.playoff_participation.roster}</strong></div>
            <div class="detail-metric"><span>3s eligible</span><strong>${team.playoff_participation.standard_eligible}/${team.playoff_participation.roster}</strong></div>
          </div>
          <div class="usage-detail-list">${rows}</div>
        </div>
      </div>`;
    document.body.classList.add("modal-open");
    modalRoot.querySelectorAll<HTMLElement>("[data-close-high-usage]").forEach(element => {
      element.addEventListener("click", closeHighUsage);
    });
  };

  const openPlayoffUsage = (team: TeamOverviewRow): void => {
    const usage = team.playoff_usage;
    const status = !usage.active
      ? `Usage tracking begins ${shortDate(team.high_usage.starts_on)}.`
      : !usage.data_available
        ? "Hagrid is awaiting current slot-usage data for this team."
        : usage.can_finish
          ? "The current slot-usage balance can still field valid 2s and 3s lineups through Match Week 10."
          : usage.reason === "2s"
            ? "The team does not have enough remaining 2s slot uses to complete the regular season."
            : usage.reason === "3s"
              ? "The team does not have enough remaining 3s slot uses to complete the regular season."
              : "The remaining combined slot uses cannot be distributed into valid lineups through Match Week 10.";

    const weeks = usage.match_weeks.length > 0
      ? `MW ${usage.match_weeks.join(", ")}`
      : "Regular season complete";

    const rows = [...team.high_usage.players]
      .sort((left, right) =>
        Number(right.high_usage) - Number(left.high_usage) ||
        left.slot.localeCompare(right.slot, "en-US", {numeric: true}),
      )
      .map(player => `
      <div class="usage-detail-player${player.high_usage ? " high-usage-player" : ""}">
        <div class="usage-detail-player-heading">
          <strong>${escapeHtml(player.name)}</strong>
          <span>Slot ${escapeHtml(player.slot)}${player.high_usage ? " · High Usage" : ""}</span>
        </div>
        <div class="usage-detail-grid">
          <div class="detail-metric">
            <span>2s</span>
            <strong>${player.doubles.used}/${player.doubles.limit}</strong>
            <small>${player.doubles.remaining} remaining</small>
          </div>
          <div class="detail-metric">
            <span>3s</span>
            <strong>${player.standard.used}/${player.standard.limit}</strong>
            <small>${player.standard.remaining} remaining</small>
          </div>
          <div class="detail-metric">
            <span>Combined</span>
            <strong>${player.combined.used}/${player.combined.limit}</strong>
            <small>${player.combined.remaining} remaining</small>
          </div>
        </div>
      </div>`).join("");

    modalRoot.innerHTML = `
      <div class="prospect-modal" role="dialog" aria-modal="true" aria-label="${team.division} usage">
        <button class="modal-backdrop" data-close-high-usage aria-label="Close"></button>
        <div class="prospect-modal-card usage-modal-card">
          <div class="modal-heading">
            <div>
              <div class="eyebrow">${escapeHtml(overview?.franchise ?? "")} · ${team.division}</div>
              <h2>Usage</h2>
              <p class="usage-modal-help">Regular slot usage comes from Sprocket role_usages, including processed NCP usage. The summary also checks whether enough 2s, 3s, and combined usage remains to complete Match Week 10 legally.</p>
            </div>
            <button class="icon-button" data-close-high-usage aria-label="Close">×</button>
          </div>
          <div class="notice-card"><p>${escapeHtml(status)}</p><small>${escapeHtml(weeks)}</small></div>
          <div class="detail-summary">
            <div class="detail-metric"><span>2s capacity</span><strong>${usage.capacity.doubles ?? "—"} / ${usage.required.doubles}</strong><small>available / required</small></div>
            <div class="detail-metric"><span>3s capacity</span><strong>${usage.capacity.standard ?? "—"} / ${usage.required.standard}</strong><small>available / required</small></div>
            <div class="detail-metric"><span>Combined</span><strong>${usage.capacity.combined ?? "—"} / ${usage.required.combined}</strong><small>available / required</small></div>
          </div>
          ${usage.active && usage.data_available
            ? `<div class="usage-detail-list">${rows}</div>`
            : ""}
        </div>
      </div>`;
    document.body.classList.add("modal-open");
    modalRoot.querySelectorAll<HTMLElement>("[data-close-high-usage]").forEach(element => {
      element.addEventListener("click", closeHighUsage);
    });
  };

  const mountEligibility = (): void => {
    if (eligibilityMounted) return;
    const teamRoot = panel.querySelector<HTMLElement>("#combined-team-eligibility");
    const playerRoot = panel.querySelector<HTMLElement>("#combined-player-eligibility");
    if (!teamRoot || !playerRoot) return;
    mountTeamEligibilityPanel(teamRoot, api, setStatus);
    mountEligibilityPanel(playerRoot, api, setStatus, true, ownPlayerId);
    eligibilityMounted = true;
  };

  const mountAvailability = (): void => {
    if (availabilityMounted) return;
    const personalRoot = panel.querySelector<HTMLElement>("#combined-my-availability");
    const teamRoot = panel.querySelector<HTMLElement>("#combined-team-availability");
    if (!personalRoot || !teamRoot) return;
    if (canEditOwnAvailability) {
      const personal = mountPersonalAvailabilityPanel(
        personalRoot,
        api,
        setStatus,
        currentWeekStart,
        windowConfig,
      );
      personalAvailabilityLoad = personal.load;
    } else {
      personalRoot.innerHTML = "";
    }
    mountTeamAvailabilityPanel(teamRoot, api, setStatus, currentWeekStart);
    availabilityMounted = true;
  };

  const switchPage = (page: string): void => {
    panel.querySelectorAll<HTMLButtonElement>("[data-team-page]").forEach(button => {
      button.classList.toggle("active", button.dataset.teamPage === page);
      button.setAttribute("aria-selected", button.dataset.teamPage === page ? "true" : "false");
    });
    panel.querySelectorAll<HTMLElement>("[data-team-page-panel]").forEach(section => {
      section.classList.toggle("hidden", section.dataset.teamPagePanel !== page);
    });
    if (page === "overview") void load();
    if (page === "eligibility") mountEligibility();
    if (page === "availability") {
      mountAvailability();
      if (!personalAvailabilityLoaded && personalAvailabilityLoad) {
        personalAvailabilityLoaded = true;
        void personalAvailabilityLoad().catch(error =>
          setStatus(error instanceof Error ? error.message : String(error), "error"),
        );
      }
    }
  };

  const render = (): void => {
    if (!overview) return;
    if (overview.teams.length === 0) {
      cards.innerHTML = `<div class="table-empty"><strong>No visible divisional roster was found.</strong></div>`;
      return;
    }

    cards.innerHTML = overview.teams.map(team => {
      const highUsagePlayers = team.high_usage.players.filter(player => player.high_usage);
      const slotsText = team.slots.open === 0
        ? "Roster full"
        : `${team.slots.open} open slot${team.slots.open === 1 ? "" : "s"}`;
      const salaryByPlayer = new Map(
        team.salary.players.map(player => [player.sprocket_player_id, player]),
      );
      const rosterRows = team.eligibility.players.map(player => {
        const salary = salaryByPlayer.get(player.sprocket_player_id);
        const eligibilityText = player.eligible === null ? "Lock status pending / unavailable" : team.eligibility.lock_phase === "locked" ? (player.eligible ? "Eligible — Locked" : "Not Eligible — Locked") : player.requirement === null
          ? (player.eligible ? "Eligible" : "Not eligible")
          : player.eligible
            ? `Eligible · ${number(player.points ?? 0)}/${number(player.requirement)} SP`
            : `${number(player.points ?? 0)}/${number(player.requirement)} SP`;
        return `
          <div class="overview-player-row">
            <div class="overview-player-name">
              <strong>${escapeHtml(player.name)}</strong>
              <span>Slot ${escapeHtml(player.slot)}</span>
            </div>
            <div class="overview-player-fact${player.eligible ? " good" : " attention"}">
              <span>Eligibility</span>
              <strong>${escapeHtml(eligibilityText)}</strong>
            </div>
            <div class="overview-player-fact overview-player-salary">
              <span>Salary</span>
              <strong>${salary?.salary === null || salary?.salary === undefined ? "—" : number(salary.salary)}</strong>
            </div>
          </div>`;
      }).join("");

      const usageStatus = !team.playoff_usage.active || !team.playoff_usage.data_available
        ? "—"
        : team.playoff_usage.can_finish ? "On track" : "At risk";
      const usageDetail = !team.high_usage.active
        ? `Begins ${shortDate(team.high_usage.starts_on)}`
        : !team.high_usage.data_available
          ? "Awaiting usage data"
          : `${highUsagePlayers.length} high usage · ${team.playoff_usage.remaining_weeks} week${team.playoff_usage.remaining_weeks === 1 ? "" : "s"} remaining`;

      return `
        <article class="team-overview-card">
          <div class="team-overview-card-title">
            <div><div class="eyebrow">${escapeHtml(overview?.franchise ?? "")}</div><h3>${team.division}</h3></div>
            <span class="team-roster-count">${team.roster_count}/${team.roster_limit} players</span>
          </div>
          <div class="team-overview-metrics">
            <button data-open-team-page="eligibility">
              <span>Eligibility</span>
              <strong>${team.eligibility.lock_phase === "pending" ? "Pending" : team.eligibility.eligible + "/" + team.roster_count}</strong>
              <small>${team.eligibility.lock_phase === "pending" ? "Awaiting lock snapshot" : team.eligibility.lock_phase === "locked" ? "Eligibility locked" : team.eligibility.attention === 0 ? "Everyone eligible" : `${team.eligibility.attention} need attention`}</small>
            </button>
            <div>
              <span>Slots</span>
              <strong>${team.slots.filled}/${team.slots.limit}</strong>
              <small>${escapeHtml(slotsText)}</small>
            </div>
            <button data-open-salary="${team.division}">
              <span>Team Salary</span>
              <strong>${number(team.salary.team_salary)} / ${number(team.salary.cap)}</strong>
              <small>Cap space ${number(team.salary.cap_space)}</small>
            </button>
            <button data-open-playoff-games="${team.division}">
              <span>Playoff Games</span>
              <strong>See Team</strong>
              <small>2s and 3s tracked separately</small>
            </button>
            <button data-open-playoff-usage="${team.division}">
              <span>Usage</span>
              <strong>${usageStatus}</strong>
              <small>${escapeHtml(usageDetail)}</small>
            </button>
            <button data-open-team-page="availability">
              <span>Availability</span>
              <strong>${team.availability.submitted}/${team.availability.roster}</strong>
              <small>${team.availability.missing === 0 ? "All submitted" : `${team.availability.missing} missing`}</small>
            </button>
          </div>
          <div class="team-roster-snapshot">
            <div class="team-roster-snapshot-heading">
              <strong>Roster</strong>
              <span>Eligibility · Salary</span>
            </div>
            <div class="overview-player-list">${rosterRows}</div>
          </div>
        </article>`;
    }).join("");

    cards.querySelectorAll<HTMLButtonElement>("[data-open-team-page]").forEach(button => {
      button.addEventListener("click", () => switchPage(button.dataset.openTeamPage ?? "overview"));
    });
    cards.querySelectorAll<HTMLButtonElement>("[data-open-salary]").forEach(button => {
      button.addEventListener("click", () => {
        const division = button.dataset.openSalary as Division | undefined;
        const team = overview?.teams.find(value => value.division === division);
        if (team) openSalary(team);
      });
    });
    cards.querySelectorAll<HTMLButtonElement>("[data-open-playoff-games]").forEach(button => {
      button.addEventListener("click", () => {
        const division = button.dataset.openPlayoffGames as Division | undefined;
        const team = overview?.teams.find(value => value.division === division);
        if (team) openPlayoffParticipation(team);
      });
    });
    cards.querySelectorAll<HTMLButtonElement>("[data-open-playoff-usage]").forEach(button => {
      button.addEventListener("click", () => {
        const division = button.dataset.openPlayoffUsage as Division | undefined;
        const team = overview?.teams.find(value => value.division === division);
        if (team) openPlayoffUsage(team);
      });
    });
  };

  const load = async (): Promise<void> => {
    try {
      setStatus("Loading team overview…");
      overview = await api<TeamOverviewResponse>("/api/activity/team-overview");
      render();
      setStatus(
        `Loaded ${overview.teams.length} visible divisional team${overview.teams.length === 1 ? "" : "s"}.`,
        "success",
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      cards.innerHTML = `<div class="table-empty"><strong>Could not load Team Overview.</strong><span>${escapeHtml(message)}</span></div>`;
      setStatus(message, "error");
    }
  };

  panel.querySelectorAll<HTMLButtonElement>("[data-team-page]").forEach(button => {
    button.addEventListener("click", () => switchPage(button.dataset.teamPage ?? "overview"));
  });
  panel.querySelector("#team-overview-refresh")?.addEventListener("click", () => void load());
  panel.addEventListener("keydown", event => {
    if (event.key === "Escape" && modalRoot.innerHTML) closeHighUsage();
  });

  void load();
}
