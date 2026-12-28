# Development

This guide covers local Stowge development on Windows, Linux, and macOS. For the system design, see [ARCHITECTURE.md](../ARCHITECTURE.md).

## Prerequisites

Local development requires:

- Python 3.11 or newer (the container uses Python 3.12)
- Node.js 24 LTS (24.15.0 or newer) and npm; `ui/.nvmrc` selects Node 24
- Git

Docker is optional and is only required for the container-based workflow.

## Windows

From the repository root, run:

```powershell
.\scripts\run.ps1
```

Or with Command Prompt:

```bat
scripts\run.cmd
```

PowerShell options:

- `-SkipInstall` skips Python dependency installation.
- `-SkipUiBuild` skips the UI build.
- `-Reload` runs Uvicorn with automatic reload.
- `-FreshSetup` removes the local `data/stowge.db` so first-run admin setup is shown again.

## Linux and macOS

From the repository root, run:

```bash
chmod +x ./scripts/run.sh
./scripts/run.sh
```

Options:

- `--skip-install` skips Python dependency installation.
- `--skip-ui-build` skips the UI build.
- `--reload` runs Uvicorn with automatic reload.
- `--fresh-setup` removes the local `data/stowge.db` so first-run admin setup is shown again.

## What the launchers do

The local launch scripts:

- create a default `.env` if one is missing
- generate the required local secret if it is missing, a placeholder, or too short
- create `api/.venv` if it is missing
- install API dependencies
- install and build the UI from `ui/` to `ui/dist/`
- start FastAPI at <http://localhost:18090>

## Frontend hot reload

Run the API and frontend separately when working on the UI:

```bash
# Terminal 1: API
./scripts/run.sh --skip-ui-build

# Terminal 2: frontend, with /api proxied to port 18090
cd ui
npm run dev
```

On Windows, use `.\scripts\run.ps1 -SkipUiBuild` in the first terminal. Open <http://localhost:5173/> for the Vite development server.

## Docker development

To build and run the current checkout in Docker:

```bash
docker compose up -d --build
```

Open <http://localhost:18090/>.

## Validation

Run API tests and linting from the repository root:

```bash
cd api
python -m pytest tests
ruff check --config ruff.toml
```

The tests use their own temporary database and assets folder, and stop if the assets
folder is anywhere else. Tests marked `isolated` are skipped unless
`STOWGE_ISOLATED_TESTS=1` is set. Set it only in CI, or in a container with no host
folders and no Docker socket.

To run the linting and all API tests, `isolated` ones included, in a sealed container
(needs Docker and Bash):

```bash
scripts/test-isolated.sh
```

Run UI checks from `ui/`:

```bash
npm run lint
npm run build
npm run test
npm run test:e2e
```

`npm run test` runs the component tests in a simulated browser. `npm run test:e2e`
runs the browser tests in `ui/e2e` with Playwright: they start the API on a
throwaway database, serve the built UI from `ui/dist` (so build first) and use the
app in Chromium. Install the browser once with `npx playwright install chromium`.

To test a running container instead, set `E2E_BASE_URL`, and `E2E_EMAIL` and
`E2E_PASSWORD` if it already has an account. Set `E2E_AI_HOST` to an address of your
machine that the container can reach. The tests create and delete data, so never
point them at an inventory you care about.

AI provider discovery tests must mock upstream HTTP responses. Tests must not call live provider APIs, require real API keys, or include submitted credentials in error assertions or captured output.

## Updating dependencies

Keep `api/requirements.txt` and `api/constraints.txt` aligned when updating the
backend. LiteLLM currently requires OpenAI below version 4 and
importlib-metadata below version 9. Pydantic also requires an exact matching
pydantic-core version; resolve and test these updates together.

For frontend updates, commit both `ui/package.json` and `ui/package-lock.json`.
Preserve the release-age policy and disabled install scripts in `ui/.npmrc`,
then verify a clean install with `npm ci --ignore-scripts` and run the UI
validation commands above.

## Generated API documentation

The external API schema is generated from code. Regenerate review and CI artifacts after changing that API:

```powershell
C:/dev/stowge/api/.venv/Scripts/python.exe scripts/generate_api_docs.py
```

Or with Python on `PATH`:

```bash
python scripts/generate_api_docs.py
```

The command updates:

- `docs/api/openapi.json`
- `docs/api/endpoints.md`

Pull request CI verifies that these files are current.

## UI conventions

Follow [ui/UI_CONVENTIONS.md](../ui/UI_CONVENTIONS.md) when changing frontend actions, colors, or button styles.