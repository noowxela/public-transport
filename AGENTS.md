# public-transport agent notes

Vite + React + CesiumJS 3D map of the MRT Kajang Line, served under `/public-transport/`. Never commit, print or paste a Cesium ion token; it belongs in `.env.local` or the `CESIUM_ION_TOKEN` repository secret.

Before claiming a UI or scene change is done, prove it with `.cursor/skills/verify-public-transport/SKILL.md` (launch on port 4612, doctor, drive a mapped feature, keep evidence in `/tmp/verify-public-transport-evidence/`, cleanup). Without an ion token the map is flat; say so when reporting.

| Rule | Enforced by |
| --- | --- |
| Never commit `.env*` (except `.env.example`), a Cesium ion token or other credentials | `npm run check:repo` (`scripts/check-repo.mjs`), run in CI |
| Do not commit generated coverage output (`coverage/`) | removed from git and ignored; `npm run check:repo`, run in CI |
| `public/data/lines/*/line.json` is rebuilt from the committed GTFS zip (`npm run data`) whenever the zip changes | `npm run check:repo` compares the recorded sha256, run in CI |
| Unit tests pass | `npm test` (vitest), run in CI |
| Types check and the production build succeeds | `npm run build`, run in CI |
