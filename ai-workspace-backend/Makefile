APP     := ai-workspace-backend
MAIN    := ./cmd/server
MIGRATE := ./cmd/migrate
BINARY  := bin/$(APP)
CONFIG  ?= config.yaml
MIGRATIONS ?= migrations
STEPS ?= 1
VERSION ?= 1

.PHONY: tidy run build swag mu md migrate-up migrate-down migrate-steps migrate-force migrate-version

tidy:
	go mod tidy

run:
	go run $(MAIN) -config $(CONFIG)

build:
	go build -o $(BINARY) $(MAIN)

swag:
	swag init -g cmd/server/main.go -o docs

mu: migrate-up

md: migrate-down

migrate-up:
	go run $(MIGRATE) -config $(CONFIG) -path $(MIGRATIONS) -action up

migrate-down:
	go run $(MIGRATE) -config $(CONFIG) -path $(MIGRATIONS) -action down

migrate-steps:
	go run $(MIGRATE) -config $(CONFIG) -path $(MIGRATIONS) -action steps -steps $(STEPS)

migrate-force:
	go run $(MIGRATE) -config $(CONFIG) -path $(MIGRATIONS) -action force -version $(VERSION)

migrate-version:
	go run $(MIGRATE) -config $(CONFIG) -path $(MIGRATIONS) -action version
