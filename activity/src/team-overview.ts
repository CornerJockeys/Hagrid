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

interface SalaryPlayer {
  sprocket_player_id: string;
  name: string;
  slot: string;
  salary: number | null;
  counted: boolean;
}

interface PlayoffUsageOverview {
  active: boolean;
  data_available: boolean;
  remaining_weeks: number;
  match_weeks: number[];
  can_finish: boolean | null;
  required: {
    doubles: number;
    standard: number;
    combined: number;
  };
  available: {
    doubles: number | null;
    standard: number | null;
    combined: number | null;
  };
}

interface TeamOverviewRow {
  division: Division;
  roster_count: number;
  roster_limit: number;
  eligibility: {
    eligible: number;
    attention: number;
  };
  salary: {
    team_salary: number;
    cap: number;
    cap_space: number;
    counted_players: number;
    salary_player_limit: number;
    players: SalaryPlayer[];
  };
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
  playoff_usage: PlayoffUsageOverview;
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

function usageLine(label: string, value: UsageBand): string {
  return `${label} ${value.used}/${value.limit} · ${value.remaining} left`;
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
    <div id="team-overview-modal"></div>`;

  const cards = panel.querySelector<HTMLElement>("#team-overview-cards");
  const modalRoot = panel.querySelector<HTMLElement>("#team-overview-modal");
  if (!cards || !modalRoot) return;

  const closeTeamModal = (): void => {
    modalRoot.innerHTML = "";
    document.body.classList.remove("modal-open");
  };

  const openHighUsage = (team: TeamOverviewRow): void => {
    const status = !team.high_usage.active
      ? `Usage tracking begins ${shortDate(team.high_usage.starts_on)}.`
      : !team.high_usage.data_available
        ? "Hagrid is awaiting current slot-usage data for this team."
        : "";

    const rows = team.high_usage.players.map(player => `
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
      <div class="prospect-modal" role="dialog" aria-modal="true" aria-label="${team.division} high usage">
        <button class="modal-backdrop" data-close-team-modal aria-label="Close"></button>
        <div class="prospect-modal-card usage-modal-card">
          <div class="modal-heading">
            <div>
              <div class="eyebrow">${escapeHtml(overview?.franchise ?? "")} · ${team.division}</div>
              <h2>Slot Usage</h2>
              <p class="usage-modal-help">All occupied slots are listed. Players with two or fewer uses remaining in either 2s or 3s are moved to the top.</p>
            </div>
            <button class="icon-button" data-close-team-modal aria-label="Close">×</button>
          </div>
          ${status
            ? `<div class="notice-card"><p>${escapeHtml(status)}</p></div>`
            : `<div class="usage-detail-list">${rows}</div>`}
        </div>
      </div>`;
    document.body.classList.add("modal-open");
    modalRoot.querySelectorAll<HTMLElement>("[data-close-team-modal]").forEach(element => {
      element.addEventListener("click", closeTeamModal);
    });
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
            <span>Slot ${escapeHtml(player.slot)}${player.counted ? " · Counted in Team Salary" : ""}</span>
          </div>
          <div class="detail-metric">
            <span>Salary</span>
            <strong>${player.salary === null ? "—" : number(player.salary)}</strong>
          </div>
        </div>`).join("");

    modalRoot.innerHTML = `
      <div class="prospect-modal" role="dialog" aria-modal="true" aria-label="${team.division} salary detail">
        <button class="modal-backdrop" data-close-team-modal aria-label="Close"></button>
        <div class="prospect-modal-card usage-modal-card">
          <div class="modal-heading">
            <div>
              <div class="eyebrow">${escapeHtml(overview?.franchise ?? "")} · ${team.division}</div>
              <h2>Team Salary</h2>
              <p class="usage-modal-help">The highest ${team.salary.salary_player_limit} salaries count toward Team Salary for this division.</p>
            </div>
            <button class="icon-button" data-close-team-modal aria-label="Close">×</button>
          </div>
          <div class="detail-summary">
            <div class="detail-metric"><span>Team Salary</span><strong>${number(team.salary.team_salary)} / ${number(team.salary.cap)}</strong></div>
            <div class="detail-metric"><span>Cap Space</span><strong>${number(team.salary.cap_space)}</strong></div>
          </div>
          <div class="usage-detail-list">${rows}</div>
        </div>
      </div>`;
    document.body.classList.add("modal-open");
    modalRoot.querySelectorAll<HTMLElement>("[data-close-team-modal]").forEach(element => {
      element.addEventListener("click", closeTeamModal);
    });
  };

  const openPlayoffUsage = (team: TeamOverviewRow): void => {
    const usage = team.playoff_usage;
    const status = !usage.active
      ? "Usage tracking has not started yet."
      : !usage.data_available
        ? "Hagrid is awaiting current slot-usage data for this team."
        : usage.can_finish
          ? "Current remaining slot usage can cover every remaining Match Week through Match Week 10."
          : "Current remaining slot usage cannot cover every required 2s/3s lineup through Match Week 10.";

    const remainingLabel = usage.match_weeks.length > 0
      ? `MW ${usage.match_weeks.join(", ")}`
      : "Regular season complete";

    modalRoot.innerHTML = `
      <div class="prospect-modal" role="dialog" aria-modal="true" aria-label="${team.division} playoff usage">
        <button class="modal-backdrop" data-close-team-modal aria-label="Close"></button>
        <div class="prospect-modal-card usage-modal-card">
          <div class="modal-heading">
            <div>
              <div class="eyebrow">${escapeHtml(overview?.franchise ?? "")} · ${team.division}</div>
              <h2>Playoff Usage</h2>
              <p class="usage-modal-help">MLE requires enough remaining slot usage to field valid lineups through Match Week 10. Each remaining week needs 2 slot uses in 2s and 3 in 3s.</p>
            </div>
            <button class="icon-button" data-close-team-modal aria-label="Close">×</button>
          </div>
          <div class="notice-card"><p>${escapeHtml(status)}</p><small>${escapeHtml(remainingLabel)}</small></div>
          <div class="detail-summary">
            <div class="detail-metric"><span>2s</span><strong>${usage.available.doubles ?? "—"} / ${usage.required.doubles}</strong><small>available / required</small></div>
            <div class="detail-metric"><span>3s</span><strong>${usage.available.standard ?? "—"} / ${usage.required.standard}</strong><small>available / required</small></div>
            <div class="detail-metric"><span>Combined</span><strong>${usage.available.combined ?? "—"} / ${usage.required.combined}</strong><small>available / required</small></div>
          </div>
        </div>
      </div>`;
    document.body.classList.add("modal-open");
    modalRoot.querySelectorAll<HTMLElement>("[data-close-team-modal]").forEach(element => {
      element.addEventListener("click", closeTeamModal);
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
      const highUsageText = !team.high_usage.active
        ? `Begins ${shortDate(team.high_usage.starts_on)}`
        : !team.high_usage.data_available
          ? "Awaiting usage data"
          : highUsagePlayers.length === 0
            ? "No players near mode limits"
            : `${highUsagePlayers.length} player${highUsagePlayers.length === 1 ? "" : "s"} near a mode limit`;
      const usageRows = team.high_usage.active && team.high_usage.data_available
        ? team.high_usage.players.map(player => `
            <div class="overview-slot-usage${player.high_usage ? " high" : ""}">
              <div class="overview-slot-usage-heading">
                <strong>Slot ${escapeHtml(player.slot)}</strong>
                <span>${escapeHtml(player.name)}</span>
              </div>
              <div class="overview-slot-usage-modes">
                <div class="overview-slot-usage-mode usage-2s">
                  <span>2s</span>
                  <strong>${player.doubles.used}/${player.doubles.limit}</strong>
                </div>
                <div class="overview-slot-usage-mode usage-3s">
                  <span>3s</span>
                  <strong>${player.standard.used}/${player.standard.limit}</strong>
                </div>
              </div>
            </div>`).join("")
        : "";
      const slotsText = team.slots.open === 0
        ? "Roster full"
        : `${team.slots.open} open slot${team.slots.open === 1 ? "" : "s"}`;

      return `
        <article class="team-overview-card">
          <div class="team-overview-card-title">
            <div><div class="eyebrow">${escapeHtml(overview?.franchise ?? "")}</div><h3>${team.division}</h3></div>
            <span class="team-roster-count">${team.roster_count}/${team.roster_limit} players</span>
          </div>
          <div class="team-overview-metrics">
            <button data-open-team-page="eligibility">
              <span>Eligibility</span>
              <strong>${team.eligibility.eligible}/${team.roster_count}</strong>
              <small>${team.eligibility.attention === 0 ? "Everyone eligible" : `${team.eligibility.attention} need attention`}</small>
            </button>
            <div>
              <span>Slots</span>
              <strong>${team.slots.filled}/${team.slots.limit}</strong>
              <small>${escapeHtml(slotsText)}</small>
            </div>
            <button class="team-high-usage" data-open-high-usage="${team.division}">
              <span>High Usage</span>
              <strong>${team.high_usage.active && team.high_usage.data_available ? highUsagePlayers.length : "—"}</strong>
              <small>${escapeHtml(highUsageText)}</small>
              ${usageRows ? `<div class="overview-slot-usage-list">${usageRows}</div>` : ""}
              ${usageRows ? '<small class="usage-click-hint">Click for combined usage and remaining totals.</small>' : ""}
            </button>
            <button data-open-salary="${team.division}">
              <span>Team Salary</span>
              <strong>${number(team.salary.team_salary)} / ${number(team.salary.cap)}</strong>
              <small>Cap space ${number(team.salary.cap_space)} · click for players</small>
            </button>
            <button data-open-playoff-usage="${team.division}">
              <span>Playoff Usage</span>
              <strong>${!team.playoff_usage.active || !team.playoff_usage.data_available
                ? "—"
                : team.playoff_usage.can_finish ? "On track" : "Shortfall"}</strong>
              <small>${team.playoff_usage.remaining_weeks === 0
                ? "Regular season complete"
                : `${team.playoff_usage.remaining_weeks} Match Week${team.playoff_usage.remaining_weeks === 1 ? "" : "s"} remaining`}</small>
            </button>
            <button data-open-team-page="availability">
              <span>Availability</span>
              <strong>${team.availability.submitted}/${team.availability.roster}</strong>
              <small>${team.availability.missing === 0 ? "All submitted" : `${team.availability.missing} missing`}</small>
            </button>
          </div>
        </article>`;
    }).join("");

    cards.querySelectorAll<HTMLButtonElement>("[data-open-team-page]").forEach(button => {
      button.addEventListener("click", () => switchPage(button.dataset.openTeamPage ?? "overview"));
    });
    cards.querySelectorAll<HTMLButtonElement>("[data-open-high-usage]").forEach(button => {
      button.addEventListener("click", () => {
        const division = button.dataset.openHighUsage as Division | undefined;
        const team = overview?.teams.find(value => value.division === division);
        if (team) openHighUsage(team);
      });
    });
    cards.querySelectorAll<HTMLButtonElement>("[data-open-salary]").forEach(button => {
      button.addEventListener("click", () => {
        const division = button.dataset.openSalary as Division | undefined;
        const team = overview?.teams.find(value => value.division === division);
        if (team) openSalary(team);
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
    if (event.key === "Escape" && modalRoot.innerHTML) closeTeamModal();
  });

  void load();
}
