const MIN_POLYGON_SIZE = (5 * 96) / 25.4;

function polygonArea(coordinates) {
  // Approximate local ground area, subtracting holes from the outer ring.
  return coordinates.reduce((area, ring, index) => {
    const [originX, originY] = ring[0];
    let twiceArea = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      twiceArea += (ring[j][0] - originX) * (ring[i][1] - originY) -
        (ring[i][0] - originX) * (ring[j][1] - originY);
    }
    const ringArea = Math.abs(twiceArea) * Math.cos(originY * Math.PI / 180);
    return index === 0 ? ringArea : area - ringArea;
  }, 0);
}

function polygonInteriorPoint(coordinates) {
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const ring of coordinates) {
    for (const [, lat] of ring) {
      minLat = Math.min(minLat, lat);
      maxLat = Math.max(maxLat, lat);
    }
  }
  const center = (minLat + maxLat) / 2;
  let lower = minLat;
  let upper = maxLat;
  for (const ring of coordinates) {
    for (const [, lat] of ring) {
      if (lat <= center) lower = Math.max(lower, lat);
      else upper = Math.min(upper, lat);
    }
  }
  // A scanline between vertex latitudes avoids intersecting polygon vertices.
  const lat = (lower + upper) / 2;
  const intersections = [];

  for (const ring of coordinates) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [x1, y1] = ring[j];
      const [x2, y2] = ring[i];
      if ((y1 > lat) !== (y2 > lat)) {
        intersections.push(x1 + ((lat - y1) * (x2 - x1)) / (y2 - y1));
      }
    }
  }

  intersections.sort((a, b) => a - b);
  let west = intersections[0];
  let east = intersections[1];
  for (let i = 2; i < intersections.length; i += 2) {
    if (intersections[i + 1] - intersections[i] > east - west) {
      west = intersections[i];
      east = intersections[i + 1];
    }
  }
  return L.GeoJSON.coordsToLatLng([(west + east) / 2, lat]);
}

export function createMapView({
  containerId,
  center,
  zoom,
  cartoApiKey,
  getParkState,
  onParkSelect,
  onParkDeselect,
}) {
  const map = L.map(containerId, {
    center,
    zoom,
    minZoom: 10,
    maxZoom: 18,
    zoomControl: true,
    zoomSnap: 0.25,
    zoomDelta: 0.5,
  });

  const tileUrl =
    "https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png" +
    (cartoApiKey ? `?key=${encodeURIComponent(cartoApiKey)}` : "");

  L.tileLayer(tileUrl, {
    subdomains: "abcd",
    maxZoom: 20,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
  }).addTo(map);

  let selectedParkId = null;
  let geoLayer = null;
  let parkPieces = [];

  map.on("click", () => {
    if (selectedParkId === null) {
      return;
    }

    selectedParkId = null;
    onParkDeselect();
    refreshStyles();
  });

  map.on("zoomend resize", updateRepresentations);

  function setParks(features) {
    if (geoLayer) {
      geoLayer.remove();
    }

    geoLayer = L.featureGroup().addTo(map);
    parkPieces = [];

    for (const feature of features) {
      if (feature.geometry.type === "Point") {
        const marker = L.marker(L.GeoJSON.coordsToLatLng(feature.geometry.coordinates));
        addPiece(feature, marker);
        continue;
      }

      const polygons = feature.geometry.type === "MultiPolygon"
        ? feature.geometry.coordinates
        : [feature.geometry.coordinates];
      if (polygons.length === 0) {
        continue;
      }
      let largestIndex = 0;
      let largestArea = polygonArea(polygons[0]);
      for (let i = 1; i < polygons.length; i++) {
        const area = polygonArea(polygons[i]);
        if (area > largestArea) {
          largestArea = area;
          largestIndex = i;
        }
      }

      for (const [index, coordinates] of polygons.entries()) {
        const polygon = L.geoJSON({
          type: "Feature",
          geometry: { type: "Polygon", coordinates },
          properties: feature.properties,
        }).getLayers()[0];
        const marker = L.marker(polygonInteriorPoint(coordinates));
        addPiece(feature, marker, polygon, index === largestIndex);
      }
    }

    if (parkPieces.length > 0) {
      const bounds = L.latLngBounds([]);
      for (const piece of parkPieces) {
        bounds.extend(piece.polygon ? piece.polygon.getBounds() : piece.marker.getLatLng());
      }
      map.fitBounds(bounds, { padding: [20, 20] });
    }

    updateRepresentations();
  }

  function addPiece(feature, marker, polygon = null, heartEligible = true) {
    const piece = { feature, marker, polygon, heartEligible, layer: null };
    parkPieces.push(piece);
    for (const layer of polygon ? [marker, polygon] : [marker]) {
      layer.on("click", (event) => {
        L.DomEvent.stopPropagation(event);
        selectedParkId = feature.id;
        onParkSelect(toPark(feature));
        refreshStyles();
      });
    }
  }

  function updateRepresentations() {
    if (!geoLayer) {
      return;
    }

    for (const piece of parkPieces) {
      let nextLayer = piece.marker;
      if (piece.polygon) {
        const bounds = piece.polygon.getBounds();
        const northWest = map.project(bounds.getNorthWest());
        const southEast = map.project(bounds.getSouthEast());
        if (
          Math.abs(southEast.x - northWest.x) >= MIN_POLYGON_SIZE ||
          Math.abs(southEast.y - northWest.y) >= MIN_POLYGON_SIZE
        ) {
          nextLayer = piece.polygon;
        }
      }

      if (piece.layer !== nextLayer) {
        if (piece.layer) {
          geoLayer.removeLayer(piece.layer);
        }
        piece.layer = nextLayer;
        geoLayer.addLayer(nextLayer);
      }
    }
    refreshStyles();
  }

  function refreshStyles() {
    if (!geoLayer) {
      return;
    }

    for (const { feature, marker, layer, heartEligible } of parkPieces) {
      const showMarker = layer === marker || (heartEligible && getParkState(feature.id).favorite);
      if (layer !== marker) {
        if (showMarker) {
          geoLayer.addLayer(marker);
        } else {
          geoLayer.removeLayer(marker);
        }
        layer.setStyle(polygonStyleFor(feature.id));
        if (feature.id === selectedParkId) {
          layer.bringToFront();
        }
      }
      if (showMarker) {
        marker.setIcon(iconFor(feature.id, heartEligible));
        marker.setZIndexOffset(feature.id === selectedParkId ? 1000 : 0);
      }
    }
  }

  function polygonStyleFor(parkId) {
    const state = getParkState(parkId);
    const selected = parkId === selectedParkId;
    const dimmed = selectedParkId !== null && !selected;

    return {
      color: "#406140",
      weight: selected ? 3 : state.favorite ? 1.5 : state.visited ? 0 :2,
      opacity: dimmed ? 0.25 : 0.9,
      fillColor: "#70a870",
      fillOpacity: dimmed ? 0.08 : state.visited ? 0.25 : 0.60,
    };
  }

  function iconFor(parkId, heartEligible) {
    const state = getParkState(parkId);
    const selected = parkId === selectedParkId;
    const dimmed = selectedParkId !== null && !selected;
    const opacity = dimmed ? 0.25 : 1;

    if (state.favorite && heartEligible) {
      const size = selected ? 28 : 22;
      return L.divIcon({
        className: "",
        html: `<svg width="${size}" height="${size}" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" opacity="${opacity}"><path fill="#406140" d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5C2 5.42 4.42 3 7.5 3c1.74 0 3.41 0.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3C19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });
    }

    if (state.visited) {
      const r = selected ? 6 : 4;
      const pad = 4;
      const size = r * 2 + pad * 2;
      return L.divIcon({
        className: "",
        html: `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="none" fill="#70a870" fill-opacity="${dimmed ? 0.2 : 0.45}" opacity="${opacity}"/></svg>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });
    }

    const r = selected ? 8 : 6;
    const pad = 4;
    const size = r * 2 + pad * 2;
    return L.divIcon({
      className: "",
      html: `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" xmlns="http://www.w3.org/2000/svg"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" stroke="#406140" stroke-width="${selected ? 2.5 : 1.5}" fill="#70a870" fill-opacity="${dimmed ? 0.25 : 0.9}" opacity="${opacity}"/></svg>`,
      iconSize: [size, size],
      iconAnchor: [size / 2, size / 2],
    });
  }

  function toPark(feature) {
    return {
      id: feature.id,
      name: feature.properties?.name || "Unnamed park",
    };
  }

  return { setParks, refreshStyles };
}
