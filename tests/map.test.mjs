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
  const polygon = [...layers].find((item) => item.kind === "polygon");
  const normalOutline = polygon.style.color;

  state = { visited: true, favorite: true };
  view.refreshStyles();
  assert.match(smallPiece.icon.html, /<circle/);
  assert.equal(polygon.style.color, normalOutline);
  assert.equal(polygon.style.weight, 3);
  assert.equal(count("marker"), 3);
  const largeHeart = [...layers].find((item) => item.kind === "marker" && item.location.lng > 100 && item.location.lng < 200);
  assert.match(largeHeart.icon.html, /<path/);
  largeHeart.click({});
  assert.deepEqual(selections, ["shared", "shared"]);

  map.scale = 2;
  map.fire("zoomend");
  assert.equal(count("polygon"), 2);
  assert.equal(count("marker"), 2);
  assert.ok([...layers].filter((item) => item.kind === "marker").every((item) => /<path/.test(item.icon.html)));
  assert.ok([...layers].filter((item) => item.kind === "polygon").every((item) => item.style.weight === 3));
  [...layers].find((item) => item.kind === "polygon").click({});
  assert.deepEqual(selections, ["shared", "shared", "shared"]);

  map.scale = 1;
  map.fire("resize");
  assert.equal(count("marker"), 3);
  assert.equal(count("polygon"), 1);
  assert.match([...layers].find((item) => item.kind === "marker" && item.location.lng < 100).icon.html, /<circle/);

  state = { visited: true, favorite: false };
  view.refreshStyles();
  assert.equal(count("marker"), 2);
  assert.equal(count("polygon"), 1);
  delete globalThis.L;
});

test("places a favourite polygon heart inside the polygon and outside its holes", () => {
  const { layers } = createLeafletStub();
  const view = createMapView({
    containerId: "map",
    center: [0, 0],
    zoom: 12,
    cartoApiKey: "",
    getParkState: () => ({ visited: true, favorite: true }),
    onParkSelect() {},
    onParkDeselect() {},
  });
  view.setParks([{
    id: "hole",
    properties: { name: "Park with a hole" },
    geometry: {
      type: "Polygon",
      coordinates: [rectangle(0, 40, 40)[0], rectangle(10, 20, 40)[0].map(([x, y]) => [x, y * 0.5 + 10])],
    },
  }]);

  const marker = [...layers].find((item) => item.kind === "marker");
  assert.match(marker.icon.html, /<path/);
  assert.ok(marker.location.lng > 0 && marker.location.lng < 40);
  assert.ok(marker.location.lat > 0 && marker.location.lat < 40);
  assert.ok(marker.location.lng < 10 || marker.location.lng > 30 ||
    marker.location.lat < 10 || marker.location.lat > 30);
  delete globalThis.L;
});

test("shows one heart on the largest net-area multi-polygon piece at every zoom", () => {
  const { map, layers } = createLeafletStub();
  let favorite = true;
  const view = createMapView({
    containerId: "map",
    center: [0, 0],
    zoom: 12,
    cartoApiKey: "",
    getParkState: () => ({ visited: true, favorite }),
    onParkSelect() {},
    onParkDeselect() {},
  });
  view.setParks([{
    id: "multipart",
    properties: { name: "Multipart park" },
    geometry: {
      type: "MultiPolygon",
      coordinates: [
        [rectangle(0, 12, 12)[0], rectangle(1, 10, 10)[0].map(([x, y]) => [x, y + 1])],
        rectangle(30, 8, 8),
      ],
    },
  }]);

  const hearts = () => [...layers].filter((layer) => layer.kind === "marker" && /<path/.test(layer.icon.html));
  assert.equal(hearts().length, 1);
  assert.ok(hearts()[0].location.lng > 30);
  assert.equal([...layers].filter((layer) => layer.kind === "marker").length, 2);

  map.scale = 4;
  map.fire("zoomend");
  assert.equal([...layers].filter((layer) => layer.kind === "polygon").length, 2);
  assert.equal(hearts().length, 1);
  assert.ok(hearts()[0].location.lng > 30);

  favorite = false;
  view.refreshStyles();
  assert.equal(hearts().length, 0);
  favorite = true;
  view.refreshStyles();
  assert.equal(hearts().length, 1);
  map.scale = 1;
  map.fire("zoomend");
  assert.equal(hearts().length, 1);
  assert.ok(hearts()[0].location.lng > 30);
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
