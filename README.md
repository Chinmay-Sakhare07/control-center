# Command Center

A private dashboard that watches **MediNexus**, **LogBase**, **Duologue AI** and the **Portfolio**:
whether each frontend, API and database is up, how fast it answers, TLS expiry, GitHub Actions status. It also includes
scheduled **seed jobs** that keep the demo apps full of realistic activity, plus **Discord alerts**.

```
GitHub Actions ──every 45 min──▶ POST /api/cron/check ──▶ probes every service ──▶ Neon (check_results)
                                                                    └─▶ Discord on down / recovered
GitHub Actions ──weekdays 10am & 4pm ET──▶ seeders/*.py ──▶ MediNexus API · Duologue pipeline
                                                  └─▶ Neon (seed_runs, seed_records)
Browser ──▶ Next.js dashboard (password login) ──▶ reads Neon
```

## What gets checked

| Project | Component | How |
|---|---|---|
| MediNexus | Frontend (Netlify) | page loads, HTML, < 4 s |
| | API (Render) | `GET /health`; 8–30 s = cold start (still up, noted), > 30 s = degraded (amber) |
| | MySQL (TiDB Cloud) | the same `/health` runs `SELECT 1` → `db: up / unreachable` |
| LogBase | Frontend (Vercel), Ingestion + Query APIs (Fly.io) | `GET /health` |
| | Postgres (Neon) | `GET /projects` (reads Neon) · needs `LOGBASE_QUERY_KEY` |
| | Astra DB | one-row `GET /logs/search` |
| | Log freshness | newest `last_seen` across projects; amber after 80 h |
| Duologue AI | Streamlit app | page loads through Streamlit's auth redirect; raw status code from `/api/v2/app/status` |
| | Supabase Postgres / Storage | read latest `episodes` row; `HEAD` its MP3 |
| | Latest episode | age of newest episode |
| Portfolio | Website (Netlify) | page loads |
| All | GitHub Actions | latest run of every workflow in each repo |
| All | TLS | certificate expiry for every host (amber < 14 days) |

"Unknown / not configured" rows never count as failures and never alert.

## Seed jobs

All seed jobs run **weekdays at 10:00 and 16:00 New York time**. GitHub cron is UTC-only, so each slot is
scheduled at both its EDT and EST hour, and `seeders/common.py` runs only the one that matches New York time
(robust to GitHub's start delays). Every run is logged in `seed_runs`, and every object created in `seed_records`,
so you can trace or purge it.

| Workflow | What a run does |
|---|---|
| `seed-medinexus.yml` | Signs in as reception / nurse / doctor / admin. Takes earlier seeded appointments whose slot has passed through **check-in → vitals → consultation → bill → payment**, with a few no-shows and cancellations. Registers 2–4 patients with insurance and books 3–6 appointments into **slots the API actually offers**. Patients are fictional Greater Boston residents (the demo hospital's area) whose names follow the US census mix: about 58% White, 19% Hispanic, 12% Black, 6% Asian, plus Middle Eastern, Native American and mixed families (`seeders/people.py`). Phones use the 555-01xx range reserved for fiction and emails use `example.*` domains. Because it all goes through the API, MediNexus also emits real audit logs to LogBase. |
| `seed-duologue.yml` | Checks out `duologue-ai` and runs **its own pipeline** headless (research → Groq script → TTS → stitched MP3 → Supabase). Produces 1–2 real, playable episodes per run on topics not used before. |
| `wake-streamlit.yml` | Every 8 h, opens the Streamlit app in headless Chromium and clicks "get this app back up" if it's asleep (HTTP pings don't keep Streamlit awake). |
| `monitor.yml` | Every 45 min (00:00, 00:45, 01:30, … UTC), triggers the checks. |

Any seed workflow can be started from the Actions tab, with an optional **dry run** that reads real data but writes nothing.

## Setup

1. **Database.** Create a free Neon project (a new one, or a new database in your existing account). Then:
   ```bash
   cp .env.example .env.local      # fill in DATABASE_URL etc.
   npm install
   npm run db:migrate
   npm run check                   # prints every check result; --save stores them
   ```
2. **Deploy to Vercel.** Import this repo and add the env vars from `.env.example`. Note the URL.
3. **GitHub repo settings → Secrets and variables → Actions:**

   | Name | Kind | Value |
   |---|---|---|
   | `CC_URL` | variable | your Vercel URL, e.g. `https://command-center.vercel.app` |
   | `CRON_SECRET` | secret | same as in Vercel |
   | `CC_DATABASE_URL` | secret | same as `DATABASE_URL` |
   | `MEDINEXUS_PASSWORD` | secret | password of the demo accounts (reception, nurse.anderson, dr.sharma, admin) |
   | `GROQ_API_KEY` | secret | Duologue's Groq key |
   | `DUOLOGUE_SUPABASE_URL` / `DUOLOGUE_SUPABASE_KEY` | secret | Duologue's Supabase URL and service_role key |
   | `DISCORD_WEBHOOK_URL` | secret | optional, for seed-failure alerts |

4. **Discord. Create a webhook in your channel, set `DISCORD_WEBHOOK_URL` in Vercel (and as a repo secret), then run `npm run alert:test`.
5. Start each seed workflow once from the Actions tab with **dry run** checked, then once for real.

## Alerts (Discord)

- **Down:** sent on the first failed check. Every probe already retries once and a cold start counts as up, so one failure is a real signal. A reminder follows every 6 h while it stays down.
- **Degraded:** sent after 2 checks in a row (45–90 min).
- **Recovered:** sent with how long the outage lasted.
- **Seed runs:** a message only when a run fails or is partial, with a link to the run.

## Console

`/console` (linked from the ledger) is a terminal. Type at the prompt, or click any command in the output (that's how it works on a phone):

- `status [project]`, `runs`: the latest results, and the latest run of every workflow.
- `check <project|tls|ci|all>` runs suites in the app right away, saves the results and applies the alert rules, exactly as the monitor does.
- `seed <project> [--dry-run]`, `wake duologue` and `monitor` start the matching GitHub workflow. They need `GITHUB_TOKEN` with *Actions: read and write* on this repo and on `Log_Analytics_System`, whose own *Generate and Ship Logs* workflow is LogBase's **seed**. A command that writes to a live app asks `Proceed? [y/N]` first.
- `man` prints a manual explaining how the whole system works. Also `help`, `open <project>`, `history`, `clear`, `ledger`, `logout`; Tab completes, ↑ ↓ recall history, Ctrl+L clears.

The browser sends only an operation id. What each id does is fixed in `src/lib/operations.ts`.

## Removing seeded data

```bash
cd seeders && pip install -r requirements.txt
CC_DATABASE_URL=... MEDINEXUS_PASSWORD=... python purge.py medinexus          # dry run: shows counts
CC_DATABASE_URL=... MEDINEXUS_PASSWORD=... python purge.py medinexus --yes
CC_DATABASE_URL=... SUPABASE_URL=... SUPABASE_KEY=... python purge.py duologue --yes --older-than-days 30
```
It only deletes rows listed in `seed_records`, never anything else.

## Costs and limits to know

- **GitHub Actions minutes:** this repo is public, so Actions minutes are free. (If you ever make it private: the 45-minute monitor uses about 1,000 of the 2,000 free minutes a month, and the seed jobs add more. A free external cron such as cron-job.org can call `POST /api/cron/check` with the `Authorization: Bearer <CRON_SECRET>` header instead.)
- **Waking free tiers:** a check every 45 min does not keep Render or Fly.io warm, so most checks see a cold start. That's why 8–30 s counts as up. Change the cron in `monitor.yml` if needed.
- **Keep-alive workflows in the other repos:** keep them. MediNexus's `keep-alive.yml` (every 10 min) is what keeps Render awake for visitors; the 45-minute monitor doesn't. LogBase's `keep-warm.yaml` is LogBase's demo-log generator (daily, 09:00 UTC); there is no separate LogBase seeder here. GitHub switches scheduled workflows off after 60 days without commits; the CI check flags that as degraded.

## Local development

`npm run dev`. `DATABASE_URL` can also point at a local Postgres (anything not on `*.neon.tech` uses a TCP driver):
```bash
docker run -d --name cc-pg -e POSTGRES_PASSWORD=dev -p 5432:5432 postgres:16-alpine
DATABASE_URL=postgres://postgres:dev@localhost:5432/postgres npm run db:migrate
```
