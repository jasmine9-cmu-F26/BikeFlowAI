// The grey basemap under the stations. Vector tiles (OpenFreeMap's Positron
// style, no API key) are drawn by MapLibre, so street names stay sharp at
// every zoom and on Retina screens, unlike 256px raster tiles. Kept in its own
// module so tests can stub it out without WebGL.
import { useEffect } from "react";
import { useMap } from "react-leaflet";
import { maplibreGL } from "@maplibre/maplibre-gl-leaflet";
import { setWorkerUrl } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
// MapLibre finds its worker next to its own module, which breaks once Vite
// pre-bundles it; let Vite build the worker (with its imports) and point at it.
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";

setWorkerUrl(workerUrl);

export const BASEMAP_STYLE = "https://tiles.openfreemap.org/styles/positron";

// The plugin adds the style's own credit line (OpenFreeMap, OpenMapTiles,
// OpenStreetMap) to Leaflet's attribution control.
export default function BaseMap() {
  const map = useMap();
  useEffect(() => {
    // The layer draws 10% past each edge; on a 2x screen that exceeds the
    // default 4096px canvas cap, which would quietly lower the pixel ratio.
    const layer = maplibreGL({
      style: BASEMAP_STYLE,
      maxCanvasSize: [8192, 8192],
    });
    layer.addTo(map);
    return () => {
      layer.remove();
    };
  }, [map]);
  return null;
}
