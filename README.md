# Vancouver Parks Tracker

Static website for mapping City of Vancouver parks (from pre-converted GeoJSON) and tracking:
- visited parks
- favorite parks
- notes per park

User data is stored locally in the browser with `localStorage`. No backend is required.

## Run locally

Use any static file server. Example with Python:

```bash
python -m http.server 8080
```

Then open `http://localhost:8080`.

## Local CARTO API key

For local map tiles, copy `config.local.example.json` to `config.local.json` and set `cartoApiKey` to your key restricted to `localhost`. The local config file is gitignored. The key is sent to the browser, so do not use an unrestricted key here.

## VS Code workspace setup

This workspace includes VS Code task and launch configuration files in `.vscode/`.

- Task: `Run local server (Python 8080)`
- Launch: `Open app in Chrome (localhost:8080)`

Quick start in VS Code:

1. Run the task `Run local server (Python 8080)`.
2. Start the launch profile `Open app in Chrome (localhost:8080)`.

If Python is not available, use the Live Server extension recommendation in `.vscode/extensions.json`.

## Data setup (shapefile to GeoJSON)

Pre-convert your shapefile before deployment.

Example with GDAL:

```bash
ogr2ogr -f GeoJSON data/parks.geojson /path/to/parks.shp -lco RFC7946=YES -lco COORDINATE_PRECISION=5
```

Expected properties per feature:
- `parkId` (preferred stable ID), or one of `PARK_ID`, `OBJECTID`, `id`
- `name` (preferred display name), or one of `PARK_NAME`, `PARK`, `park_name`

If no source ID exists, the app generates a deterministic fallback from name and index.

**Geometry requirement:** each feature must be a `Point`, `Polygon`, or `MultiPolygon`. Point features render as markers. Each polygon piece renders as a marker until its on-screen bounding box is at least 5 mm (approximately 19 CSS pixels) wide or tall; then it renders as a filled area. Favourite parks show one heart on their largest polygon piece. Pieces of the same park share tracker details. Physical size varies by screen and browser settings. A dataset can mix these geometry types.

## Deploy

Deploy as static files on GitHub Pages, Netlify, or similar.

Security headers for clickjacking/CSP are included in `_headers` for hosts that support it (for example Netlify).
If your host does not support custom response headers, configure equivalent settings in your reverse proxy/CDN.

Leaflet is self-hosted from `vendor/leaflet/` and fonts are served from local system font stacks to reduce third-party trust dependencies.
Basemap tiles are still requested from CARTO/OpenStreetMap endpoints.

## Notes

- Basemap uses grayscale CARTO Positron tiles (OpenStreetMap data).
- Keep GeoJSON size small for better mobile performance.
- localStorage data is per browser/device and does not sync automatically.
