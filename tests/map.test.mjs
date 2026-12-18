import test from "node:test";
import assert from "node:assert/strict";
import { createMapView } from "../src/map.js";

function createLeafletStub() {
  const handlers = {};
  const map = {
    scale: 1,
    on(events, handler) {
      for (const event of events.split(" ")) handlers[event] = handler;
    },
    project(point) {
      return { x: point.lng * this.scale, y: point.lat * this.scale };
    },
    fitBounds() {},
    fire(event) {
      handlers[event]();
    },
  };
  const layers = new Set();
  const group = {
    addTo() { return this; },
    addLayer(layer) { layers.add(layer); },
    removeLayer(layer) { layers.delete(layer); },
    remove() { layers.clear(); },
  };

  function layer(kind, location) {
    return {
      kind,
      location,
      on(event, handler) { this[event] = handler; },
      getLatLng() { return this.location; },
      getBounds() { return this.location; },
      setIcon(icon) { this.icon = icon; },
      setZIndexOffset(value) { this.zIndex = value; },
      setStyle(style) { this.style = style; },
      bringToFront() {},
    };
  }

  function bounds(coordinates) {
    const points = coordinates.flat();
    const west = Math.min(...points.map((point) => point[0]));
    const east = Math.max(...points.map((point) => point[0]));
    const south = Math.min(...points.map((point) => point[1]));
    const north = Math.max(...points.map((point) => point[1]));
    return {
      getNorthWest: () => ({ lng: west, lat: north }),
      getSouthEast: () => ({ lng: east, lat: south }),
      getCenter: () => ({ lng: (west + east) / 2, lat: (north + south) / 2 }),
    };
  }

  globalThis.L = {
    map: () => map,
    tileLayer: () => ({ addTo() {} }),
    featureGroup: () => group,
    latLngBounds: () => ({ extend() {} }),
    geoJSON: (feature) => ({
      getLayers: () => [layer("polygon", bounds(feature.geometry.coordinates))],
    }),
    marker: (point) => layer("marker", point),
    divIcon: (options) => options,
    GeoJSON: { coordsToLatLng: ([lng, lat]) => ({ lng, lat }) },
    DomEvent: { stopPropagation() {} },
  };

  return { map, layers };
}

function rectangle(x, width, height) {
  return [[[x, 0], [x + width, 0], [x + width, height], [x, height], [x, 0]]];
}

test("switches each polygon piece at the 5 mm CSS threshold and preserves shared state", () => {
  const { map, layers } = createLeafletStub();
  const selections = [];
  let state = { visited: false, favorite: false };
  const view = createMapView({
    containerId: "map",
    center: [0, 0],
    zoom: 12,
    cartoApiKey: "",
    getParkState: () => state,
    onParkSelect: (park) => selections.push(park.id),
    onParkDeselect: () => selections.push(null),
  });
  const threshold = (5 * 96) / 25.4;
  view.setParks([
    {
      id: "shared",
      properties: { name: "Multipart park" },
      geometry: {
        type: "MultiPolygon",
        coordinates: [
          rectangle(0, threshold - 0.001, 1),
          rectangle(100, 1, threshold + 0.001),
        ],
      },
    },
    {
      id: "point",
      properties: { name: "Point park" },
      geometry: { type: "Point", coordinates: [200, 0] },
    },
  ]);

  const count = (kind) => [...layers].filter((item) => item.kind === kind).length;
  assert.equal(count("marker"), 2);
  assert.equal(count("polygon"), 1);
  const smallPiece = [...layers].find((item) => item.kind === "marker" && item.location.lng < 100);
  smallPiece.click({});
  assert.deepEqual(selections, ["shared"]);

  state = { visited: true, favorite: true };
  view.refreshStyles();
  assert.match(smallPiece.icon.html, /<path/);
  assert.equal([...layers].find((item) => item.kind === "polygon").style.weight, 3);

  map.scale = 2;
  map.fire("zoomend");
  assert.equal(count("polygon"), 2);
  assert.equal(count("marker"), 1);
  assert.ok([...layers].filter((item) => item.kind === "polygon").every((item) => item.style.weight === 3));
  [...layers].find((item) => item.kind === "polygon").click({});
  assert.deepEqual(selections, ["shared", "shared"]);

  map.scale = 1;
  map.fire("resize");
  assert.equal(count("marker"), 2);
  assert.equal(count("polygon"), 1);
  assert.match([...layers].find((item) => item.kind === "marker" && item.location.lng < 100).icon.html, /<path/);
  delete globalThis.L;
});

test("visited non-favorite points are less opaque, including when dimmed", () => {
  const { layers } = createLeafletStub();
  const states = {
    visited: { visited: true, favorite: false },
    unvisited: { visited: false, favorite: false },
    selected: { visited: false, favorite: false },
    favorite: { visited: true, favorite: true },
  };
  const view = createMapView({
    containerId: "map",
    center: [0, 0],
    zoom: 12,
    cartoApiKey: "",
    getParkState: (id) => states[id],
    onParkSelect() {},
    onParkDeselect() {},
  });
  view.setParks(Object.keys(states).map((id, index) => ({
    id,
    properties: { name: id },
    geometry: { type: "Point", coordinates: [index, 0] },
  })));

  const markers = [...layers];
  const fillOpacity = (marker) => Number(marker.icon.html.match(/fill-opacity="([^"]+)"/)[1]);
  assert.ok(fillOpacity(markers[0]) < fillOpacity(markers[1]));
  assert.match(markers[3].icon.html, /<path/);

  markers[2].click({});
  assert.ok(fillOpacity(markers[0]) < fillOpacity(markers[1]));
  assert.match(markers[3].icon.html, /<path/);
  delete globalThis.L;
});
