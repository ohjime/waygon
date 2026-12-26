# One entry point for the monorepo. Keep the Docker context local to Make.
ifeq ($(strip $(DOCKER_CONTEXT)$(DOCKER_HOST)),)
ifneq ($(wildcard $(HOME)/.colima/evertransit/colima.yaml),)
export DOCKER_CONTEXT := colima-evertransit
endif
endif

DC := sh bin/compose.sh
.PHONY: server dispatcher lint lint-server lint-dispatcher test test-server test-dispatcher check docker-build docker-up docker-down \
        docker-restart docker-logs docker-ps build up start stop stats

server:
ifeq ($(run),clean)
	rm -rf tmp/dispatcher-dist
else ifdef run
	cd src/server && $(run)
else
	@$(MAKE) docker-up
endif

dispatcher:
	sh bin/vite.sh build

lint: lint-server lint-dispatcher

lint-server:
	cd src/server && go test -buildvcs=false -count=1 ./test/boundaries_test.go

lint-dispatcher:
	sh bin/vite.sh lint

test: test-server test-dispatcher

test-server:
	cd src/server && test -z "$$(gofmt -l src test)" && go vet -buildvcs=false ./... && go test -buildvcs=false -race -count=1 ./...

test-dispatcher:
	sh bin/vite.sh test

check: docker-build
	sh test/auth/run.sh

docker-build: lint-server dispatcher
	sh bin/build.sh

docker-up: docker-build
	@docker volume create evertransit-demo-data >/dev/null
	$(DC) up -d
	@python3 -B bin/provision.py evertransit-demo
	@printf 'Open http://%s/\n' "$$($(DC) port server 8090)"

docker-down:
	$(DC) down

docker-restart:
	$(DC) restart

docker-logs:
	$(DC) logs --tail=100 -f server

docker-ps:
	$(DC) ps

# Keep the original local shortcuts usable at the root.
build: docker-build
up: docker-up
start:
	$(DC) start
stop:
	$(DC) stop
stats:
	docker stats --no-stream evertransit-demo
	docker inspect --format 'Memory limit {{.HostConfig.Memory}} bytes · memory + swap {{.HostConfig.MemorySwap}} bytes' evertransit-demo
