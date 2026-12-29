# One entrance for a laptop and an Ubuntu server. Run `make` to list the commands.
SHELL := /bin/bash
.DEFAULT_GOAL := help

DOMAIN ?= localhost
WEB_PORT ?= 3000
ENV := infra/.env
DC := docker compose --env-file $(ENV) -f infra/compose/compose.yml
DEV := docker compose -f infra/compose/compose.dev.yml

.PHONY: help server setup up clinic evidence down restart status logs deploy backup restore \
  restic onboard demo demo-patient audit psql evidence-index evidence-token check dev dev-down

help: ## List the commands
	@awk 'BEGIN { FS = ":.*## " } \
	  /^## / { printf "\n%s\n", substr($$0, 4) } \
	  /^[a-z-]+:.*## / { printf "  make %-15s %s\n", $$1, $$2 }' $(MAKEFILE_LIST)

## First time

server: ## Ubuntu only: install Docker, firewall, updates and the daily backup
	@infra/scripts/server.sh

setup: ## Create infra/.env (on a server: make setup DOMAIN=clinic.example.com)
	@infra/scripts/setup.sh "$(DOMAIN)"

$(ENV):
	@echo "Run make setup first (on a server: make setup DOMAIN=clinic.example.com)." >&2; exit 2

## Run everything in Docker

up: clinic evidence ## Build and start the whole system
	@sed -n 's/^PUBLIC_URL=/Clinic app:   /p' $(ENV)
	@sed -n 's/^EVIDENCE_PORT=/Evidence lab: http:\/\/localhost:/p' $(ENV)

clinic: $(ENV) ## Start the clinic app only
	$(DC) up -d --build --wait caddy

evidence: $(ENV) ## Start the evidence service only (the first time downloads 800 MB)
	$(DC) up -d --build --wait evidence evidence-editor

down: $(ENV) ## Stop everything; data is kept
	$(DC) down

restart: $(ENV) ## Restart the running containers
	$(DC) restart

status: $(ENV) ## Show what is running
	$(DC) ps -a

logs: $(ENV) ## Follow the logs (one service: make logs S=api)
	$(DC) logs -f --tail 100 $(S)

deploy: $(ENV) ## Update a server: back up, pull the code, rebuild, start
	infra/scripts/backup.sh
	git pull --ff-only
	$(MAKE) up

## Clinic data

onboard: $(ENV) ## Add a clinic (options: see infra/README.md)
	$(DC) run --rm migrate node apps/api/dist/scripts/onboard-clinic.js $(ARGS)

demo: $(ENV) ## Laptop only: add a demo clinic with test users
	@grep -q '^PUBLIC_URL=http://localhost' $(ENV) || { echo "Demo users are for a laptop only." >&2; exit 2; }
	$(DC) run --rm -e NODE_ENV=development migrate node apps/api/dist/scripts/seed-dev.js

demo-patient: $(ENV) ## Laptop only: add an invented patient who shows every screen (after make demo)
	@grep -q '^PUBLIC_URL=http://localhost' $(ENV) || { echo "Demo patients are for a laptop only." >&2; exit 2; }
	$(DC) run --rm -e NODE_ENV=development api node apps/api/dist/scripts/seed-patient.js

backup: $(ENV) ## Back up the clinic database and X-rays
	@infra/scripts/backup.sh

restore: $(ENV) ## Replace the clinic database, add missing X-rays (FILE=infra/backups/... CONFIRM=yes)
	@infra/scripts/restore.sh "$(FILE)" "$(CONFIRM)"

restic: $(ENV) ## Work with off-site backups (make restic ARGS=snapshots)
	@$(DC) run --rm restic $(ARGS)

audit: $(ENV) ## Check that the audit log has not been changed
	$(DC) run --rm migrate node apps/api/dist/scripts/verify-audit.js

psql: $(ENV) ## Open the clinic database
	$(DC) exec postgres psql -U postgres -d dental

evidence-index: $(ENV) ## Rebuild the evidence collection and graph
	$(DC) run --rm --build evidence-index sh index.sh --force
	$(DC) up -d --wait --force-recreate --no-deps evidence

evidence-token: $(ENV) ## Show the token for adding and removing papers in the lab
	@sed -n 's/^EVIDENCE_TOKEN=//p' $(ENV)

## Develop with instant reload (needs Node.js and pnpm)

dev: ## Databases in Docker, web and API on this machine (other port: WEB_PORT=3100)
	@test -f .env || { cp .env.example .env; echo "Created .env from .env.example"; }
	pnpm install --frozen-lockfile
	$(DEV) up -d --wait
	pnpm --filter './packages/*' build
	pnpm db:migrate
	CORS_ORIGIN=http://localhost:$(WEB_PORT) WEB_PORT=$(WEB_PORT) \
	  pnpm --parallel --filter @dental/api --filter @dental/web dev

dev-down: ## Stop the development databases; data is kept
	$(DEV) --profile extras down

check: ## Check the Compose files and scripts
	@for f in infra/scripts/*.sh; do bash -n $$f || exit 1; done
	@sh -n infra/compose/init-db.sh && sh -n apps/evidence/docker/index.sh && sh -n apps/evidence/docker/serve.sh
	@$(DEV) --profile extras config -q
	@if [ -f $(ENV) ]; then $(DC) --profile tools config -q; else echo "Skipped compose.yml: no $(ENV) yet"; fi
	@echo "Infrastructure files are valid."
