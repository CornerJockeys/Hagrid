export type TeamEligibilityApi = <T>(path: string, init?: RequestInit) => Promise<T>;
export type TeamEligibilityStatus = (
  message: string,
  kind?: "normal" | "success" | "error",
) => void;

type Division = "all" | "FL" | "AL" | "CL" | "ML";

interface TeamEligibilityPlayer {
  sprocket_player_id: string;
  name: string;
  division: string | null;
  slot: string | null;
  salary: number | null;
  current_scrim_points: number | null;
  calculated_current_points: number | null;
  requirement: number | null;
  current_week_eligible: boolean | null;
  source_week_eligible: boolean | null;
  eligible_through: string | null;
  source_as_of: string | null;
  joined_date: string | null;
  seasons_played: number | null;
  seasons: string[];
}

interface TeamEligibilityResponse {
  lock_phase?: "live" | "pending" | "locked";
  franchise: string;
  today: string;
  week_start: string;
  division: Division;
  visible_divisions: Exclude<Division, "all">[];
  players: TeamEligibilityPlayer[];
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

function formatDate(value: string | null): string {
  if (!value) return "—";
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return value;
  const date = new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`);
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function salary(value: number | null): string {
  if (value === null || !Number.isFinite(value)) return "—";
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export function mountTeamEligibilityPanel(
  panel: HTMLElement,
  api: TeamEligibilityApi,
  setStatus: TeamEligibilityStatus,
): void {
  let division: Division = "all";
  let data: TeamEligibilityResponse | null = null;

  panel.innerHTML = `
    <div class="panel-heading">
      <div>
        <div class="eyebrow">Team · Scrim Eligibility</div>
        <h2>Team Eligibility</h2>
        <p>Review the competitive roster you can see at a glance. Status follows Hagrid's weekly eligibility latch, while points and Eligible Through come from the current Sprocket publications.</p>
      </div>
    </div>
    <div class="toolbar eligibility-toolbar">
      <div class="segmented-control" id="team-eligibility-divisions">
        <button class="secondary-button active" data-team-eligibility-division="all">All</button>
        <button class="secondary-button" data-team-eligibility-division="FL">FL</button>
        <button class="secondary-button" data-team-eligibility-division="AL">AL</button>
        <button class="secondary-button" data-team-eligibility-division="CL">CL</button>
        <button class="secondary-button" data-team-eligibility-division="ML">ML</button>
      </div>
      <button id="team-eligibility-refresh" class="secondary-button">Refresh</button>
    </div>
    <div id="team-eligibility-content" class="eligibility-content">
      <div class="table-empty"><strong>Loading team eligibility…</strong></div>
    </div>`;

  const output = panel.querySelector<HTMLElement>("#team-eligibility-content");
  if (!output) return;

  const syncButtons = (): void => {
    const visibleDivisions = data?.visible_divisions ?? [];
    const hasData = data !== null;
    panel.querySelectorAll<HTMLButtonElement>("[data-team-eligibility-division]").forEach(button => {
      const value = button.dataset.teamEligibilityDivision as Division | undefined;
      const visible = !hasData ||
        value === "all" ||
        (value ? visibleDivisions.includes(value as Exclude<Division, "all">) : false);
      button.hidden = !visible || (value === "all" && hasData && visibleDivisions.length <= 1);
      button.classList.toggle("active", button.dataset.teamEligibilityDivision === division);
    });
  };

  const render = (): number => {
    if (!data) return 0;
    const players = data.players.filter(player => division === "all" || player.division === division);
    if (players.length === 0) {
      output.innerHTML = `<div class="table-empty"><strong>No competitive roster entries matched this division.</strong></div>`;
      return 0;
    }

    const phase = data.lock_phase ?? "live";
    const locked = phase !== "live";
    const eligible = players.filter(player => player.current_week_eligible).length;
    const mismatches = players.filter(player => player.current_week_eligible !== player.source_week_eligible).length;

    output.innerHTML = `
      <div class="eligibility-summary">
        <div><span>Roster</span><strong>${players.length}</strong></div>
        <div><span>${locked ? "Eligible at lock" : "Eligible this week"}</span><strong>${phase === "pending" ? "—" : eligible}</strong></div>
        <div><span>${locked ? "Not eligible / unknown" : "Need attention"}</span><strong>${phase === "pending" ? "—" : players.length - eligible}</strong></div>
        ${locked ? "" : `<div><span>Source mismatches</span><strong>${mismatches}</strong></div>`}
      </div>
      <div class="prospect-table-scroll">
        <table class="prospect-table">
          <thead><tr><th>Player</th><th>Division</th><th>Slot</th><th>Status</th><th>${locked ? "Lock points" : "Points"}</th><th>Req.</th><th>${locked ? "Lock date" : "Eligible Through"}</th><th>Salary</th></tr></thead>
          <tbody>
            ${players.map(player => `
              <tr>
                <td class="prospect-name"><strong>${escapeHtml(player.name)}</strong></td>
                <td>${escapeHtml(player.division ?? "—")}</td>
                <td>${escapeHtml(player.slot ?? "—")}</td>
                <td><span class="eligibility-status ${player.current_week_eligible ? "eligible" : "ineligible"}">${player.current_week_eligible === null ? "Pending / unavailable" : (player.current_week_eligible ? "Eligible" : "Not eligible") + (locked ? " — Locked" : "")}</span></td>
                <td class="numeric">${player.current_scrim_points ?? "—"}</td>
                <td class="numeric">${player.requirement ?? "—"}</td>
                <td>${locked ? "Jan 4, 2027" : escapeHtml(formatDate(player.eligible_through))}</td>
                <td class="numeric">${escapeHtml(salary(player.salary))}</td>
              </tr>`).join("")}
          </tbody>
        </table>
      </div>
      ${locked ? `<div class="eligibility-note">${phase === "pending" ? "Final eligibility snapshot pending after the deadline." : "Eligibility is frozen as of Jan 4 at noon Eastern."}</div>` : ""}
      ${!locked && mismatches > 0 ? `<div class="eligibility-note warning">${mismatches} player${mismatches === 1 ? "" : "s"} currently differ between Hagrid's weekly-latched calculation and Sprocket's Eligible Through field.</div>` : ""}
    `;
    return players.length;
  };

  const load = async (): Promise<void> => {
    try {
      setStatus("Loading team eligibility…");
      data = await api<TeamEligibilityResponse>(
        "/api/activity/eligibility/team?division=all",
      );
      if (data.visible_divisions.length === 1) {
        division = data.visible_divisions[0];
      }
      syncButtons();
      const visible = render();
      setStatus(`Loaded ${data.players.length} team eligibility row${data.players.length === 1 ? "" : "s"}; showing ${visible}.`, "success");
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      output.innerHTML = `<div class="table-empty"><strong>Could not load team eligibility.</strong><span>${escapeHtml(message)}</span></div>`;
      setStatus(message, "error");
    }
  };

  panel.querySelectorAll<HTMLButtonElement>("[data-team-eligibility-division]").forEach(button => {
    button.addEventListener("click", () => {
      const value = button.dataset.teamEligibilityDivision;
      if (value !== "all" && value !== "FL" && value !== "AL" && value !== "CL" && value !== "ML") return;
      if (value === division) return;
      division = value;
      syncButtons();
      const visible = render();
      setStatus(`Showing ${visible} ${division === "all" ? "team" : division} eligibility row${visible === 1 ? "" : "s"}.`, "success");
    });
  });
  panel.querySelector("#team-eligibility-refresh")?.addEventListener("click", () => void load());

  syncButtons();
  void load();
}
