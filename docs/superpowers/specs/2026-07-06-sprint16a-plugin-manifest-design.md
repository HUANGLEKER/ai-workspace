# Sprint 16A Plugin Manifest Design

## Goal

Turn the existing Tool Center into the first step of a plugin platform by allowing users to import a plugin manifest and automatically generate private HTTP tools from it.

## Scope

Sprint 16A only covers Plugin Manifest import and generated Tool records. Webhook delivery, external trigger endpoints, OpenAPI export, and SDK generation remain for 16B/16C.

## Backend Design

- Add a private `plugin` table owned by `create_by`.
- Store the raw manifest JSON, plugin `name`, `version`, `description`, and status.
- Add `PluginService.ImportManifest(userID, manifest)`:
  - Validate `name`, `version`, and at least one HTTP tool.
  - Persist the plugin.
  - Convert each manifest tool into a `tool` row owned by the same user.
  - Generated tool names use `<plugin-name>.<tool-name>` to avoid collisions.
  - Tool config stores method, headers, params, auth, plugin metadata, and original tool spec.
- Add authenticated endpoints:
  - `GET /api/plugin/list`
  - `GET /api/plugin/:id`
  - `POST /api/plugin/import`
  - `DELETE /api/plugin/:id`

## Frontend Design

- Add `api/plugin.ts`.
- Add a Plugin page under the existing resource/tool area.
- The first UI is operational rather than marketing-style:
  - plugin table
  - JSON manifest import modal/textarea
  - generated tool count
  - delete action
- Keep generated tools visible in the existing Tool Center because agents already load tools from there.

## Data Flow

```text
User imports manifest
  -> Go validates manifest
  -> Go saves plugin
  -> Go creates private tool rows
  -> Agent can reference generated tool names
```

## Testing

- Backend service tests:
  - valid manifest creates a plugin and generated tools
  - invalid manifest is rejected
  - generated tool config preserves method/auth/original tool spec
- Frontend tests:
  - API wrapper exposes import/list/delete paths
  - route/menu type checks via `vue-tsc`

## Documentation

Update root and subproject README/CLAUDE/AGENTS docs to mark Sprint 16A as complete and describe Plugin Manifest import.
