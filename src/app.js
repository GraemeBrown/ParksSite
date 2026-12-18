import { createParkStorage, MAX_NOTE_LENGTH } from "./storage.js";
import { createMapView } from "./map.js";
import { createDetailsUI } from "./ui.js";

if (window.self !== window.top) {
  document.body.innerHTML = "";
  document.body.style.background = "#fff";
  throw new Error("Blocked rendering inside an iframe.");
}

const VANCOUVER_CENTER = [49.2827, -123.1207];
const DATA_URL = "./data/parks.geojson";
const SUPPORTED_GEOMETRIES = new Set(["Point", "Polygon", "MultiPolygon"]);

const storage = createParkStorage();
const ui = createDetailsUI({
  maxNoteLength: MAX_NOTE_LENGTH,
  onVisitedChange: handleVisitedChange,
  onFavoriteChange: handleFavoriteChange,
  onNoteChange: handleNoteChange,
});

let mapView;
const clearStorageButton = document.getElementById("clear-storage-btn");
let selectedPark = null;

void initialize();

async function initialize() {
  try {
    const config = await loadLocalConfig();
    mapView = createMapView({
      containerId: "map",
      center: VANCOUVER_CENTER,
      zoom: 12,
      cartoApiKey: config.cartoApiKey,
      getParkState: (parkId) => storage.getParkState(parkId),
      onParkSelect: handleParkSelect,
      onParkDeselect: handleParkDeselect,
    });

    clearStorageButton?.addEventListener("click", handleClearStorage);
    await loadParks();
  } catch (error) {
    ui.setMessage("Unable to load local configuration. Check config.local.json.");
    console.error(error);
  }
}

async function loadLocalConfig() {
  const response = await fetch("./config.local.json");
  if (response.status === 404) {
    return { cartoApiKey: "" };
  }
  if (!response.ok) {
    throw new Error(`Failed to load local configuration: ${response.status}`);
  }

  const config = await response.json();
  if (!config || typeof config.cartoApiKey !== "string") {
    throw new Error("config.local.json must contain a string cartoApiKey.");
  }

  return { cartoApiKey: config.cartoApiKey.trim() };
}

async function loadParks() {
  try {
    const response = await fetch(DATA_URL);
    if (!response.ok) {
      throw new Error(`Failed to load data: ${response.status}`);
    }

    const geojson = await response.json();
    const normalized = normalizeFeatureCollection(geojson);

    const unsupportedGeometries = normalized.features.filter(
      (feature) => !SUPPORTED_GEOMETRIES.has(feature.geometry.type),
    );
    if (unsupportedGeometries.length > 0) {
      const types = [
        ...new Set(unsupportedGeometries.map((feature) => feature.geometry.type)),
      ].join(", ");
      throw new Error(
        `Park geometries must be Point, Polygon, or MultiPolygon, but found: ${types}.`,
      );
    }

    mapView.setParks(normalized.features);

    ui.setMessage(
      normalized.features.length > 0
        ? ""
        : "No parks found in data file. Replace data/parks.geojson with your Vancouver dataset.",
    );
  } catch (error) {
    ui.setMessage(
      "Unable to load parks data. Check that data/parks.geojson exists and is valid GeoJSON.",
    );
    console.error(error);
  }
}

function handleParkSelect(park) {
  selectedPark = park;
  const state = storage.getParkState(park.id);
  ui.setSelectedPark({ park, state });
}

function handleParkDeselect() {
  selectedPark = null;
  ui.clearSelectedPark();
}

function handleVisitedChange(value) {
  if (!selectedPark) {
    return;
  }

  const nextState = storage.updatePark(selectedPark.id, { visited: value });
  ui.setSelectedPark({ park: selectedPark, state: nextState });
  mapView.refreshStyles();
}

function handleFavoriteChange(value) {
  if (!selectedPark) {
    return;
  }

  const nextState = storage.updatePark(selectedPark.id, { favorite: value });
  ui.setSelectedPark({ park: selectedPark, state: nextState });
  mapView.refreshStyles();
}

function handleNoteChange(note) {
  if (!selectedPark) {
    return;
  }

  storage.updatePark(selectedPark.id, { note });
  ui.flashSaved();
}

function handleClearStorage() {
  const confirmed = window.confirm(
    "Clear all saved park data (visited, favourite, and notes) from this browser? This cannot be undone.",
  );
  if (!confirmed) {
    return;
  }

  storage.clearAll();
  mapView.refreshStyles();

  if (selectedPark) {
    ui.setSelectedPark({
      park: selectedPark,
      state: storage.getParkState(selectedPark.id),
    });
  }

  ui.setMessage("Saved park data has been cleared.");
}

function normalizeFeatureCollection(geojson) {
  if (!geojson || geojson.type !== "FeatureCollection" || !Array.isArray(geojson.features)) {
    throw new Error("Data must be a GeoJSON FeatureCollection.");
  }

  const usedIds = new Set();
  const features = geojson.features
    .map((feature, index) => normalizeFeature(feature, index))
    .filter(Boolean)
    .map((feature) => {
      if (usedIds.has(feature.id)) {
        throw new Error(`Duplicate park id detected: ${feature.id}`);
      }
      usedIds.add(feature.id);
      return feature;
    });

  return { type: "FeatureCollection", features };
}

function normalizeFeature(feature, index) {
  if (!feature || feature.type !== "Feature" || !feature.geometry) {
    return null;
  }

  const props = feature.properties ?? {};
  const name =
    toNonEmptyString(props.name) ||
    toNonEmptyString(props.PARK_NAME) ||
    toNonEmptyString(props.PARK) ||
    toNonEmptyString(props.park_name) ||
    `Park ${index + 1}`;

  const sourceId =
    toNonEmptyString(props.parkId) ||
    toNonEmptyString(props.PARK_ID) ||
    toNonEmptyString(props.OBJECTID) ||
    toNonEmptyString(props.id);

  const stableId = sourceId ? `park-${sourceId}` : `park-${slugify(name)}-${index}`;

  return {
    type: "Feature",
    geometry: feature.geometry,
    properties: { ...props, name },
    id: stableId,
  };
}

function toNonEmptyString(value) {
  if (value === null || value === undefined) {
    return "";
  }
  const text = String(value).trim();
  return text.length > 0 ? text : "";
}

function slugify(value) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 42);
}
