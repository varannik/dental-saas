# Running the system

The same containers run on a laptop and on an Ubuntu server. Only `infra/.env` differs. `make` lists every command.

## On a laptop

Needs Docker with about 8 GB of memory available to it.

```bash
make setup    # creates infra/.env with new secrets
make up       # builds and starts everything; the first run downloads 800 MB of papers and models
make demo     # a demo clinic with test users
make demo-patient   # an invented patient who shows every screen
```

Open http://localhost:8080 in Chrome or Firefox. Safari does not keep the secure sign-in cookie over plain HTTP. The evidence lab is on http://localhost:18548; sign in there with the token from `make evidence-token`, then add the other people under **Users**.

To change code with instant reload, use `make dev` instead. It runs only the databases in Docker, with their own data, and needs Node.js 22 and pnpm. If port 3000 is taken: `make dev WEB_PORT=3100`.

## On an Ubuntu server

1. Point the domain's DNS record at the server. Without it there is no HTTPS certificate, and browsers block the microphone.
2. Get the code and prepare the server. Log out and in again afterwards.

   ```bash
   sudo apt install -y git make
   git clone <repository> dental && cd dental
   make server
   ```

3. Create the settings and start.

   ```bash
   make setup DOMAIN=clinic.example.com
   nano infra/.env    # provider keys and off-site backup storage
   make up
   make onboard ARGS='--name "Tehran Smile" --country IR --currency IRR --timezone Asia/Tehran --locale fa-IR --admin owner@example.com'
   ```

4. Copy `infra/.env` into a password manager. **A database backup is not fully readable without its encryption keys.**
5. Rehearse `make restore` before real patients use the system.

Until you give the evidence lab an address of its own, it is not public. Open it through SSH: `ssh -L 18548:localhost:18548 user@server`, then http://localhost:18548.

## The evidence lab for the dentists

The dentists sign in to the lab from their own computers with a personal code. Each one sees only the parts that an admin gave them. On the server:

1. Add a DNS record for a second name, such as `evidence.example.com`, that points at the same server.
2. Add both lines to `infra/.env`:

   ```bash
   EVIDENCE_ADDRESS=evidence.example.com
   EVIDENCE_PUBLIC_URL=https://evidence.example.com
   ```

3. Let the service write the users and ratings, then start. The number is the user inside the container.

   ```bash
   sudo chown -R 10001 apps/evidence/research/ratings
   make up
   ```

4. Open the address and sign in with the token from `make evidence-token`. Under **Users**, add yourself as an admin and use that code from then on. **The token opens everything, so do not share it.**
5. Add the dentists. Send each one the address and their personal code in **two different messages**.

Add dentists on the server, not on the laptop, so that all ratings are in one place. `make backup` copies the users and ratings to `infra/backups/ratings-*.tgz`.

## Moving from the laptop to the server

Start fresh on the server for real use. To take clinic data along:

1. On the laptop: `make backup`.
2. On the server: `make setup DOMAIN=...`, then copy `AUTH_PRIVATE_KEY`, `DATA_ENCRYPTION_KEY` and `MFA_ENCRYPTION_KEY` from the laptop's `infra/.env`.
3. Copy the dump and the `images` folder into `infra/backups/` on the server, then `make up` and `make restore FILE=infra/backups/<name>.dump CONFIRM=yes`.

The evidence collection is rebuilt on the server, so it does not need copying. If you added or removed papers or relations in the lab, `make backup` also wrote `infra/backups/evidence-changes.json`. Copy it to the server and load it there:

```bash
docker compose --env-file infra/.env -f infra/compose/compose.yml exec -T evidence-editor \
  sh -c 'cat > .research/changes.json' < infra/backups/evidence-changes.json
make evidence-index
```

## The public website

The first page of the address is the public website, in Persian and English. Staff sign in at `/sign-in`. The form for OPG images stays closed, and asks visitors to call, until both lines are in `infra/.env`:

```bash
SITE_CLINIC_ID=...        # the id that make onboard printed
SITE_RETENTION_DAYS=30    # visitors agree to this number
```

Then run `make up`. Requests appear in the clinic app under **OPG requests**, and are deleted after that number of days unless the image was added to a patient.

Backups leave these requests out, so nothing outlasts the days that visitors agreed to. An image is backed up once it was added to a patient. After `make restore` the list of requests is empty, and waiting visitors have to send theirs again. See [ADR 0016](../docs/adr/0016-public-website.md).

## X-ray suggestions

`XRAY_READER` in `infra/.env` chooses who suggests findings on X-rays. After a change, run `make up`.

- `claude` sends a copy without patient details to Anthropic. It needs `ANTHROPIC_API_KEY`. The default model, `XRAY_MODEL=claude-opus-5-5`, can be used under a zero data retention agreement; `claude-opus-5-6` needs 30-day retention.
- `manual` sends nothing. Dentists record findings themselves.

`XRAY_EXAMPLES` (0 to 5, normally 2) sets how many earlier X-rays, corrected by a dentist, go along as examples. More examples cost more for each reading; `0` turns this off. Only X-rays whose patients agreed to both AI uses are sent.

A clinic also needs a regulatory profile that allows external AI. The `standard` profile does not, until a legal review says so.

## Daily work

| Task          | Command                                                                                |
| ------------- | -------------------------------------------------------------------------------------- |
| Update        | `make deploy` backs up, pulls, rebuilds and starts                                     |
| See a problem | `make status`, then `make logs S=api`                                                  |
| Back up now   | `make backup`; `make server` also schedules it daily at 02:30                          |
| Restore       | `make restore FILE=... CONFIRM=yes`; saves current data first, except website requests |
| Check history | `make audit` recomputes the audit chain                                                |

To go back to an older version: `git checkout <commit>` and `make up`. Database migrations only go forward, so if the new version changed the database, restore the backup that `make deploy` took as well.

`make backup` keeps 14 dumps in `infra/backups`. They are **not encrypted**, so use a server with disk encryption. X-rays are kept next to them in `infra/backups/images`, encrypted with `DATA_ENCRYPTION_KEY`: without that key they are lost. The off-site copies are encrypted with `RESTIC_PASSWORD`. To get the newest one back as `infra/backups/offsite/dental.dump`: `make restic ARGS="restore latest --tag clinic --target /backups/offsite"`. For the X-rays: `make restic ARGS="restore latest --tag images --target /"`, then `make restore`.

## What runs

| Container           | Job                                  | Networks                                                            |
| ------------------- | ------------------------------------ | ------------------------------------------------------------------- |
| `caddy`             | HTTPS and routing, the only entrance | `edge`                                                              |
| `web`               | Next.js screens                      | `edge`                                                              |
| `api`               | Fastify API and voice                | `edge`, `clinic-data`, `evidence-link`                              |
| `postgres`          | Patient records                      | `clinic-data`                                                       |
| `valkey`            | Voice context                        | `clinic-data`                                                       |
| `evidence`          | Answers from papers                  | `evidence-data`, `evidence-link`, `evidence-out`, `evidence-public` |
| `evidence-editor`   | Changes papers, users and ratings    | `evidence-data`, `evidence-out`                                     |
| `evidence-postgres` | Passages and vectors                 | `evidence-data`                                                     |
| `evidence-graph`    | Neo4j concepts and relations         | `evidence-data`                                                     |

`migrate` and `evidence-index` run once at each start and then show as exited, which is normal.

No database port is published. Docker's published ports bypass the `ufw` firewall, so do not add one. The clinic API can reach `http://evidence:8000` over `evidence-link`, but it has no code that calls it yet. X-rays are encrypted files in the `image_files` volume, which only the API uses. SeaweedFS and the clinic's own Neo4j are left out because nothing uses them; development can start them with `--profile extras`.

Not included yet: monitoring and alerts from a second machine.
