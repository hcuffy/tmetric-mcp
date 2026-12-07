# Roadmap

Planned work, roughly in order. Each item is tracked as an issue in the maintainer's tracker.

## In progress

- **Tests, CI, releases and docs.** Mocked-API tests for every tool, CI on every pull request, tagged releases, generated tool reference.
- **Server hardening.** Read-only mode, correct tool annotations, retries on `429`, clear errors for `400`/`401`/`403`/`404`, `TMETRIC_ACCOUNT_ID`, explicit timezone handling.
- **Safe time entries.** Overlap check and dry run before create or start, bulk update, member statuses, recent-entry pinning, project/task/tag lookup by name.
- **Projects write side.** Create, patch, bulk update, delete (showing related entities first), copy, details, managers.

## Planned

- **Clients and members tools.**
- **Timesheets, time off, schedule, balance and task extras.**
- **Reports.** CSV and PDF export, project summary, report filter.
- **Invoices (read first) and expenses.**
