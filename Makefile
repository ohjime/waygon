# One entry point for the monorepo. Keep the Docker context local to Make.
ifeq ($(strip $(DOCKER_CONTEXT)$(DOCKER_HOST)),)
ifneq ($(wildcard $(HOME)/.colima/evertransit/colima.yaml),)
export DOCKER_CONTEXT := colima-evertransit
endif
endif

DC := sh bin/compose.sh
.PHONY: keycloak keycloak-build keycloak-stop keycloak-logs test-keycloak
.PHONY: package-staging test-staging
.PHONY: driver driver-login driver-deps lint-driver test-driver bundle-driver generate check-generated server dispatcher lint lint-server lint-dispatcher test test-server test-dispatcher check docker-build docker-up docker-down \
        docker-restart docker-logs docker-ps docker-env docker-db docker-shell docker-migrate build up start stop stats dispatcher-dev demo-ready

server:
ifeq ($(run),clean)
	rm -rf tmp/dispatcher-dist
else ifdef run
	cd src/server && $(run)
else
	@$(MAKE) docker-up
endif

ifeq ($(run),dev)
dispatcher: dispatcher-dev
else
dispatcher:
	sh bin/vite.sh build
endif

# Only the live Vite workflow reads source files directly in this checkout.
dispatcher-dev: demo-ready
	@set -e; port=$$($(DC) port server 8090); cd src/dispatcher; \
		if [ ! -x node_modules/.bin/vite ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then npm ci --ignore-scripts --no-audit --no-fund || exit 1; fi; \
		OPEN_WAGON_DEMO_PORT=$${port##*:} npm run dev

demo-ready: docker-env
	@if [ "$$(docker inspect -f '{{.State.Running}}' evertransit-demo 2>/dev/null)" != true ]; then $(MAKE) docker-up; fi

driver-deps:
	@cd src/driver && if [ ! -x node_modules/.bin/expo ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then npm ci --no-fund --no-audit; fi

driver-login: driver-deps
	@cd src/driver && node_modules/.bin/expo login --browser

driver: driver-deps demo-ready
	@cd src/driver && if ! node_modules/.bin/expo whoami >/dev/null 2>&1; then \
		printf '%s\n' 'Could not confirm Expo CLI sign-in. For iPhone, run make driver-login from the repo root in a second terminal.' >&2; \
	fi
	@printf '%s\n' 'Before scanning on iPhone, sign in to Expo Go with the same Expo account as this Mac.'
	@port=$$($(DC) port server 8090) && cd src/driver && OPEN_WAGON_DEMO_PORT=$${port##*:} npm start

lint-driver: driver-deps demo-ready
	cd src/driver && npm run lint && npm run typecheck

test-driver: driver-deps demo-ready
	cd src/driver && npm test

bundle-driver: driver-deps demo-ready
	cd src/driver && npm run bundle:ios

generate:
	sh bin/generate.sh write

check-generated:
	sh bin/generate.sh check

lint: check-generated lint-server lint-dispatcher lint-driver

lint-server:
	cd src/server && go test -buildvcs=false -count=1 ./test/boundaries_test.go

lint-dispatcher:
	sh bin/vite.sh lint

test: check-generated test-server test-dispatcher test-driver

test-server: docker-db
	cd src/server && test -z "$$(gofmt -l src test)" && go vet -buildvcs=false ./...
	sh bin/test-server.sh

test-dispatcher:
	sh bin/vite.sh test

check: docker-build
	sh test/auth/run.sh

package-staging: check-generated lint-server
	sh bin/vite.sh build
	python3 -B bin/package_staging.py

test-staging:
	sh test/staging/run.sh

docker-env:
	@python3 -B bin/setup_env.py

# Identity is optional. Only request its own dependencies, never rebuild the apps.
keycloak-build: docker-db
	docker build --target provision -t open-wagon-identity-db:local src/keycloak
	docker build -t open-wagon-keycloak:local src/keycloak

keycloak: keycloak-build
	@python3 -B bin/setup_env.py --keycloak
	OPEN_WAGON_KEYCLOAK=1 $(DC) up -d --wait --wait-timeout 180 keycloak
	@printf 'Open http://%s/admin/ (local admin in env/.env.keycloak)\n' "$$($(DC) port keycloak 8080)"

keycloak-stop:
	$(DC) stop keycloak

keycloak-logs:
	$(DC) logs --tail=80 -f keycloak

test-keycloak: keycloak-build
	sh test/keycloak/run.sh

docker-db: docker-env
	docker build -t open-wagon-postgis:16 docker/db

docker-shell:
	$(DC) exec db sh -c 'exec psql -U wagon -d "$$POSTGRES_DB"'

docker-migrate: docker-env
	$(DC) run --rm release

docker-build: lint-server check-generated docker-db
	sh bin/vite.sh build
	sh bin/build.sh

docker-up: docker-build
	$(DC) up -d --no-build
	@python3 -B bin/provision.py evertransit-demo
	@printf 'Open http://%s/\n' "$$($(DC) port server 8090)"

docker-down:
	$(DC) --profile keycloak down

docker-restart:
	$(DC) restart server

docker-logs:
	$(DC) logs --tail=100 -f server

docker-ps:
	$(DC) --profile keycloak ps

# Keep the original local shortcuts usable at the root.
build: docker-build
up: docker-up
start:
	$(DC) up -d --no-build
stop:
	$(DC) --profile keycloak stop
stats:
	@ids=$$($(DC) --profile keycloak ps -q db server keycloak) && \
		if [ -n "$$ids" ]; then \
			docker stats --no-stream $$ids && \
			docker inspect --format '{{.Name}} memory limit {{.HostConfig.Memory}} bytes' $$ids; \
		fi
