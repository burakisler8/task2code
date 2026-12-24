# task2code

Task-to-code automation: an orchestrator that develops tasks from your tracker with AI and sends the code to your git host.

QA moves a task to Todo. The system analyzes it, asks questions when needed, develops, reviews, tests, and merges into the main branch overnight.

Pick any combination per project: **Trello · Jira · Linear** · **GitLab · GitHub · Bitbucket** · **Claude · Codex · Gemini** (for example, one model writes the code and another reviews it). One dependency: `yaml`.

> **Status:** only the Claude call was tried live; Trello, Jira, Linear, GitHub, Bitbucket, Codex, Gemini, the Docker sandbox, screenshots, parallel work and AI conflict resolution are verified only by tests with fake services and real git repos. Start with `dryRun: true` on a test board. License: [MIT](LICENSE). Security: [SECURITY.md](SECURITY.md).

## Quick start
1. Set the keys as environment variables (never in files). See [docs/saglayicilar.md](docs/saglayicilar.md) for which keys each service needs.
2. Install and sign in to the tools you picked: `git`, `gh` or `glab`, and `claude`, `codex` or `gemini`.
3. `npm install`
4. `node src/cli.js init` asks a few questions and prints the project block for `config.yaml`. Set `lang: en` so bot comments, commits and prompts are in English.
5. `node src/cli.js kontrol --derin` checks tools, keys, permissions and suggests a merge mode.
6. `node src/cli.js tick --deneme` shows the next action without writing anything. Try the first task on a test board, then set `dryRun: false`.
7. Schedule it: `sh scripts/zamanlayici-kur.sh` (cron) or `scripts\gorev-kur.ps1` (Windows). Alternatives: `node src/cli.js dongu 5`, or `dinle` for webhooks.

## Commands
`tick`, `tick --deneme` (dry run), `kontrol [--derin]` (check), `durum` (status), `pano-kur <project>` (create missing columns), `merge <project>`, `init`, `rapor <project> [--gonder]` (report), `panel` (static status page), `geri-al <project> <NO>` (open a revert MR), `not <project> "text"` (project note), `dinle` (webhook), `dongu [min]` (loop).

## Parallel work and conflicts
`parallel: 3` runs up to 3 tasks at once, each in its own git worktree; commits are integrated into the daily branch one at a time. `merge.conflicts: ai` lets an AI `resolve` stage merge conflicts for both nightly merges and overlapping tasks; changes outside the conflicted files are reverted, leftover markers or secrets reject the result, tests must pass, and an AI-resolved nightly merge always waits for human approval. Default is `notify`: nothing is resolved automatically. See docs/ozellikler.md and docs/git-kurallari.md (Turkish).

## Safety
Commits, pushes, merges and task moves are done by the orchestrator only; the AI session never gets those rights. Task text is passed as delimited data, secrets are stripped from the AI and test environments, a pre-commit scan blocks keys, and the reviewer can only change test files. Optional Docker sandbox for project commands. Details: [docs/mimari.md](docs/mimari.md) and [docs/ozellikler.md](docs/ozellikler.md) (both Turkish).

## Limits
No GitHub Issues/Azure DevOps trackers. Services other than Claude and the test fakes are covered by tests with fake HTTP and command runners, not live accounts.
