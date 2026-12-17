import {availabilityCopyText, availabilityTimesCopyText} from "./availability-copy";
import {enableMobileHorizontalScroll} from "./horizontal-scroll";
export type TeamAvailabilityApi = <T>(path: string, init?: RequestInit) => Promise<T>;
export type TeamAvailabilityStatus = (
  message: string,
  kind?: "normal" | "success" | "error",
) => void;

type Resolution = 30 | 60;
type SlotState = 1 | 2;
type TeamDivisionFilter = "all" | "FL" | "AL" | "CL" | "ML";

interface AvailabilitySlot {
  day: number;
  minute: number;
  state: SlotState;
}

interface TeamPlayer {
  sprocketPlayerId: string;
  discordUserId: string | null;
  name: string;
  division: string | null;
  salary: number | null;
  slot: string | null;
  staffPosition: string | null;
  submitted: boolean;
  linked: boolean;
  updatedAt: string | null;
  submissionSource: "player" | "staff" | null;
  enteredByDiscordId: string | null;
  eligibleForWeek: boolean | null;
  eligibilityLockPhase?: "live" | "pending" | "locked";
  slots: AvailabilitySlot[];
  joined_date: string | null;
  seasons_played: number | null;
  seasons: string[];
}

interface AvailabilityImportEntry {
  sprocketPlayerId: string;
  name: string;
  slots: AvailabilitySlot[];
  sourceLines: string[];
}

interface AvailabilityImportResponse {
  ok: boolean;
  committed: boolean;
  week_start: string;
  entries: AvailabilityImportEntry[];
  errors: string[];
}

interface TeamAvailabilityResponse {
  week_start: string;
  division: string;
  can_copy_overlaps: boolean;
  can_manage_availability: boolean;
  visible_divisions: Exclude<TeamDivisionFilter, "all">[];
  window: {
    start_minute: number;
    end_minute: number;
    base_resolution_minutes: number;
  };
  players: TeamPlayer[];
  missing: TeamPlayer[];
  divisions: string[];
}

const dayNames = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const teamDivisions: Exclude<TeamDivisionFilter, "all">[] = ["FL", "AL", "CL", "ML"];

function escapeHtml(value: string): string {
  return value.replace(/[&<>'"]/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "'": "&#39;",
    '"': "&quot;",
  })[char] ?? char);
}

function shiftWeek(value: string, amount: number): string {
  const date = new Date(`${value}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + amount * 7);
  return date.toISOString().slice(0, 10);
}

function currentEasternWeekStart(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  }).formatToParts(now);
  const value = (type: string): string => parts.find(part => part.type === type)?.value ?? "";
  const weekday = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(value("weekday"));
  const date = new Date(Date.UTC(Number(value("year")), Number(value("month")) - 1, Number(value("day"))));
  date.setUTCDate(date.getUTCDate() - ((weekday + 6) % 7));
  return date.toISOString().slice(0, 10);
}

function formatWeek(value: string): string {
  const start = new Date(`${value}T00:00:00Z`);
  const end = new Date(start);
  end.setUTCDate(end.getUTCDate() + 6);
  const fmt = new Intl.DateTimeFormat("en-US", {month: "short", day: "numeric", timeZone: "UTC"});
  return `${fmt.format(start)} – ${fmt.format(end)}`;
}

function formatTime(minute: number): string {
  const hour24 = Math.floor(minute / 60) % 24;
  const mins = minute % 60;
  const suffix = hour24 >= 12 ? "PM" : "AM";
  const hour12 = hour24 % 12 || 12;
  return `${hour12}:${String(mins).padStart(2, "0")} ${suffix}`;
}

function formatTimestamp(value: string | null): string {
  if (!value) return "Not submitted";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "America/New_York",
    timeZoneName: "short",
  }).format(parsed);
}

function key(day: number, minute: number): string {
  return `${day}:${minute}`;
}

function slotMap(player: TeamPlayer): Map<string, SlotState> {
  return new Map(player.slots.map(slot => [key(slot.day, slot.minute), slot.state]));
}

function playerAvailableForDisplay(
  player: TeamPlayer,
  day: number,
  minute: number,
  resolution: Resolution,
): {available: boolean; preferred: boolean} {
  if (!player.submitted) return {available: false, preferred: false};
  const values = slotMap(player);
  let preferred = true;
  for (let offset = 0; offset < resolution; offset += 30) {
    const state = values.get(key(day, minute + offset));
    if (state !== 1 && state !== 2) return {available: false, preferred: false};
    if (state !== 2) preferred = false;
  }
  return {available: true, preferred};
}

function compressSlotRanges(slots: AvailabilitySlot[], day: number): string {
  const minutes = slots
    .filter(slot => slot.day === day)
    .map(slot => slot.minute)
    .sort((a, b) => a - b);
  if (minutes.length === 0) return "Unavailable";

  const ranges: Array<{start: number; end: number}> = [];
  let start = minutes[0];
  let previous = minutes[0];
  for (const minute of minutes.slice(1)) {
    if (minute === previous + 30) {
      previous = minute;
      continue;
    }
    ranges.push({start, end: previous + 30});
    start = minute;
    previous = minute;
  }
  ranges.push({start, end: previous + 30});
  return ranges.map(range => `${formatTime(range.start)}–${formatTime(range.end)}`).join(", ");
}

function compressRanges(player: TeamPlayer, day: number): string {
  return compressSlotRanges(player.slots, day);
}

function detailModal(title: string, body: string): string {
  return `
    <div class="prospect-modal team-detail-modal" role="dialog" aria-modal="true">
      <button class="modal-backdrop" data-close-team-detail aria-label="Close detail"></button>
      <div class="prospect-modal-card team-modal-card">
        <div class="modal-heading"><h2>${escapeHtml(title)}</h2><button class="icon-button" data-close-team-detail aria-label="Close detail">×</button></div>
        ${body}
      </div>
    </div>`;
}

export function mountTeamAvailabilityPanel(
  panel: HTMLElement,
  api: TeamAvailabilityApi,
  setStatus: TeamAvailabilityStatus,
  initialWeek: string,
): void {
  let weekStart = initialWeek;
  let followsCurrentWeek = true;
  let resolution: Resolution = 60;
  let selectedDivision: TeamDivisionFilter = "all";
  let excludeIneligibleFromCopy = false;
  let data: TeamAvailabilityResponse | null = null;
  let loadVersion = 0;

  panel.innerHTML = `
    <div class="panel-heading">
      <div><div class="eyebrow">Team · Eastern Time (ET)</div><h2>Team Availability</h2>
        <p>Compare the current competitive roster, spot missing submissions, and open any time block or player for detail.</p></div>
      <div class="week-picker">
        <button id="team-previous-week" class="icon-button" aria-label="Previous week">←</button>
        <div><strong id="team-week-label">${formatWeek(weekStart)}</strong><span>Team view</span></div>
        <button id="team-next-week" class="icon-button" aria-label="Next week">→</button>
      </div>
    </div>
    <div class="toolbar team-toolbar">
      <div class="team-division-control">
        <span>Division</span>
        <div class="team-division-filter" role="group" aria-label="Filter team availability by division">
          <button type="button" class="team-division-button active" data-team-division="all" aria-pressed="true">All</button>
          ${teamDivisions.map(division => `<button type="button" class="team-division-button" data-team-division="${division}" aria-pressed="false">${division}</button>`).join("")}
        </div>
      </div>
      <label>Time blocks<select id="team-resolution"><option value="60">1 hour</option><option value="30">30 minutes</option></select></label>
      <button id="team-import-availability" class="secondary-button" type="button" hidden>Add player availability</button>
      <div id="team-copy-controls" class="team-copy-controls" hidden>
        <button id="copy-2-plus-times" class="secondary-button" type="button">Copy 2+ times</button>
        <button id="copy-3-plus-times" class="secondary-button" type="button">Copy 3+ times</button>
        <button id="copy-2-plus-players" class="secondary-button" type="button">Copy 2+ players</button>
        <button id="copy-3-plus-players" class="secondary-button" type="button">Copy 3+ players</button>
        <label class="copy-filter-toggle">
          <input id="copy-exclude-ineligible" type="checkbox">
          <span>Exclude ineligible players</span>
        </label>
      </div>
      <button id="team-refresh" class="secondary-button">Refresh</button>
    </div>
    <div id="team-summary" class="staff-summary"></div>
    <div id="team-missing" class="missing-card"></div>
    <div class="mobile-horizontal-scroll-controls" aria-label="Team availability horizontal scroll controls">
      <button type="button" id="team-scroll-left" class="secondary-button">← Left</button>
      <button type="button" id="team-scroll-right" class="secondary-button">Right →</button>
    </div>
    <div id="team-availability-scroll" class="availability-scroll team-availability-scroll"><div id="team-availability-grid" class="availability-grid team-grid"></div></div>
    <div class="table-card team-roster-card" id="team-roster"></div>
    <div id="team-detail-root"></div>`;

  const divisionButtons = [...panel.querySelectorAll<HTMLButtonElement>("[data-team-division]")];
  const resolutionSelect = panel.querySelector<HTMLSelectElement>("#team-resolution");
  const label = panel.querySelector<HTMLElement>("#team-week-label");
  const summary = panel.querySelector<HTMLElement>("#team-summary");
  const missing = panel.querySelector<HTMLElement>("#team-missing");
  const grid = panel.querySelector<HTMLElement>("#team-availability-grid");
  const roster = panel.querySelector<HTMLElement>("#team-roster");
  const detailRoot = panel.querySelector<HTMLElement>("#team-detail-root");
  const copyControls = panel.querySelector<HTMLElement>("#team-copy-controls");
  const excludeIneligibleCheckbox = panel.querySelector<HTMLInputElement>("#copy-exclude-ineligible");
  const importButton = panel.querySelector<HTMLButtonElement>("#team-import-availability");
  const scroller = panel.querySelector<HTMLElement>("#team-availability-scroll");
  if (!resolutionSelect || !label || !summary || !missing || !grid || !roster || !detailRoot || !copyControls || !excludeIneligibleCheckbox || !importButton || !scroller) return;

  enableMobileHorizontalScroll(
    scroller,
    panel.querySelector<HTMLButtonElement>("#team-scroll-left"),
    panel.querySelector<HTMLButtonElement>("#team-scroll-right"),
  );

  const syncDivisionButtons = (): void => {
    const visibleDivisions = data?.visible_divisions ?? [];
    const hasData = data !== null;
    for (const button of divisionButtons) {
      const value = button.dataset.teamDivision as TeamDivisionFilter | undefined;
      const allowed = !hasData ||
        value === "all" ||
        (value ? visibleDivisions.includes(value as Exclude<TeamDivisionFilter, "all">) : false);
      button.hidden = !allowed || (value === "all" && hasData && visibleDivisions.length <= 1);
      const active = button.dataset.teamDivision === selectedDivision;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    }
  };

  const closeDetail = (): void => {
    detailRoot.innerHTML = "";
    document.body.classList.remove("modal-open");
  };

  const bindClose = (): void => {
    detailRoot.querySelectorAll<HTMLElement>("[data-close-team-detail]").forEach(element => {
      element.addEventListener("click", closeDetail);
    });
  };

  const openTimeDetail = (day: number, minute: number): void => {
    if (!data) return;
    const available: TeamPlayer[] = [];
    const unavailable: TeamPlayer[] = [];
    const missingPlayers: TeamPlayer[] = [];
    for (const player of data.players) {
      if (!player.submitted) {
        missingPlayers.push(player);
        continue;
      }
      if (playerAvailableForDisplay(player, day, minute, resolution).available) available.push(player);
      else unavailable.push(player);
    }
    const group = (heading: string, values: TeamPlayer[], empty: string): string => `
      <section class="time-detail-group"><h3>${escapeHtml(heading)} · ${values.length}</h3>
      ${values.length > 0 ? values.map(player => `<div class="detail-person"><strong>${escapeHtml(player.name)}</strong><span>${escapeHtml(player.slot ?? "Roster")}</span></div>`).join("") : `<p class="muted-copy">${escapeHtml(empty)}</p>`}</section>`;
    detailRoot.innerHTML = detailModal(
      `${dayNames[day]} ${formatTime(minute)}${resolution === 60 ? `–${formatTime(minute + 60)}` : `–${formatTime(minute + 30)}`}`,
      `<div class="time-detail-columns">
        ${group("Available", available, "No rostered players are available for this whole block.")}
        ${group("Unavailable", unavailable, "No submitted players are unavailable for this block.")}
        ${group("Missing", missingPlayers, "Everyone has submitted availability.")}
      </div>`,
    );
    document.body.classList.add("modal-open");
    bindClose();
  };

  const removePlayerAvailability = async (player: TeamPlayer): Promise<void> => {
    try {
      setStatus(`Removing ${player.name}'s availability…`);
      await api("/api/activity/availability/team/player", {
        method: "DELETE",
        headers: {"content-type": "application/json"},
        body: JSON.stringify({
          week_start: weekStart,
          sprocket_player_id: player.sprocketPlayerId,
        }),
      });
      closeDetail();
      await load();
      setStatus(`Removed ${player.name}'s availability for ${formatWeek(weekStart)}.`, "success");
    } catch (error) {
      setStatus(error instanceof Error ? error.message : String(error), "error");
    }
  };

  const openRemovePlayerAvailability = (player: TeamPlayer): void => {
    detailRoot.innerHTML = detailModal(
      "Remove availability",
      `<p class="muted-copy">Remove all saved availability for <strong>${escapeHtml(player.name)}</strong> for <strong>${escapeHtml(formatWeek(weekStart))}</strong>? This clears both player-submitted and Captain-entered availability for this week.</p>
       <div class="team-import-actions">
         <button id="team-remove-player-cancel" class="secondary-button" type="button">Cancel</button>
         <button id="team-remove-player-confirm" class="danger-button" type="button">Remove availability</button>
       </div>`,
    );
    document.body.classList.add("modal-open");
    bindClose();
    detailRoot.querySelector<HTMLButtonElement>("#team-remove-player-cancel")
      ?.addEventListener("click", closeDetail);
    detailRoot.querySelector<HTMLButtonElement>("#team-remove-player-confirm")
      ?.addEventListener("click", () => void removePlayerAvailability(player));
  };

  const openPlayerDetail = (player: TeamPlayer): void => {
    const days = dayNames.map((day, index) => `
      <div class="player-day-row"><strong>${day}</strong><span>${escapeHtml(player.submitted ? compressRanges(player, index) : "No submission")}</span></div>`).join("");
    const status = !player.submitted
      ? (player.linked ? "Missing submission" : "Missing submission · Discord unlinked")
      : player.submissionSource === "staff"
        ? `Captain+ entry ${formatTimestamp(player.updatedAt)}${player.linked ? "" : " · Discord unlinked"}`
        : `Player submission ${formatTimestamp(player.updatedAt)}`;
    const eligibility = player.eligibleForWeek === null ? "Lock status pending" : (player.eligibleForWeek ? "Eligible" : "Ineligible") + (player.eligibilityLockPhase === "locked" ? " — Locked" : " this week");
    const remove = data?.can_manage_availability && player.submitted
      ? `<div class="player-detail-actions"><button id="team-remove-player-availability" class="danger-button" type="button">Remove availability</button></div>`
      : "";
    detailRoot.innerHTML = detailModal(
      player.name,
      `<div class="player-detail-meta">
        <span>${escapeHtml(player.division ?? "No division")}</span><span>${escapeHtml(player.slot ?? "No slot")}</span><span>${escapeHtml(status)}</span><span>${escapeHtml(eligibility)}</span>
      </div><div class="player-week-detail">${days}</div>${remove}`,
    );
    document.body.classList.add("modal-open");
    bindClose();
    detailRoot.querySelector<HTMLButtonElement>("#team-remove-player-availability")
      ?.addEventListener("click", () => openRemovePlayerAvailability(player));
  };

  const openAvailabilityImport = (): void => {
    detailRoot.innerHTML = detailModal(
      "Add player availability",
      `<p class="muted-copy">Paste or type player blocks in Eastern Time. Put a player name on its own line, then use entries such as <strong>Thu 5-9</strong>, <strong>Friday open</strong>, <strong>Sat/Sun 9-12</strong>, or <strong>Wed-Sat 1-12</strong>. <strong>Open means 5 PM-12 AM.</strong> Ambiguous lines will be rejected instead of guessed.</p>
       <textarea id="team-import-text" class="manual-copy-textarea" placeholder="Vogil&#10;Thu 5-9&#10;Friday open&#10;Sat/Sun open&#10;&#10;Micro&#10;Thu 9-12&#10;Friday free"></textarea>
       <div class="team-import-actions">
         <button id="team-import-preview-button" class="secondary-button" type="button">Preview</button>
         <button id="team-import-save-button" class="primary-button" type="button" disabled>Save parsed availability</button>
       </div>
       <div id="team-import-preview" class="team-import-preview"></div>`,
    );
    document.body.classList.add("modal-open");
    bindClose();

    const textarea = detailRoot.querySelector<HTMLTextAreaElement>("#team-import-text");
    const previewButton = detailRoot.querySelector<HTMLButtonElement>("#team-import-preview-button");
    const saveButton = detailRoot.querySelector<HTMLButtonElement>("#team-import-save-button");
    const preview = detailRoot.querySelector<HTMLElement>("#team-import-preview");
    if (!textarea || !previewButton || !saveButton || !preview) return;

    let lastPreview: AvailabilityImportResponse | null = null;

    const renderPreview = (result: AvailabilityImportResponse): void => {
      const errors = result.errors.length > 0
        ? `<div class="notice-card"><strong>Needs correction</strong><ul>${result.errors.map(value => `<li>${escapeHtml(value)}</li>`).join("")}</ul></div>`
        : "";
      const entries = result.entries.map(entry => {
        const days = dayNames.map((day, index) => {
          const value = compressSlotRanges(entry.slots, index);
          return value === "Unavailable" ? "" : `<div class="player-day-row"><strong>${day}</strong><span>${escapeHtml(value)}</span></div>`;
        }).join("");
        return `<div class="usage-detail-player"><div class="usage-detail-player-heading"><strong>${escapeHtml(entry.name)}</strong><span>${entry.slots.length} half-hour blocks</span></div><div class="player-week-detail">${days}</div></div>`;
      }).join("");
      preview.innerHTML = `${errors}${entries || '<p class="muted-copy">No player availability parsed yet.</p>'}`;
      saveButton.disabled = result.errors.length > 0 || result.entries.length === 0;
    };

    const requestImport = async (commit: boolean): Promise<AvailabilityImportResponse> => api<AvailabilityImportResponse>(
      "/api/activity/availability/team/import",
      {
        method: "POST",
        headers: {"content-type": "application/json"},
        body: JSON.stringify({
          week_start: weekStart,
          text: textarea.value,
          commit,
        }),
      },
    );

    textarea.addEventListener("input", () => {
      lastPreview = null;
      saveButton.disabled = true;
      preview.innerHTML = "";
    });

    previewButton.addEventListener("click", () => {
      void (async () => {
        try {
          setStatus("Parsing player availability…");
          lastPreview = await requestImport(false);
          renderPreview(lastPreview);
          setStatus(lastPreview.errors.length === 0 ? "Availability preview is ready." : "Review the lines Hagrid could not parse.", lastPreview.errors.length === 0 ? "success" : "error");
        } catch (error) {
          setStatus(error instanceof Error ? error.message : String(error), "error");
        }
      })();
    });

    saveButton.addEventListener("click", () => {
      void (async () => {
        if (!lastPreview || lastPreview.errors.length > 0) return;
        try {
          setStatus("Saving captain-entered availability…");
          const saved = await requestImport(true);
          if (!saved.committed) throw new Error("Hagrid did not commit the availability import.");
          closeDetail();
          await load();
          setStatus(`Saved availability for ${saved.entries.length} player${saved.entries.length === 1 ? "" : "s"}.`, "success");
        } catch (error) {
          setStatus(error instanceof Error ? error.message : String(error), "error");
        }
      })();
    });
  };

  const legacyCopy = (text: string): boolean => {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.left = "-9999px";
    textarea.style.top = "0";
    textarea.style.width = "1px";
    textarea.style.height = "1px";
    document.body.appendChild(textarea);
    textarea.focus({preventScroll: true});
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    let copied = false;
    try {
      copied = document.execCommand("copy");
    } catch {
      copied = false;
    }
    textarea.remove();
    return copied;
  };

  const showManualCopy = (text: string): void => {
    detailRoot.innerHTML = detailModal(
      "Copy availability",
      `<p class="muted-copy">Automatic clipboard access is blocked by this mobile view. Long-press the text below and copy it manually.</p>
       <textarea id="manual-availability-copy" class="manual-copy-textarea" readonly>${escapeHtml(text)}</textarea>`,
    );
    document.body.classList.add("modal-open");
    bindClose();
    const textarea = detailRoot.querySelector<HTMLTextAreaElement>("#manual-availability-copy");
    textarea?.focus({preventScroll: true});
    textarea?.select();
  };

  const copyAvailability = async (
    threshold: 2 | 3,
    mode: "times" | "players",
  ): Promise<void> => {
    if (!data || !data.can_copy_overlaps) return;
    if (selectedDivision === "all") {
      setStatus("Select FL, AL, CL, or ML before copying availability.", "error");
      return;
    }

    const copyPlayers = excludeIneligibleFromCopy
      ? data.players.filter(player => player.eligibleForWeek)
      : data.players;

    const copied = mode === "times"
      ? availabilityTimesCopyText(
        copyPlayers,
        selectedDivision,
        threshold,
        data.window.start_minute,
        data.window.end_minute,
        resolution,
      )
      : availabilityCopyText(
        copyPlayers,
        selectedDivision,
        threshold,
        data.window.start_minute,
        data.window.end_minute,
        resolution,
      );

    if (copied.lines.length === 0) {
      setStatus(
        `No ${resolution === 60 ? "hourly" : "30-minute"} times have ${threshold}+ available ${excludeIneligibleFromCopy ? "eligible " : ""}players.`,
        "normal",
      );
      return;
    }

    const text = copied.text;
    const successMessage = mode === "times"
      ? `Copied ${copied.lines.length} summarized availability range${copied.lines.length === 1 ? "" : "s"} with ${threshold}+ players.`
      : `Copied ${copied.lines.length} qualifying time block${copied.lines.length === 1 ? "" : "s"} with player names.`;

    // Mobile Discord/WebViews often expose navigator.clipboard but reject writes.
    // Try the synchronous selection copy first while the button tap is still active.
    if (legacyCopy(text)) {
      setStatus(successMessage, "success");
      return;
    }

    try {
      if (!navigator.clipboard?.writeText) throw new Error("Clipboard API unavailable.");
      await navigator.clipboard.writeText(text);
      setStatus(successMessage, "success");
    } catch {
      showManualCopy(text);
      setStatus("Automatic clipboard access is blocked here; the copy text is open for manual copying.", "error");
    }
  };

  const render = (): void => {
    if (!data) return;
    label.textContent = formatWeek(data.week_start);
    syncDivisionButtons();
    copyControls.hidden = !data.can_copy_overlaps;
    importButton.hidden = !data.can_manage_availability;
    copyControls.querySelectorAll<HTMLButtonElement>("button").forEach(button => {
      button.disabled = selectedDivision === "all";
      button.title = selectedDivision === "all" ? "Select a division before copying." : "";
    });

    const submitted = data.players.filter(player => player.submitted).length;
    const linked = data.players.filter(player => player.linked).length;
    const rosterLabel = selectedDivision === "all" ? "Roster" : `${selectedDivision} Roster`;
    summary.innerHTML = `
      <div><span>${rosterLabel}</span><strong>${data.players.length}</strong></div>
      <div><span>Submitted</span><strong>${submitted}</strong></div>
      <div><span>Missing</span><strong>${data.missing.length}</strong></div>
      <div><span>Discord Linked</span><strong>${linked}/${data.players.length}</strong></div>`;

    if (data.missing.length === 0) {
      missing.innerHTML = `<div><div class="eyebrow">Missing submissions</div><strong>Everyone is in.</strong></div>`;
    } else {
      missing.innerHTML = `<div><div class="eyebrow">Missing submissions · ${data.missing.length}</div><div class="missing-list">
        ${data.missing.map(player => `<button class="missing-chip" data-player-id="${escapeHtml(player.sprocketPlayerId)}">${escapeHtml(player.name)}${player.linked ? "" : " · unlinked"}</button>`).join("")}
      </div></div>`;
      missing.querySelectorAll<HTMLButtonElement>(".missing-chip").forEach(button => {
        const player = data?.players.find(value => value.sprocketPlayerId === button.dataset.playerId);
        if (player) button.addEventListener("click", () => openPlayerDetail(player));
      });
    }

    const parts: string[] = ["<div class=\"grid-corner\">Time</div>"];
    for (const day of dayNames) parts.push(`<div class="day-heading">${day}</div>`);
    for (let minute = data.window.start_minute; minute < data.window.end_minute; minute += resolution) {
      parts.push(`<div class="time-heading">${formatTime(minute)}</div>`);
      for (let day = 0; day < 7; day += 1) {
        let available = 0;
        let preferred = 0;
        for (const player of data.players) {
          const state = playerAvailableForDisplay(player, day, minute, resolution);
          if (state.available) available += 1;
          if (state.preferred) preferred += 1;
        }
        const rosterCount = data.players.length;
        const ratio = rosterCount > 0 ? available / rosterCount : 0;
        const title = `${dayNames[day]} ${formatTime(minute)}: ${available}/${rosterCount} available${preferred > 0 ? `, ${preferred} preferred` : ""}`;
        parts.push(`<button class="team-heat-cell ${available === 0 ? "is-empty" : ""}" data-day="${day}" data-minute="${minute}" style="--availability-ratio:${ratio.toFixed(3)}" title="${escapeHtml(title)}">
          <strong>${available === 0 ? "" : available}</strong>${preferred > 0 ? `<small>★ ${preferred}</small>` : ""}
        </button>`);
      }
    }
    grid.innerHTML = parts.join("");
    grid.querySelectorAll<HTMLButtonElement>(".team-heat-cell").forEach(cell => {
      cell.addEventListener("click", () => openTimeDetail(Number(cell.dataset.day), Number(cell.dataset.minute)));
    });

    roster.innerHTML = data.players.length === 0
      ? `<div class="table-empty"><strong>No competitive roster entries matched this division.</strong></div>`
      : `<div class="prospect-meta"><span>Roster submissions</span><span>${submitted}/${data.players.length} submitted</span></div>
        <div class="prospect-table-scroll team-roster-scroll"><table class="prospect-table team-roster-table"><thead><tr><th>Player</th><th>Division</th><th>Slot</th><th>Status</th><th>Updated</th></tr></thead><tbody>
        ${data.players.map(player => `<tr class="prospect-row team-player-row" tabindex="0" data-player-id="${escapeHtml(player.sprocketPlayerId)}">
          <td class="prospect-name"><strong>${escapeHtml(player.name)}</strong><small>${player.eligibleForWeek === null ? "Lock status pending" : (player.eligibleForWeek ? "Eligible" : "Ineligible") + (player.eligibilityLockPhase === "locked" ? " — Locked" : "")}</small></td><td>${escapeHtml(player.division ?? "—")}</td><td>${escapeHtml(player.slot ?? "—")}</td>
          <td>${player.submitted
            ? player.submissionSource === "staff"
              ? '<span class="status-pill status-fa">Captain entry</span>'
              : '<span class="status-pill status-fa">Submitted</span>'
            : !player.linked
              ? '<span class="status-pill status-pend">Missing · unlinked</span>'
              : '<span class="status-pill status-pend">Missing</span>'}</td>
          <td>${escapeHtml(formatTimestamp(player.updatedAt))}</td></tr>`).join("")}
        </tbody></table></div>`;
    roster.querySelectorAll<HTMLTableRowElement>(".team-player-row").forEach(row => {
      const player = data?.players.find(value => value.sprocketPlayerId === row.dataset.playerId);
      if (!player) return;
      const open = (): void => openPlayerDetail(player);
      row.addEventListener("click", open);
      row.addEventListener("keydown", event => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          open();
        }
      });
    });
  };

  const load = async (): Promise<void> => {
    const version = ++loadVersion;
    try {
      setStatus("Loading team availability…");
      const params = new URLSearchParams({division: selectedDivision});
      if (!followsCurrentWeek) params.set("week", weekStart);
      const next = await api<TeamAvailabilityResponse>(
        `/api/activity/availability/team?${params.toString()}`,
      );
      if (version !== loadVersion) return;
      data = next;
      weekStart = next.week_start;
      if (next.visible_divisions.length === 1 && selectedDivision === "all") {
        selectedDivision = next.visible_divisions[0];
      }
      render();
      setStatus(`Loaded ${next.players.length} rostered player${next.players.length === 1 ? "" : "s"}.`, "success");
    } catch (error) {
      if (version !== loadVersion) return;
      setStatus(error instanceof Error ? error.message : String(error), "error");
    }
  };

  panel.querySelector("#team-previous-week")?.addEventListener("click", () => {
    followsCurrentWeek = false;
    weekStart = shiftWeek(weekStart, -1);
    void load();
  });
  panel.querySelector("#team-next-week")?.addEventListener("click", () => {
    followsCurrentWeek = false;
    weekStart = shiftWeek(weekStart, 1);
    void load();
  });
  panel.querySelector("#team-refresh")?.addEventListener("click", () => void load());
  importButton.addEventListener("click", openAvailabilityImport);
  panel.querySelector("#copy-2-plus-times")?.addEventListener("click", () => void copyAvailability(2, "times"));
  panel.querySelector("#copy-3-plus-times")?.addEventListener("click", () => void copyAvailability(3, "times"));
  panel.querySelector("#copy-2-plus-players")?.addEventListener("click", () => void copyAvailability(2, "players"));
  panel.querySelector("#copy-3-plus-players")?.addEventListener("click", () => void copyAvailability(3, "players"));
  excludeIneligibleCheckbox.addEventListener("change", () => {
    excludeIneligibleFromCopy = excludeIneligibleCheckbox.checked;
    setStatus(
      excludeIneligibleFromCopy
        ? "Copy output will exclude players who are ineligible for the selected week."
        : "Copy output will include all submitted roster players.",
      "normal",
    );
  });
  for (const button of divisionButtons) {
    button.addEventListener("click", () => {
      const value = button.dataset.teamDivision;
      if (value !== "all" && value !== "FL" && value !== "AL" && value !== "CL" && value !== "ML") return;
      if (value === selectedDivision) return;
      selectedDivision = value;
      syncDivisionButtons();
      void load();
    });
  }
  resolutionSelect.addEventListener("change", () => {
    resolution = Number(resolutionSelect.value) as Resolution;
    render();
  });
  window.addEventListener("keydown", event => {
    if (event.key === "Escape" && detailRoot.childElementCount > 0) closeDetail();
  });
  window.addEventListener("focus", () => {
    if (!followsCurrentWeek) return;
    const currentWeek = currentEasternWeekStart();
    if (currentWeek !== weekStart) {
      weekStart = currentWeek;
      void load();
    }
  });

  syncDivisionButtons();
  void load();
}