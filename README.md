# Hagrid

Hagrid is a Discord-first operations and analytics app for a single Major League Esports (MLE) Rocket League franchise.

It combines normal Discord slash commands with a Discord Activity for workflows that need more UI than chat components can reasonably provide. Hagrid consumes selected public Sprocket/MLE datasets, tracks franchise-specific operational data, and exposes broader league context only where a feature needs it.

Hagrid is public so other franchises can adapt it. The target franchise is configured per Discord server rather than hard-coded to the Wizards.

## V1 scope

Hagrid V1 is intentionally limited to the data and workflows that can be built against the currently published Rocket League datasets:

- per-server franchise configuration
- weekly franchise roster / salary / eligibility / usage sync
- current standings lookup
- Rocket League replay analysis with MVPR / OPI / DPI / GPI
- player availability entry through the Hagrid Activity
- staff/team availability overview
- Scouting calculations and filtered Activity UI
- hourly Scouting refresh with source-change detection
- division-scoped FA/PEND pool lookup
- automatic new-member Discord access-role assignment
- roster-driven Discord division/Captain role reconciliation

Season 20 official player match stats and schedule match metadata are now published and consumed directly. Hagrid also tracks processed NCP rounds by the same Sprocket `match_id + round_id` identities so those rounds can be excluded from player playoff-game counts without changing official slot usage.

## Discord commands

### Franchise configuration

```text
/franchise set name:Wizards
/franchise show
```

`/franchise set` requires **Manage Server**. The requested name/code is validated against Sprocket before Hagrid stores the canonical franchise configuration for that Discord server.

### Franchise data sync

```text
/sync run
/sync status
```

`/sync run` requires **Manage Server** and provides the manual rerun path for the same franchise pipeline used by the Monday scheduled refresh.

The franchise sync imports the configured franchise's Rocket League roster, slots, salaries, current scrim-point/eligibility fields, and current 2v2/3v3/total role usage. Roster movement is treated as normal effective-dated data rather than an integrity error.

### Player reminders

```text
/remind
/reminders list
/reminders cancel id:12
```

`/remind` is a guided Discord flow for the configured franchise. The Captain, AGM, GM, or FM first chooses **Player**, **Division**, **Team**, **Usage Division**, or **Usage Team**. Player reminders then select a division, player, target date, and cadence. Division reminders select a division and target date, then post the players who still need scrims for that date. Team reminders do the same eligibility calculation across all four divisions. Usage Division posts low-usage warnings for one division and pings that division's linked captain; Usage Team posts the same summary for every division. Usage warnings trigger below 3 remaining 2s uses, below 3 remaining 3s uses, or below 4 remaining uses overall, with combined exhaustion checked first so unusable mode leftovers are omitted. Normal is described in the picker as **every 2 days at 1:30 PM Eastern, plus the target date**. Daily sends at **1:30 PM Eastern** each day through the target date, and Once sends at **1:30 PM Eastern** on the target date only. The 30-minute delay leaves room for the 1:00 PM eligibility/roster pull to finish before reminders are evaluated. Players can use `/reminders list` to see reminders assigned to them, while creators can also cancel their own active reminders.

### NCP preview and dump tests

```text
/ncp
/test dump
```

`/ncp` is available to current franchise Captain+ staff. Captains are limited to their Discord-linked division; AGM/GM/FM staff can manage all configured-franchise divisions. Because Sprocket's public datasets do not currently expose the MLEDB replay-level `ncp` flag, Hagrid's fallback flow mirrors the backend identity exactly: staff choose the published S20 match and the exact published round(s) that League Ops processed as NCP, then AGM+ approves the record. Hagrid derives the affected players from `player_stats_s20` using `match_id + round_id`; staff do not manually choose the players. Approved NCP rounds are **excluded** from the 15-game playoff participation count. They still count toward normal slot usage because processed NCPs are already included in Sprocket's official `role_usages`; Hagrid does not add a second local usage adjustment. `/ncpremove` voids a mistaken local round exclusion while retaining audit history, and `/ncpdummy` previews the flow without saving anything. If Sprocket later exposes the replay-level NCP flag publicly, the local source can be replaced without changing the downstream player join.

`/test dump` safely simulates **Eligibility**, **Salary**, **Usage**, or **Playoff Usage** (or all four) in the configured Season 20 threads. Production reports can also be posted on demand with `/report eligibility`, `/report salary`, `/report usage`, and `/report playoff-usage`. Manual reports always use the **current Season 20 Match Week** based on the Eastern New Week Monday; no manual Match Week selector is exposed. Every report keeps the optional FL/AL/CL/ML division filter. Report access is granted to AGM/GM/FM plus members holding Discord role `1269295691990044745`; that role grants report access only and does not grant AGM+ privileges elsewhere in Hagrid. When no division is selected, the full franchise report posts to its configured report thread: Usage and Playoff Usage to `1555478962187018271`, Salary to `1555478919811964928`, and Eligibility to `1555478866716262420`. During a scheduled bye week, reports return that there is no active Match Week rather than borrowing the previous or next Match Week label. When a division is selected, only that division is generated and the public report is posted in the channel where the command was run. Production Monday reports run at **1:30 PM Eastern**, skip bye weeks, and are idempotent. The Monday Usage run posts the normal Usage report followed by a separate Playoff Usage report. Eligibility reports use the current Match Week and count a player eligible if they reached the requirement at any point from that Match Week's Monday through Sunday (or through today if the week is still in progress).

**Season 20 eligibility lock.** `/report eligibility-lock` is available before the Jan 4, 2027 noon Eastern deadline (including bye weeks); it projects points and status as of the deadline assuming no additional scrims. The optional FL/AL/CL/ML division option uses the same report permissions and channel routing as other reports. At noon Eastern, ordinary weekly eligibility calculations and eligibility reminders stop. The app shows a pending lock status while delayed data is settling. Hagrid attempts a one-time immutable D1 snapshot starting Jan 5 at noon Eastern, hourly until Jan 11 Eastern; it requires a fresh successful ledger, complete tracked-division requirements, exact lock-day event timestamps, coverage of the first active-window date, and evidence the ledger has advanced past the deadline. It counts only events through Jan 4 noon ET in the existing inclusive 30-calendar-day window. The publication guard is not an official completeness guarantee; compare with League Ops if the sources disagree. If the ledger cannot be captured while its rolling window still covers Jan 4, leave the result pending instead of silently freezing incomplete data. The first successful final eligibility report posts in the eligibility thread at 1:30 PM ET once the snapshot is ready. Both eligibility report commands and the app then use the frozen points and thresholds, joined by player ID to the current roster/division (so transactions still appear). Usage, playoff participation, roster and scrim-stat refreshes remain live. Deploy with D1 migrations and re-register slash commands.

The regular `/remind` command keeps its zero-option guided entry point. Reminder demos use the separate `/reminddummy` command, which opens the list of Player, Division, Team, Usage Division, and Usage Team previews. Each demo shows the example Discord output we expect from that reminder type without saving or pinging anyone.


### Season 20 roster, salary, and usage policy

Hagrid centralizes the current Season 20 rules instead of duplicating limits in commands and reports:

- **FL:** up to **5 active slots** under the Season 20 scheduling exception. Team Salary uses the top 4 salaries; four-player FL uses **6 Doubles / 9 Standard / 15 combined**, while five-player FL uses **6 / 8 / 12**.
- **AL:** 8 active slots, Team Salary uses the top 5 salaries, cap **62.5**, usage **6 / 8 / 12**
- **CL:** 8 active slots, Team Salary uses the top 5 salaries, cap **74.5**, usage **6 / 8 / 12**
- **ML:** 8 active slots, Team Salary uses the top 5 salaries, cap **86.5**, usage **6 / 8 / 12**
- **PL:** 4 active slots, Team Salary uses the top 4 salaries, cap **79.0**, usage **6 / 9 / 15**

Negative cap space is a normal numeric result and is displayed as a negative value rather than treated as an automatic roster violation. Salary-cap restrictions apply when active-roster transactions are made.

Season 20 operational cutoffs are also centralized: Eligibility/Salaries lock Jan. 4, 2027; Roster Lock is Jan. 11; proactive Usage checks continue through the Match Week 10 Monday on Jan. 18.

### Season 20 schedule and match-data dependencies

The official Season 20 schedule supplied to Hagrid is stored directly in the repo and drives the Activity **Schedule** tab. It contains all 10 Match Weeks, date windows, Division/Conference labels, home/away assignments, holiday bye periods, and the "Home Team Chooses Map" rule. Because this schedule is now a maintained local source, Hagrid does **not** need a live fixtures pull just to render the Schedule tab or resolve the basic Match Week calendar.

Sprocket's public schedule and Season 20 stat publications now provide the shared match layer Hagrid needs:

- **fixtures** are the franchise-vs-franchise pairings. Each row has a `fixture_id`, `match_group_id`, home franchise, and away franchise.
- **match_groups** are the week containers. They provide the group ID, start/end dates, the week title, and the parent season/group.
- **matches** are the league + game-mode series underneath a fixture. They carry `match_id`, fixture/group IDs, scheduling window, scheduled time, home/away, league, game mode, series wins, and winner.
- **s20/player_stats_s20** provides one row per player per official game/round with the Sprocket member ID, team, league, mode, match/round IDs, win context, GPI/OPI/DPI, score, goals, assists, saves, shots, and demos.

Hagrid's **Stats** tab now opens on official Season 20 Match Stats. It aggregates the per-game rows by player and mode while preserving participation rather than assuming a player appeared in every game of a series. Clicking a player opens their individual 2s/3s series history with opponent, result, games actually played, GPI/OPI/DPI, score, and box-score totals. The Scrims toggle remains available for current scrim performance. The Discord `/player stats:Game` path uses the same official S20 source.

The official `role_usages` publication remains the sole source of truth for slot usage and already includes processed NCP usage. Hagrid does not add local NCP usage on top of it. Team Overview keeps the main card focused on roster health; detailed 2s/3s/combined usage is tucked into the **Usage** drill-down, where high-usage players are surfaced first.

Remaining shared match-data work:
- **Public NCP source:** Sprocket internally stores replay-level NCP state in MLEDB, but the current public datasets do not expose that flag. Hagrid therefore stores approved exact round IDs as a temporary source of processed-NCP exclusions.
- **Standings validation/result context:** published `matches` can be used to cross-check standings and add result drill-down where useful.
- **Usage reconciliation:** official per-game participation can be compared against published slot usage as a consistency check.

The Activity tab order is **Team Overview → Standings → Schedule → Stats → Scouting → League Rulebook → Broadcast Rulebook**, with an additional **Admin** tab for GM/FM users. Team Overview contains its own **Overview / Eligibility / Availability** navigation. Each Overview card shows a compact player roster snapshot with regular eligibility and salary; detailed slot usage is available from the **Usage** drill-down.

### Standings

```text
/standings
/standings mode:Doubles
/standings league:Champion League (CL)
/standings league:Champion League (CL) mode:Standard
```

Standings are fetched on demand. Without a league option Hagrid shows the configured franchise's current positions; choosing a league returns the relevant table and highlights the configured franchise.

### Replay analysis

```text
/replay analyze file:<match.replay>
```

Hagrid parses Rocket League replay-header `PlayerStats` and calculates goals, assists, saves, shots, MVPR, OPI, DPI, and GPI. Runtime parsing is dependency-free and does not require Ballchasing or BakkesMod.

The parser currently uses replay-header data rather than full network-frame decoding, so it warns when declared team size and header participant counts disagree.

### FA/PEND pool

```text
/pool division:CL
/pool division:CL status:FA
/pool division:CL status:PEND
```

`division` is deliberately required. Hagrid will not dump every division's player pool into one Discord response. Supported divisions are FL, AL, CL, ML, and PL.

When `status` is omitted the command includes both FA and PEND players, grouped by status. The pool snapshot is stored separately from HCPB stat rows so a player remains visible even when they do not yet have a usable scouting sample.

## Automatic new-member access role

Hagrid can provide the server's baseline access role(s) to newly joined human members. The default production role is `490569480473149453`; `DISCORD_AUTO_ROLE_ID` remains an optional deployment default until GM/FM save an Activity configuration. The Activity **Admin → Role Automation** panel becomes authoritative after it is saved.

Because Hagrid runs as a Cloudflare Worker rather than a continuously connected Gateway process, it reconciles new joins on the existing **ten-minute master clock**. It records the last successful scan in D1 and only considers members who joined after that cutoff. This means:

- new human members receive the access role within roughly ten minutes,
- bots are ignored,
- existing members who intentionally had the role removed do not get it silently restored,
- members still completing Discord Membership Screening are held for a later pass,
- failed role assignments keep the old cutoff so Hagrid retries instead of losing the join.

The first production run establishes a baseline one ten-minute scheduler interval in the past. That catches anyone who joins between deployment and Hagrid's first scan without retroactively assigning the role across the existing server population. If Discord permissions or intents are not ready yet, Hagrid keeps that original cutoff and retries rather than losing those joins.

Discord requirements:
- enable the Hagrid application's **Server Members Intent**,
- give Hagrid **Manage Roles** in the server,
- place Hagrid's bot role above the access role in the Discord role hierarchy.

## Roster-driven Discord roles

Hagrid also reconciles selected **team-centric** Discord roles from the current Sprocket roster snapshot. This is intentionally narrower than Discord administration.

Managed circumstances:
- New Member,
- FL Player,
- AL Player,
- CL Player,
- ML Player,
- Rocket League Captain,
- Former Player,
- Former Franchise Staff.

Each circumstance can map to **one or several Discord role IDs**. GM/FM configure them in the Activity Admin panel using comma-separated IDs, for example `123456789012345678, 987654321098765432`. Hagrid normalizes whitespace and duplicate IDs. AGM/GM/FM role IDs are rejected from automation even if entered manually.

Protected/manual roles:
- AGM,
- GM,
- FM,
- every unrelated Discord role.

The hourly league snapshot refresh runs at **:20**. Roster-role reconciliation runs at **:30**, giving the source refresh time to finish before Discord roles are changed. League refreshes are delta-written to D1: unchanged team, player, usage, and scrim-stat rows are left untouched, while the full current snapshot remains cached for reads. This avoids full-table delete/reinsert churn when only a subset of players scrim between hourly checks.

Examples:
- a newly signed player joins Discord, receives the baseline server-access role, then receives the correct division role once the player appears in the current roster snapshot,
- an ML → CL promotion removes ML and adds CL,
- a CL → AL demotion removes CL and adds AL,
- a release or transfer removes only the division/Captain roles Hagrid previously managed; the baseline server-access role remains,
- a playing Captain receives the RL Captain role when the roster source explicitly identifies them as Captain,
- a Captain demotion removes that role after Hagrid has previously observed/managed the Captain state,
- a playing AGM/GM/FM can still receive the correct player division role, but Hagrid never assigns or removes the AGM/GM/FM Discord role itself,
- non-playing staff do not gain a player division role merely because their record contains a skill-group value.

Hagrid persists both the GM/FM role mappings and the exact roster-role assignments it manages in D1. It also uses effective-dated league-player history to distinguish Former Player from Former Franchise Staff. That state lets mapping changes, promotions/demotions, releases/transfers, staff changes, returns, and Discord-account relinks clean up stale automated roles before applying the new set. New Member mappings apply to future joins; active/former roster mappings reconcile hourly.

## Hagrid Activity

The Activity is the richer UI layer for features that do not fit cleanly into Discord messages, modals, buttons, or select menus. It is built with TypeScript, Vite, and Discord's Embedded App SDK and is served as static assets by the same Cloudflare Worker deployment.

### Activity access

The Activity verifies the Discord user and server, then links that Discord ID to the current franchise roster imported by Hagrid. Discord roles remain authoritative for staff permissions.

- **Players** can open Team Overview for their own divisional team, see teammates' eligibility and submitted availability, inspect an individual teammate's eligibility tracker, and edit only their own availability.
- **Captains** receive the same Team Overview and detailed Eligibility/Availability pages scoped to the division role they captain.
- **AGM/GM/FM staff** can view all FL/AL/CL/ML divisional teams in Team Overview and switch between them in the detailed pages.
- A user can never edit another player's availability; team visibility is read-only while the personal availability endpoint remains identity-bound.
- Non-playing staff can use team views without occupying a competitive roster slot. Personal availability editing is only shown when that Discord account has a linked roster identity.
- Users who are neither linked to the franchise nor authorized franchise staff receive a clear access error.

Staff-only/high-volume panels remain lazy-loaded so opening Hagrid does not trigger every backend request at startup.

### Admin

The **Admin** tab is visible only to GM/FM Discord roles. Its Role Automation panel controls the role IDs Hagrid assigns for **New Member, FL, AL, CL, ML, RL Captain, Former Player, and Former Franchise Staff** circumstances.

A field may contain one role ID or multiple comma-separated role IDs. For example, an FL field containing two IDs causes an FL player to receive both roles. Saving validates numeric Discord snowflakes, removes duplicates, rejects AGM/GM/FM roles, and stores the normalized mapping in D1.

The existing MLE division/Captain IDs are prefilled as defaults. Former Player and Former Franchise Staff start blank until GM/FM configure them. These are independent states: a playing AGM who later leaves can qualify for both, while a player who stops being staff but remains rostered can qualify only as Former Franchise Staff. Captain history alone does not count as franchise staff. Because non-playing franchise staff may be absent from the player feed, Hagrid requires positive current data before assigning Former Franchise Staff rather than treating disappearance alone as proof that staff status ended. The canonical division/Captain roles are also used by Hagrid's current Discord command authorization, so they should normally remain in their corresponding mappings when adding supplemental roles.

### Team Overview

**Team Overview** is the Activity landing page for roster operations. The same UI adapts to the viewer's permissions instead of maintaining separate player, captain, and manager dashboards.

Each visible divisional card summarizes:

- current-week eligibility and how many players need attention,
- role usage once Season 20 usage reporting begins,
- Team Salary, salary cap, and plain numeric cap space (including negative values); selecting Team Salary shows each roster player's salary and which salaries count,
- **Playoff Games** progress tracked separately for 2s and 3s, with a 15 counted-game target in each mode and exact processed-NCP rounds excluded from the mode they belong to,
- **Usage** status showing whether remaining slot usage (including processed NCP usage from Sprocket) can still field valid 2s/3s lineups through Match Week 10; opening it also shows each player's actual 2s/3s/combined usage,
- current-week availability submissions and missing players.

The Team Salary calculation uses the centralized Season 20 rules: top four salaries for FL/PL and top five for AL/CL/ML. Negative cap space is displayed as a normal negative number rather than as an automatic violation.

The Team Overview sub-navigation is **Overview / Eligibility / Availability**.

### Eligibility

Eligibility combines the former personal and Team Eligibility views.

- players can see eligibility for the competitive players in their own divisional team,
- captains are scoped to the division(s) attached to their Captain role,
- AGM/GM/FM staff can view all configured franchise divisions,
- selecting a player opens the existing detailed scrim-point decay tracker,
- the detailed tracker still shows requirement, active points, Eligible Through, source freshness, and the weekly eligibility latch.

The backend enforces the viewer's team scope; the frontend cannot widen access by changing a query parameter.

### Availability

Availability combines the personal editor and team heatmap on one page.

The personal editor still uses the When2Meet-style grid:

- Monday through Sunday,
- **12:00 PM through 12:00 AM Eastern Time**,
- 1-hour display blocks by default with optional 30-minute blocks,
- drag or checkbox editing,
- previous/next week navigation,
- **Copy Previous Week**,
- explicit **Save Availability**.

Selections are stored at 30-minute resolution. Saving an empty week is a valid submission meaning unavailable for the whole scheduling window.

The team view uses those same submissions as a read-only scheduling heatmap.

- players see their own divisional team,
- captains see the team(s) they captain,
- AGM/GM/FM staff can view every franchise division,
- click a time block for Available / Unavailable / Missing,
- click a player for that player's submitted weekly ranges,
- missing submissions and unlinked Discord identities remain distinct,
- only competitive roster slots participate in overlap counts.

Players may view teammates' intentionally submitted team availability and may only change their own submission. Captain+ staff can additionally paste/type roster availability in plain text (for example `Thu 5-9`, `Friday open`, or `Sat/Sun 9-12`). In this import flow, `open` means **5:00 PM-12:00 AM Eastern**; `free` and `available` continue to mean the full configured noon-midnight window. Hagrid previews the parsed player/day ranges before saving and refuses ambiguous lines instead of guessing. Captain-entered entries are stored separately by Sprocket player ID, so unlinked roster players can still be represented; the newest player or Captain+ entry is what Team Availability displays. Captain+ can remove a player's saved availability for the selected week from that player's detail view; removal clears both player-submitted and Captain-entered entries so an older source does not reappear. Copy controls also include an optional **Exclude ineligible players** filter based on the eligibility state for the week currently being viewed.

### Scouting

Hagrid ports the useful Scouting behavior into the backend and uses the Activity as the presentation layer. The HCPB Activity is staff/captain-only.

The main board is intentionally a first-glance performance/value table with these columns:

```text
Name | Status | Salary | Elig Pts | Games | Eff/Sal | Win% | Sprocket | OPI | DPI
```

Eligibility points are the player's current active scrim points against the live league requirement and are also shown in the player detail view.

Selecting a player opens the deeper detail view containing Temp, Bucket, Main Role, Alt Role, Score, Goals, Assists, Saves, Shots, SH%, Demos, sample flags, and role confidence.

The board can be filtered before results are returned by:

- player search
- FL / AL / CL / ML / PL
- 2v2 / 3v3 / combined mode
- Hot / Warm / Cold temperature bucket
- role
- minimum games
- salary min/max
- low-sample exclusion
- sort field
- 10 / 25 / 50 row limits

The UI never needs to render the entire prospect population at once.

#### HCPB calculations

The V1 calculation engine is based on the recovered S19 board behavior, but recovered formulas are treated as a starting point rather than something that must be preserved when a calculation is clearly misleading. Peer groups are league + mode and include current FA/PEND prospects with usable samples.

- **Eff/Sal:** builds an efficiency value from OPI/DPI (with the original fallbacks), divides by salary, then indexes the prospect against the peer group's mean so `50` represents peer-average value.
- **Temp:** compares the player's tracked per-game metrics with game-weighted peer averages using the original HCPB weights and caps.
- **Bucket:** Hot/Cold selections are limited to the top/bottom 15% of the peer group and must pass the original breadth checks; everyone else is Warm.
- **Roles:** Main/Alt role use the recovered 1st/2nd/3rd role formulas and confidence gap.
- **Flags:** a player is flagged for a low game sample below 9 games. The low-shot flag uses estimated **total shot opportunities**, not the per-game Shots value: fewer than 20 shots in 2s or fewer than 15 shots in 3s.

Regression tests use a known FL 2s HCPB sample and verify Eff/Sal, Temp, Bucket, Main/Alt Roles, sample flags, and shooting percentage, with dedicated boundary checks for 2s/3s shot-sample thresholds.

### Scouting refresh cadence

Sprocket's public dataset generation runs hourly. Hagrid schedules its scouting refresh for **`:20` past every hour** to leave time for the upstream build/CDN publication to finish.

Each refresh:

1. fetches the current FA/PEND identity/status source and current scouting stat source,
2. computes a stable source hash that also includes the HCPB algorithm version,
3. compares that hash with the current Workers KV snapshot,
4. skips D1 current-snapshot writes entirely when the effective source is unchanged,
5. recalculates and replaces the live KV pool + HCPB snapshot when it changes,
6. writes only the compact once-per-day HCPB history to D1.

The legacy D1 current scouting tables remain as a fallback/bootstrap path, but production reads prefer KV. This keeps the hourly `:20` refresh cadence without rewriting the full current scouting dataset in D1 every time Sprocket changes.

## Live League Rulebook

The official Season 20 Google Doc is Hagrid's live League Rulebook source. Hagrid retains the bundled repository copy as a fallback.

Once per hour, on the `:20` master-clock tick, the Worker:

1. fetches the public text export,
2. normalizes whitespace and equivalent numeric presentation such as `74.5` vs `74.50`,
3. compares it with the last accepted known-good version,
4. rejects suspicious snapshots that are empty, very small, or suddenly lose a large portion of the document,
5. when real content changed, posts **RULEBOOK CHANGE** with Before/After blocks in the configured Discord channel and pings the configured recipient,
6. updates the live KV copy and sync timestamp only after the notification succeeds.

The Activity shows **Last synced** and continues serving the last known-good copy if Google is unavailable or the watcher is paused.

GM/FM controls:

```text
/rulebookwatch status
/rulebookwatch pause
/rulebookwatch resume
```

Pausing freezes the current baseline: Hagrid does not accept source changes, update the Activity copy, archive a new version, or send change notifications. Resuming compares the current Google Doc against that frozen baseline on the next hourly rulebook check, so multiple edits while paused become one consolidated change notification sequence.

Accepted versions are archived by the scheduled GitHub workflow. It writes dated PDF/text files under `resources/`, updates the current fallback text and bundled rulebook data, and tracks accepted hashes so the same version is not archived twice. Multiple accepted revisions on the same date receive a numeric suffix.

Rulebook changes **never automatically rewrite operational league rules** such as salary caps, usage limits, eligibility requirements, or deadlines. Those remain explicit, tested Hagrid policy and must be reviewed separately.

## Data sources

Hagrid consumes selected public Sprocket datasets.

The working public CSV publication is currently:

```text
https://sprocket-public-datasets.nyc3.cdn.digitaloceanspaces.com/datasets
```

The Sprocket dataset repository also describes a namespaced `public/data` publication, but live validation on September 30, 2026 returned HTTP 403 for those CSV URLs while the root CSV publication succeeded. Hagrid therefore defaults to the working root publication and retains configurable primary/fallback base URLs.

Current adapters include:

- `teams` — franchise validation / canonical name and code
- `players` — configured-franchise roster, salary, slot, Discord identity, staff position, and eligibility-related fields
- `role_usages` — franchise role usage
- `standings` — on-demand standings
- `Avg_Scrim_Stats` — current HCPB scouting metrics

Live `Avg_Scrim_Stats` uses Sprocket mode codes `RL_DOUBLES` and `RL_STANDARD`; Hagrid normalizes those to 2s and 3s along with the human-readable aliases used by the older sheet tooling.

The bases can be overridden for development/testing:

```text
SPROCKET_DATASET_BASE_URL
SPROCKET_LEGACY_DATASET_BASE_URL
```

Trackmania datasets are intentionally out of scope. Hagrid is a Rocket League project.

## Scheduling

Hagrid uses a single Cloudflare cron trigger every **ten minutes** as its master clock. Individual scheduled jobs inspect the trigger timestamp and only run when their own cadence is due. This keeps Hagrid comfortably under Cloudflare's Free-plan cron-trigger limit while preserving all existing schedules.

The franchise sync targets **Monday at 1:00 PM America/New_York**. Weekly Match Week Eligibility/Salary/Usage posts and reminders run at **1:30 PM Eastern**; the local Season 20 schedule suppresses weekly dumps during bye weeks. Because Hagrid checks the actual Eastern clock internally, daylight-saving changes do not require separate UTC cron registrations.

The league and HCPB/pool snapshots still refresh at **:20 past every hour**. The ten-minute master clock naturally includes the :20 tick, so no separate hourly cron trigger is needed.

The live League Rulebook watcher runs once per hour on the **:20** master-clock tick. It checks the public Google Doc, ignores formatting-only equivalents, keeps a last-known-good snapshot in KV/D1, and notifies the configured Discord channel only when accepted rulebook content changes.

The new-member access-role reconciler runs on each ten-minute master-clock tick so newly joined members are not left outside the server's general-access channels for long. Roster-driven division/Captain reconciliation runs hourly at **:30**, after the **:20** league snapshot refresh.

## Architecture

Initial hosting target:

- **Cloudflare Workers** — Discord interactions, Activity API, dataset processing, replay analysis, scheduled tasks
- **Workers Static Assets** — built Activity frontend
- **Workers KV** — current derived scouting/pool snapshot and source hash used by the Activity and pool lookups
- **D1** — durable franchise state, history, configuration, availability, reminders, daily scouting history, and sync metadata
- **R2 (optional)** — source archives/replay retention if later needed
- **Cron Triggers** — one ten-minute master clock dispatching new-member access roles, hourly roster-role reconciliation, Monday sync, weekly dumps/reminders, hourly scouting/league refresh, and hourly rulebook checks

Hagrid does not mirror the entire MLE database.

## Activity authentication

The Activity uses Discord's authorization-code flow through the Embedded App SDK. The browser receives a short-lived authorization code and sends it to Hagrid's Worker for exchange. Authenticated Activity API requests verify the Discord user and the guild from which the Activity was opened.

Never expose the Discord client secret to the Vite client.

## Production deployment

Hagrid includes a manual GitHub Actions workflow at `.github/workflows/deploy.yml`. It validates the build and live Sprocket sources before touching production, creates or reuses the `hagrid` D1 database, applies all migrations, builds/deploys the Worker and Activity, installs the Discord client secret, registers commands to a test guild, resolves the workers.dev URL, and runs deployed health/readiness checks.

### GitHub repository settings

Configure these **Actions secrets**:

```text
CLOUDFLARE_API_TOKEN
CLOUDFLARE_ACCOUNT_ID
DISCORD_CLIENT_SECRET
DISCORD_BOT_TOKEN
```

Configure these **Actions variables**:

```text
DISCORD_APPLICATION_ID
DISCORD_PUBLIC_KEY
DISCORD_GUILD_ID
```

Optional variables:

```text
CLOUDFLARE_D1_DATABASE_ID   # workflow otherwise finds/creates a DB named hagrid
CLOUDFLARE_KV_NAMESPACE_ID   # workflow otherwise finds/creates a KV namespace named hagrid-cache
HAGRID_BASE_URL             # workflow otherwise derives hagrid.<account>.workers.dev
HAGRID_SMOKE_FRANCHISE      # defaults to Wizards
DISCORD_AUTO_ROLE_ID         # optional; defaults to 490569480473149453
```

For a completely new Cloudflare deployment, the API token must have permission to create/deploy the Worker and create/manage D1. Once those resources exist, the token can be narrowed if desired.

The deployment workflow deliberately registers commands to a **guild** during testing. It will not bulk-overwrite global commands when no test guild is supplied.

### Discord Developer Portal

Before launching the Activity in Discord:

1. Enable **Activities** for the Hagrid application.
2. Set the application's **Interactions Endpoint URL** to `https://<hagrid-host>/interactions`.
3. Add an Activity URL Mapping for `/` to the deployed Hagrid host.
4. Confirm the OAuth/application settings expose the Activity scopes used by Hagrid (`identify`, `applications.commands`, and `guilds.members.read`).
5. Enable the **Server Members Intent** on the Bot page so scheduled new-member reconciliation can list server members.
6. Invite/install the application in the test server if it is not there already, grant **Manage Roles**, and keep Hagrid's bot role above the configured access role.

The deploy workflow prints the resolved Hagrid workers.dev URL so the portal mapping can be filled in after the first deployment.

### Deployment health checks

Hagrid exposes:

```text
GET /health
GET /ready
```

`/health` confirms the Worker is running. `/ready` additionally verifies the required D1 tables and Discord Worker configuration are present. `npm run smoke:deployed` checks both plus the Activity root.

## Local development and testing

```text
npm install
npm run check
npm test
npm run build:activity
npm run dev
```

Validate the public Sprocket sources and Hagrid adapters without deploying:

```text
npm run smoke:live-sources
```

D1 migrations:

```text
npm run db:migrate:local
npm run db:migrate:remote
```

`wrangler.toml` intentionally contains a placeholder D1 database ID. Production deployment generates `.wrangler.deploy.toml` with the real D1 UUID so account-specific infrastructure IDs are not committed.

Register Discord commands locally:

```text
npm run register:commands
```

Set `DISCORD_APPLICATION_ID` and `DISCORD_BOT_TOKEN`. During testing, also set `DISCORD_GUILD_ID` so registration remains guild-scoped and updates immediately.

## V1 development status

Implemented through **Pass 3 wiring**:

- Cloudflare Worker Discord interaction endpoint
- Discord Ed25519 request verification
- D1-backed per-server franchise configuration/history
- Sprocket dataset clients/adapters
- weekly franchise current-state promotion + roster history
- manual sync/status commands
- Monday 1 PM Eastern scheduled sync
- standings command
- Rocket League replay parser + MVPR/OPI/DPI/GPI
- Discord Activity shell/authentication
- roster-backed Activity identity/access checks
- player availability grid, hourly/half-hour modes, drag/checkbox editing, copy previous week, save
- staff Team Availability heatmap with division filtering
- missing-submission and unlinked-Discord views
- time-block and per-player availability drilldowns
- staff/captain-only HCPB Activity access
- HCPB calculation engine
- HCPB filtered Activity table
- HCPB click-player detail view
- hourly HCPB refresh + source-change detection
- daily scouting history
- complete FA/PEND pool snapshot
- required-division `/pool` command
- replay, scouting, access, and availability regression tests
- automated live-source smoke validation
- production D1 provisioning/migrations
- production Worker/Activity deployment workflow
- automatic new-member baseline access role reconciliation
- roster-driven configurable FL/AL/CL/ML + RL Captain Discord role reconciliation
- GM/FM Activity Admin panel for single- or multi-role automation mappings
- deployed `/health` + `/ready` smoke validation

Live-source validation currently confirms the Wizards source path resolves a current six-player franchise roster with linked Discord IDs and competitive slots, plus current role usage, standings, FA/PEND identities, and 984 usable scouting rows.

The remaining known data-dependent work is **official match results, official player match stats/participation, standings result validation/drill-down, and the real match-backed NCP picker** once MLE publishes the final Season 20 sources. Everything else remains subject to live deployment and user testing.

V1+ is intentionally held for Season 20 dataset/schema availability.

## Security

Never commit Discord tokens, Discord client secrets, Cloudflare credentials, GitHub tokens, or other secrets. Public identifiers can be deployment variables; credentials belong in the hosting platform's secret store.

## References

The replay-header implementation was informed by the open-source `nickbabcock/boxcars` parser. Sprocket's public datasets and rating implementation are upstream data/behavior references for the MLE-specific portions of Hagrid.
