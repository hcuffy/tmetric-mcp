# TMetric MCP Server

An [MCP](https://modelcontextprotocol.io/) server for the [TMetric](https://tmetric.com/) time-tracking API. Lets Claude Desktop (or any MCP client) read and manage your TMetric time entries, tasks, projects, and reports via natural language.

## Requirements

- Node.js 22 or later
- A TMetric account with an API token

## Installation

### Via npx

```bash
npx tmetric-mcp
```

### Global install

```bash
pnpm add -g tmetric-mcp
```

### From source

```bash
# 1. Install dependencies
pnpm install

# 2. Build
pnpm build
```

## API Token

1. Log in to [app.tmetric.com](https://app.tmetric.com)
2. Click your name (bottom-left) → **My Profile** → **General Settings** → **Get new API token**
3. Copy the token — you will set it as `TMETRIC_API_TOKEN`

## MCP client configuration

### Claude Desktop

Add this block to your `claude_desktop_config.json` (usually at `~/Library/Application Support/Claude/claude_desktop_config.json` on macOS):

**Using npx:**

```json
{
  "mcpServers": {
    "tmetric": {
      "command": "npx",
      "args": ["tmetric-mcp"],
      "env": {
        "TMETRIC_API_TOKEN": "YOUR_TOKEN_HERE"
      }
    }
  }
}
```

**From source (recommended):**

```json
{
  "mcpServers": {
    "tmetric": {
      "command": "node",
      "args": ["/absolute/path/to/tmetric-mcp/dist/index.js"],
      "env": {
        "TMETRIC_API_TOKEN": "YOUR_TOKEN_HERE"
      }
    }
  }
}
```

### Cursor

Add this block to `~/.cursor/mcp.json`:

**Using npx:**

```json
{
  "mcpServers": {
    "tmetric": {
      "command": "npx",
      "args": ["tmetric-mcp"],
      "env": {
        "TMETRIC_API_TOKEN": "YOUR_TOKEN_HERE"
      }
    }
  }
}
```

**From source (recommended):**

```json
{
  "mcpServers": {
    "tmetric": {
      "command": "node",
      "args": ["/absolute/path/to/tmetric-mcp/dist/index.js"],
      "env": {
        "TMETRIC_API_TOKEN": "YOUR_TOKEN_HERE"
      }
    }
  }
}
```

## Configuration

| Variable | Required | Description |
|----------|----------|-------------|
| `TMETRIC_API_TOKEN` | yes | Personal API token. Valid for 1 year. Generating a new token invalidates the old one. |
| `TMETRIC_READ_ONLY` | no | Set to `1` to hide every tool that creates, changes or deletes data. Only read-only tools are listed. |
| `TMETRIC_ACCOUNT_ID` | no | Workspace ID to use when a tool call has no `accountId`. Useful if you belong to several workspaces. |
| `TMETRIC_TIMEZONE` | no | IANA timezone such as `Europe/Berlin`. Overrides the timezone from your TMetric profile when converting timestamps. |

Example with read-only mode and a fixed workspace:

```json
"env": {
  "TMETRIC_API_TOKEN": "YOUR_TOKEN_HERE",
  "TMETRIC_READ_ONLY": "1",
  "TMETRIC_ACCOUNT_ID": "123456"
}
```

### Timestamps and timezones

TMetric stores times as wall-clock time without an offset, in the timezone set in your TMetric profile. Tools accept two formats:

- `YYYY-MM-DDTHH:mm:ss` (seconds optional): wall-clock time in your profile timezone. Sent unchanged.
- ISO 8601 with an offset, such as `2026-01-05T09:00:00+01:00` or `2026-01-05T08:00:00Z`: converted to your profile timezone first.

Anything else is rejected, for example `2026-01-05 09:00`, `09:00` or a date without a time. "Now" (for example when `tmetric_stop_timer` has no `endTime`) is the current time in your profile timezone. The profile timezone comes from `GET /user`. `TMETRIC_TIMEZONE` overrides it.

### Overlaps and dry run

TMetric overwrites existing entries when a new entry overlaps them. Before writing, `tmetric_create_time_entry`, `tmetric_create_time_entries`, `tmetric_update_time_entry` and `tmetric_start_timer` check the user's entries for overlaps:

- With `dryRun: true`, nothing is written. The response shows the request and the entries that would be overwritten (or, for a timer, stopped).
- Without `dryRun`, the response lists the entries that were overwritten.
- Entries in one `tmetric_create_time_entries` batch must not overlap each other.

### Names instead of IDs

Projects, tasks and tags can be given by name, for example `"project": { "name": "Website Redesign" }` or `projectName` on `tmetric_start_timer`.

- Exact matches (ignoring case) win. Otherwise a fuzzy match is used: substring, word prefixes or a small typo.
- If a name matches several items, nothing is written and the error lists the candidates with their IDs.
- Task names are looked up within the entry's project when one is set.
- Lists are cached for the session and refreshed once when a name is not found.
- The response's `resolved` field shows what each name resolved to.

### Errors

- `429 Too Many Requests` is retried up to 3 times with exponential backoff, honouring `Retry-After`. If it still fails, the tool says so.
- `401` explains that the token expired or was replaced, and how to get a new one.
- `400`, `403` and `404` include TMetric's message and a hint about the likely cause.

## Development

```bash
pnpm install
pnpm dev          # run from source with tsx (needs TMETRIC_API_TOKEN)
pnpm test         # unit tests against a mocked TMetric API
pnpm typecheck    # type-check src, tests and scripts
pnpm lint
pnpm docs:gen     # regenerate the tool reference below from the tool schemas
```

CI runs typecheck, lint, tests, build and `pnpm docs:check` on every pull request.

## Releasing

1. Bump the version: `pnpm version patch` (or `minor` / `major`). This creates a `vX.Y.Z` tag.
2. Push the commit and the tag: `git push --follow-tags`.
3. The Publish workflow builds, tests, publishes to npm with provenance and creates a GitHub release.

## Roadmap

See [ROADMAP.md](./ROADMAP.md).

## Tool reference

> Timer tools are wrappers over time-entry endpoints — TMetric has no dedicated `/timer` endpoint.
> A running timer is a time entry whose `endTime` is `null`.

<!-- tools:start -->
<!-- Generated by `pnpm docs:gen` from the tool schemas. Do not edit by hand. -->

### Accounts

#### `tmetric_get_accounts`

List all TMetric workspaces (accounts) available to the current user, read from GET /user. Use the returned account IDs when calling other tools that require an accountId.

Kind: read-only

No parameters.

### Users

#### `tmetric_get_current_user`

Get the authenticated user's profile, including account memberships and activeAccountId. Use this to discover your accountId.

Kind: read-only

No parameters.

#### `tmetric_list_managed_teams`

List teams managed by the current user in the given account. Use to list teams managed by the current user (members list is not available via GET).

Kind: read-only

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |

### Time Entries

#### `tmetric_get_time_entries`

Get time entries for a date range. userId 0 = current user. Dates: YYYY-MM-DD.

Kind: read-only

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID (resolved automatically if omitted) |
| `userId` | integer | no | User ID (0 = current user) |
| `startDate` | string | no | Start date YYYY-MM-DD (inclusive) |
| `endDate` | string | no | End date YYYY-MM-DD (inclusive) |

#### `tmetric_delete_time_entry`

Delete a time entry by ID.

Kind: **destructive**

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `timeEntryId` | integer | yes | ID of the time entry to delete |

#### `tmetric_get_latest_time_entry`

Get the most recent time entry. An entry with endTime=null is the currently running timer.

Kind: read-only

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |

#### `tmetric_get_recent_time_entries`

Get a list of recent time entries.

Kind: read-only

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |

#### `tmetric_get_trackable_projects`

Get projects available for time tracking in this account. Use this to discover project IDs when creating time entries.

Kind: read-only

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |

#### `tmetric_get_time_entry_tags`

Get all tags available for time entries in this account.

Kind: read-only

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |

#### `tmetric_add_break`

Add a break to the current timeline. Sending endTime=null is also a way to stop a running timer.

Kind: **destructive**

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `endTime` | string \| null | no | End time of break, or null to stop the timer now. Use YYYY-MM-DDTHH:mm:ss for wall-clock time in your TMetric profile timezone, or an ISO 8601 timestamp with an offset (for example 2026-01-05T09:00:00+01:00 or 2026-01-05T08:00:00Z), which is converted to your profile timezone. |

#### `tmetric_get_active_timer`

Get the currently running timer. Returns the latest time entry; if its endTime is null, the timer is running. Returns null if no timer is active.

Kind: read-only

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |

#### `tmetric_bulk_update_time_entries`

Apply the same change to several existing time entries: project, work type, tags, billable flag or note. Times are kept, so nothing is overwritten. Omitted fields stay unchanged. Adjacent entries that become identical are merged into one.

Kind: **destructive**

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `userId` | integer | no | User ID (0 = current user) |
| `timeEntryIds` | integer[] | yes | IDs of the time entries to change |
| `projectId` | integer | no | Project ID to set |
| `workTypeId` | integer | no | Work type (tag) ID to set |
| `addTagIds` | integer[] | no | Tag IDs to add |
| `removeTagIds` | integer[] | no | Tag IDs to remove |
| `isBillable` | boolean | no | Billable flag to set (billable projects only) |
| `note` | string | no | Note to set. An empty string clears the notes. |

#### `tmetric_get_time_tracking_statuses`

Get what workspace members are tracking right now: active timer, workday start and finish, seconds worked today, timezone and time off.

Kind: read-only

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `teamId` | integer | no | Only members of this team |

#### `tmetric_pin_recent_time_entry`

Pin or unpin an item in the recent time entries list. The item is identified by its project, task, note and tags, as returned by tmetric_get_recent_time_entries.

Kind: write

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `userId` | integer | no | User ID (0 = current user) |
| `isPinned` | boolean | yes | true to pin, false to unpin |
| `projectId` | integer | no | Project ID of the recent item |
| `taskId` | integer | no | Task ID of the recent item |
| `note` | string | no | Note of the recent item |
| `tagIds` | integer[] | no | Tag IDs of the recent item |
| `isBillable` | boolean | no | Billable flag of the recent item |

#### `tmetric_create_time_entry`

Create a time entry. TMetric overwrites existing entries that overlap the new one. This tool lists them first: with dryRun=true nothing is written and the response shows what would be overwritten; otherwise the response lists what was overwritten. Project, task and tags accept { id } or { name }. Field is 'note' not 'description'.

Kind: **destructive**

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `userId` | integer | no | User ID (0 = current user) |
| `entry` | object | yes | Time entry data |
| `entry.startTime` | string \| null | no | Start time. null means now. Use YYYY-MM-DDTHH:mm:ss for wall-clock time in your TMetric profile timezone, or an ISO 8601 timestamp with an offset (for example 2026-01-05T09:00:00+01:00 or 2026-01-05T08:00:00Z), which is converted to your profile timezone. |
| `entry.endTime` | string \| null | no | End time. null means the timer is running. Same formats as startTime. |
| `entry.project` | object | no | Project, as { id } or { name } |
| `entry.project.id` | integer | no | ID |
| `entry.project.name` | string | no | Name, used when no id is given. Exact match first, then fuzzy. Ambiguous names are rejected. |
| `entry.task` | object | no | Task, as { id } or { name }. Names are looked up within the project when one is set. |
| `entry.task.id` | integer | no | ID |
| `entry.task.name` | string | no | Name, used when no id is given. Exact match first, then fuzzy. Ambiguous names are rejected. |
| `entry.tags` | object[] | no | Tags, as [{ id }] or [{ name }] |
| `entry.note` | string | no | Note for the entry |
| `entry.isBillable` | boolean | no | Mark as billable (billable projects only) |
| `entry.isInvoiced` | boolean | no | Mark as invoiced |
| `dryRun` | boolean | no | Check only: list overlapping entries and the request body, write nothing. |

#### `tmetric_create_time_entries`

Create several time entries in one call. TMetric overwrites existing entries that overlap the new one. This tool lists them first: with dryRun=true nothing is written and the response shows what would be overwritten; otherwise the response lists what was overwritten. Entries in the batch must not overlap each other. Names are resolved for every entry before anything is written. Entries are created in order. If one fails, the response lists what was created and the error.

Kind: **destructive**

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `userId` | integer | no | User ID (0 = current user) |
| `entries` | object[] | yes | Time entries to create |
| `dryRun` | boolean | no | Check only: list overlapping entries and the request body, write nothing. |

#### `tmetric_update_time_entry`

Update an existing time entry by ID. Send every field you want to keep: omitted fields may be cleared. To change the time, pass both startTime and endTime. Changing the times overwrites other entries in the new range; use dryRun to list them first. Project, task and tags accept { id } or { name }.

Kind: **destructive**

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `userId` | integer | no | User ID (0 = current user) |
| `timeEntryId` | integer | yes | ID of the time entry to update |
| `entry` | object | yes | Updated time entry data |
| `entry.startTime` | string \| null | no | Start time. null means now. Use YYYY-MM-DDTHH:mm:ss for wall-clock time in your TMetric profile timezone, or an ISO 8601 timestamp with an offset (for example 2026-01-05T09:00:00+01:00 or 2026-01-05T08:00:00Z), which is converted to your profile timezone. |
| `entry.endTime` | string \| null | no | End time. null means the timer is running. Same formats as startTime. |
| `entry.project` | object | no | Project, as { id } or { name } |
| `entry.project.id` | integer | no | ID |
| `entry.project.name` | string | no | Name, used when no id is given. Exact match first, then fuzzy. Ambiguous names are rejected. |
| `entry.task` | object | no | Task, as { id } or { name }. Names are looked up within the project when one is set. |
| `entry.task.id` | integer | no | ID |
| `entry.task.name` | string | no | Name, used when no id is given. Exact match first, then fuzzy. Ambiguous names are rejected. |
| `entry.tags` | object[] | no | Tags, as [{ id }] or [{ name }] |
| `entry.note` | string | no | Note for the entry |
| `entry.isBillable` | boolean | no | Mark as billable (billable projects only) |
| `entry.isInvoiced` | boolean | no | Mark as invoiced |
| `dryRun` | boolean | no | Check only: list overlapping entries and the request body, write nothing. |

#### `tmetric_start_timer`

Start a timer (a time entry with endTime=null). Starts now unless startTime is given. A timer that is already running is stopped; a startTime in the past overwrites entries after it. The response lists affected entries; dryRun=true lists them without starting. Project, task and tags can be given by ID or by name.

Kind: **destructive**

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `projectId` | integer | no | Project ID to attach |
| `projectName` | string | no | Project name to attach, used when projectId is not given |
| `taskId` | integer | no | Task ID to attach |
| `taskName` | string | no | Task name to attach, used when taskId is not given |
| `note` | string | no | Note/description for the timer |
| `tags` | integer[] | no | Tag IDs to attach |
| `tagNames` | string[] | no | Tag names to attach |
| `isBillable` | boolean | no | Mark as billable |
| `startTime` | string | no | Optional start time. Omit to start now. Use YYYY-MM-DDTHH:mm:ss for wall-clock time in your TMetric profile timezone, or an ISO 8601 timestamp with an offset (for example 2026-01-05T09:00:00+01:00 or 2026-01-05T08:00:00Z), which is converted to your profile timezone. |
| `dryRun` | boolean | no | Check only: list overlapping entries and the request body, write nothing. |

#### `tmetric_stop_timer`

Stop the running timer by setting its endTime. Keeps the entry's project, task, tags and note. If timeEntryId is given it must be the running timer.

Kind: write

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `timeEntryId` | integer | no | ID of the running time entry to stop. Resolved automatically from latest if omitted. |
| `endTime` | string | no | Stop time. Defaults to now in your TMetric profile timezone. Use YYYY-MM-DDTHH:mm:ss for wall-clock time in your TMetric profile timezone, or an ISO 8601 timestamp with an offset (for example 2026-01-05T09:00:00+01:00 or 2026-01-05T08:00:00Z), which is converted to your profile timezone. |

### Tasks

#### `tmetric_list_tasks`

List all tasks in the account workspace.

Kind: read-only

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |

#### `tmetric_get_task`

Get a single task by ID.

Kind: read-only

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `taskId` | integer | yes | Task ID |

#### `tmetric_create_task`

Create a new task in the account.

Kind: write

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `name` | string | yes | Task name |
| `projectId` | integer | no | Project ID to associate the task with |
| `description` | string | no | Task description |

#### `tmetric_update_task`

Fully update (replace) a task by ID.

Kind: **destructive**

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `taskId` | integer | yes | Task ID to update |
| `name` | string | yes | Task name |
| `projectId` | integer | no | Project ID |
| `description` | string | no | Task description |
| `isCompleted` | boolean | no | Mark task as completed |

#### `tmetric_patch_task`

Partially update a task by ID (only provided fields are changed).

Kind: write

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `taskId` | integer | yes | Task ID to patch |
| `name` | string | no | New task name |
| `projectId` | integer | no | New project ID |
| `description` | string | no | New description |
| `isCompleted` | boolean | no | Mark task as completed |

#### `tmetric_delete_task`

Delete a task by ID.

Kind: **destructive**

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `taskId` | integer | yes | Task ID to delete |

### Projects

#### `tmetric_list_projects`

List projects visible to the current user, optionally filtered by client, status, billing type and budget.

Kind: read-only

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `clientId` | integer[] | no | Only these client IDs. 0 means projects without a client. |
| `status` | `any` \| `active` \| `done` \| `archived` \| `activeAndDone` | no | Project status filter |
| `billing` | `any` \| `nonBillable` \| `timeAndMaterials` \| `fixedFee` | no | Billing type filter |
| `budget` | `any` \| `yes` \| `no` | no | Only projects with (yes) or without (no) a budget |

#### `tmetric_get_project_details`

Get a project's summary and financials: managers, budget and spend, revenue and optionally costs, for the project lifetime or the recurring budget period containing a date. Available to workspace Owners and Super Admins on Trial, Pro and Business plans.

Kind: read-only

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `projectId` | integer | yes | Project ID |
| `includeCosts` | boolean | no | Include cost amounts |
| `date` | string | no | Date YYYY-MM-DD that selects the recurring budget period. Defaults to today. |

#### `tmetric_get_project_managers`

List users assigned as Project Manager to at least one project. Archived projects are skipped unless includeArchived is true.

Kind: read-only

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `includeArchived` | boolean | no | Include managers of archived projects |

#### `tmetric_get_project_related_entities`

For each project, show which related data exists (time entries, tasks, expenses, timesheets, recurring invoice templates) and what deleting the project would do to it: delete, detach, or block the deletion.

Kind: read-only

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `projectIds` | integer[] | yes | Project IDs |

#### `tmetric_create_project`

Create a project. The client can be given by ID or by name; a client name that does not exist is created with the project. Project names must be unique per client.

Kind: write

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `name` | string | yes | Project name |
| `clientId` | integer | no | Existing client ID |
| `clientName` | string | no | Client name, used when clientId is not given. Created if missing. |
| `status` | `active` \| `done` \| `archived` | no | Initial status. Defaults to active. |
| `isBillable` | boolean | no | Whether time on the project is billable |
| `invoiceMethod` | `byProjectRate` \| `byPersonRate` \| `byWorkTypeRate` \| `fixedFee` \| `fixedFeeCompound` | no | Billing rate strategy for invoices |
| `iconUrl` | string | no | URL of a project icon (svg, png or jpeg) |

#### `tmetric_patch_project`

Change a project's status, budget size or client. Omitted fields stay unchanged. Pass clientId null to remove the client and budgetSize null to remove the budget. Archived clients cannot be assigned.

Kind: write

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `projectId` | integer | yes | Project ID |
| `status` | `active` \| `done` \| `archived` | no | New status |
| `budgetSize` | number \| null | no | Budget in hours (hour budgets) or money (fee budgets). null removes it. |
| `clientId` | integer \| null | no | Client ID to assign. null removes the client. |

#### `tmetric_bulk_update_projects`

Set the same status and/or client on several projects. Pass clientId null to remove the client.

Kind: write

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `projectIds` | integer[] | yes | Project IDs |
| `status` | `active` \| `done` \| `archived` | no | Status to set |
| `clientId` | integer \| null | no | Client ID to set. null removes the client. |

#### `tmetric_copy_project`

Create an active copy of a project. The copy keeps the client if that client is active. The source project is unchanged.

Kind: write

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `projectId` | integer | yes | ID of the project to copy |

#### `tmetric_delete_project`

Permanently delete a project. Without confirm=true nothing is deleted: the response lists the project's related data (time entries, tasks, expenses, timesheets, invoice templates) and whether each would be deleted, detached or block the deletion. Show that to the user, then call again with confirm=true.

Kind: **destructive**

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `projectId` | integer | yes | ID of the project to delete |
| `confirm` | boolean | no | true to delete after reviewing the related data. Omit to preview only. |

### Reports

#### `tmetric_get_projects_report`

Get a projects summary report. If no dates are given, returns whole-lifetime data. Financial info included only if caller has rights to it. Array params (userId, teamId, etc.) are serialized as repeated query keys.

Kind: read-only

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `userId` | integer[] | no | Filter by user IDs (0 = current user) |
| `teamId` | integer[] | no | Filter by team IDs |
| `clientId` | integer[] | no | Filter by client IDs |
| `projectId` | integer[] | no | Filter by project IDs |
| `includeDone` | boolean | no | Include completed projects |
| `startDate` | string | no | Start date YYYY-MM-DD (inclusive) |
| `endDate` | string | no | End date YYYY-MM-DD (inclusive) |

#### `tmetric_get_profitability_report`

Get the profitability report for the account. Note: exact query parameters for this endpoint are unverified — pass startDate and endDate as a best guess. Expand in Swagger to confirm.

Kind: read-only

| Parameter | Type | Required | Description |
|---|---|---|---|
| `accountId` | integer | no | TMetric account ID |
| `startDate` | string | no | Start date YYYY-MM-DD (inclusive) |
| `endDate` | string | no | End date YYYY-MM-DD (inclusive) |
<!-- tools:end -->

## Notes

- All `accountId` params are optional. The server uses, in order: the `accountId` argument, `TMETRIC_ACCOUNT_ID`, then `activeAccountId` from `GET /user` (cached).
- `null` means "now" for `startTime` and "still running" for `endTime`.
- Date params use `YYYY-MM-DD`. Other formats are rejected.
- Error messages include the HTTP method, path, status code, TMetric's message and a hint.

## Known limits

- The TMetric API throttles requests. The server retries `429` 3 times, then reports the error.
- TMetric overwrites entries that overlap a new or moved one. The write tools list the affected entries and support `dryRun`, but they don't prevent the overwrite.
- `tmetric_delete_project` only previews unless called with `confirm: true`. The preview lists related data and whether TMetric will delete it, detach it or refuse the deletion.
- `POST /timeentries/bulk` and `POST /projects/bulk` only update existing items. `tmetric_create_time_entries` creates entries one request at a time.
- `tmetric_get_profitability_report` query parameters are not fully documented by TMetric.
