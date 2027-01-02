# One entry point for the monorepo. Keep the Docker context local to Make.
ifeq ($(strip $(DOCKER_CONTEXT)$(DOCKER_HOST)),)
ifneq ($(wildcard $(HOME)/.colima/evertransit/colima.yaml),)
export DOCKER_CONTEXT := colima-evertransit
endif
endif

# Non-interactive SSH commands can skip the developer's login profile.
# Respect any toolchain already selected in the caller's PATH.
ifeq ($(shell command -v go 2>/dev/null),)
ifneq ($(wildcard $(HOME)/.local/bin/go),)
export PATH := $(HOME)/.local/bin:$(PATH)
endif
endif
ifeq ($(shell command -v node 2>/dev/null),)
NVM_DIR ?= $(HOME)/.nvm
ifneq ($(wildcard $(NVM_DIR)/nvm.sh),)
DEFAULT_NODE := $(shell export NVM_DIR="$(NVM_DIR)"; . "$$NVM_DIR/nvm.sh" --no-use && nvm which default 2>/dev/null)
ifneq ($(wildcard $(DEFAULT_NODE)),)
export PATH := $(dir $(DEFAULT_NODE)):$(PATH)
endif
endif
endif

DC := sh bin/compose.sh
.PHONY: provision-member keycloak keycloak-build keycloak-stop keycloak-logs test-keycloak
.PHONY: driver driver-login driver-deps lint-driver test-driver bundle-driver generate check-generated server dispatch lint lint-server lint-dispatch test test-server test-dispatch check docker-build docker-up docker-down \
        docker-restart docker-logs docker-ps docker-env docker-db docker-shell docker-migrate build up start stop stats dispatch-dev demo-ready

server:
ifeq ($(run),clean)
	rm -rf tmp/dispatch-dist
else ifdef run
	cd src/server && $(run)
else
	@$(MAKE) docker-up
endif

ifeq ($(run),dev)
dispatch: dispatch-dev
else
dispatch:
	sh bin/vite.sh build
endif

# Only the live Vite workflow reads source files directly in this checkout.
dispatch-dev: demo-ready
	@set -e; port=$$($(DC) port server 8090); cd src/dispatch; \
		if [ ! -x node_modules/.bin/vite ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then npm ci --ignore-scripts --no-audit --no-fund || exit 1; fi; \
		WAYGON_LOCAL_PORT=$${port##*:} npm run dev

demo-ready: docker-env
	@if ! $(DC) ps --status running --services | grep -qx server; then $(MAKE) docker-up; fi

driver-deps:
	@cd src/driver && if [ ! -x node_modules/.bin/expo ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then npm ci --no-fund --no-audit; fi

driver-login: driver-deps
	@cd src/driver && node_modules/.bin/expo login --browser

MODE ?= mock
driver: driver-deps
	@case "$(MODE)" in mock|production) ;; local) $(MAKE) demo-ready ;; *) echo 'Use MODE=mock, local or production'; exit 2 ;; esac
	@cd src/driver && if ! node_modules/.bin/expo whoami >/dev/null 2>&1; then \
		printf '%s\n' 'Could not confirm Expo CLI sign-in. For iPhone, run make driver-login from the repo root in a second terminal.' >&2; \
	fi
	@printf '%s\n' 'Before scanning on iPhone, sign in to Expo Go with the same Expo account as this Mac.'
	@port=$$(sed -n 's/^PORT=//p' env/.env 2>/dev/null); cd src/driver && EXPO_PUBLIC_WAYGON_MODE=$(MODE) WAYGON_LOCAL_PORT=$${port:-8190} npm start

lint-driver: driver-deps
	cd src/driver && npm run lint && npm run typecheck

test-driver: driver-deps
	cd src/driver && npm test

bundle-driver: driver-deps
	cd src/driver && npm run bundle:ios

generate:
	sh bin/generate.sh write

check-generated:
	sh bin/generate.sh check

lint: check-generated lint-server lint-dispatch lint-driver

lint-server:
	cd src/server && go test -buildvcs=false -count=1 ./test/boundaries_test.go

lint-dispatch:
	sh bin/vite.sh lint

test: check-generated test-setup test-server test-dispatch test-driver

# These are release artifacts. Never build or install tools on an operator's machine.
SETUP_BIN = bin/setup-$(shell uname -s | tr '[:upper:]' '[:lower:]')-$(shell uname -m)
SETUP_ARGS = $(if $(ONLY),--only "$$ONLY") $(if $(filter 1,$(FROM_ENV)),--from-env) \
	$(if $(filter 1,$(REPLACE)),--replace) $(if $(filter 1,$(PROVISION)),--provision)

.PHONY: setup setup-check setup-reset require-setup-binary setup-verify setup-dev test-setup
require-setup-binary:
	@sh bin/verify-setup.sh "$(SETUP_BIN)"

setup-verify:
	@sh bin/verify-setup.sh
	@echo "Both setup executables match the source."

setup: require-setup-binary
	@"$(SETUP_BIN)" setup $(SETUP_ARGS)

setup-dev:
	@sh bin/setup-dev.sh $(SETUP_ARGS)

setup-check: require-setup-binary
	@"$(SETUP_BIN)" check $(if $(ONLY),--only "$$ONLY")

setup-reset: require-setup-binary
	@"$(SETUP_BIN)" reset $(if $(filter 1,$(PREVIEW)),--preview)

.PHONY: migrate-providers migrate-config
migrate-providers migrate-config:
	@python3 -B bin/migrate_config.py $(if $(filter migrate-providers,$@),providers,"$$GROUP") \
		$(if $(filter 1,$(APPLY)),--apply) $(if $(filter 1,$(ROLLBACK)),--rollback) \
		$(if $(filter 1,$(VERIFY)),--verify)

test-setup:
	@python3 -B -m unittest discover -s test/setup

.PHONY: backup backup-live backup-verify backup-check restore backup-help test-backup
backup backup-live:
	@python3 -B bin/backup.py backup $(if $(filter backup-live,$@),--ssh)

backup-check restore:
	@python3 -B bin/backup.py $(patsubst backup-%,%,$@) $(if $(filter 1,$(SSH)),--ssh)

backup-verify backup-help:
	@python3 -B bin/backup.py $(patsubst backup-%,%,$@)

test-backup:
	@python3 -B -m unittest discover -s test/backup -v

test-server: docker-db
	cd src/server && test -z "$$(gofmt -l src test)" && go vet -buildvcs=false ./...
	sh bin/test-server.sh

test-dispatch:
	sh bin/vite.sh test

check: docker-build
	sh test/auth/run.sh

.PHONY: preview
preview: server
	@PORT=$$(sed -n 's/^PORT=//p' env/.env) KEYCLOAK_PORT=$$(sed -n 's/^KEYCLOAK_PORT=//p' env/.env.keycloak) \
		WAYGON_CREDENTIAL_DIR="$$PWD/env/accounts/local/$$(sed -n 's/^WAYGON_LOCAL_PROJECT=//p' env/.env)" \
		PREVIEW_DIR="$$PWD/output/png" sh bin/vite.sh browser

docker-env:
	@python3 -B bin/setup_env.py
	@mkdir -p env/map

.PHONY: postal-stage
postal-stage:
	sh bin/postal-stage.sh

.PHONY: postal-index
postal-index:
	uv run --no-project --with pyshp==2.3.1 --with shapely==2.1.2 python bin/postal.py

# Keycloak and Go use separate databases in the same cluster.
keycloak-build: docker-db
	docker build --target provision -t waygon-identity-db:local docker/keycloak
	docker build -t waygon-keycloak:local docker/keycloak

keycloak: keycloak-build
	$(DC) up -d --wait --wait-timeout 180 keycloak
	@python3 -B docker/keycloak/provision.py
	@printf 'Open http://%s/admin/ (local admin in env/.env.keycloak)\n' "$$($(DC) port keycloak 8080)"

provision-member:
	@python3 -B docker/keycloak/provision.py --member

keycloak-stop:
	$(DC) stop keycloak

keycloak-logs:
	$(DC) logs --tail=80 -f keycloak

test-keycloak: keycloak-build
	sh test/keycloak/run.sh

docker-db: docker-env
	docker build -t waygon-postgis:16 docker/db

docker-shell:
	$(DC) exec db sh -c 'exec psql -U wagon -d "$$POSTGRES_DB"'

docker-migrate: docker-env
	$(DC) run --rm release

docker-build: lint-server check-generated keycloak-build
	VITE_EXAMPLES=true sh bin/vite.sh build
	sh bin/build.sh

docker-up: docker-build
	$(DC) up -d --wait --wait-timeout 240 --no-build
	@python3 -B docker/keycloak/provision.py
	@printf 'Open http://%s/\n' "$$($(DC) port server 8090)"

docker-down:
	$(DC) down

docker-restart:
	$(DC) restart server

docker-logs:
	$(DC) logs --tail=100 -f server

docker-ps:
	$(DC) ps

# Keep the original local shortcuts usable at the root.
build: docker-build
up: docker-up
start:
	$(DC) up -d --no-build
stop:
	$(DC) stop
stats:
	@ids=$$($(DC) ps -q db server keycloak) && \
		if [ -n "$$ids" ]; then \
			docker stats --no-stream $$ids && \
			docker inspect --format '{{.Name}} memory limit {{.HostConfig.Memory}} bytes' $$ids; \
		fi

# After a push, this works here, on master, and in the production checkout.
.PHONY: deploy docker-deploy
deploy: docker-deploy
docker-deploy:
	@sh bin/deploy.sh

.PHONY: provider-status maps-on maps-off
provider-status:
	@sh bin/services.sh status

maps-on maps-off:
	@sh bin/services.sh $@


.PHONY: driver-apk driver-verify driver-publish
driver-apk: check-generated test-driver
	python3 -B bin/android.py build

driver-verify:
	python3 -B bin/android.py verify

driver-publish:
	python3 -B bin/android.py publish
