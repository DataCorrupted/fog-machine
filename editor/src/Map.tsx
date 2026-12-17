import React, { useEffect, useRef } from "react";
import "maplibre-gl/dist/maplibre-gl.css";
import "./Map.css";
import * as maplibregl from "maplibre-gl";
import type { Map as MaplibreMap } from "maplibre-gl";
import { MapController } from "./utils/MapController";
import { useTranslation } from "react-i18next";

// This componet is a bit sad, we don't want to re-initialize the map
// and our `mapController` doesn't handle cleanup correctly. So it shouldn't be
// unmounted and re-mounted. We only use the <Map /> in <App /> and made sure
// that the Props are static. We have a warning message when `mapController` is
// created multiple times.
type Props = {
  initialized(mapController: MapController): void;
  note: "THIS SHOULDN'T BE UNMOUNTED";
};

function Map(props: Props): JSX.Element {
  const { i18n } = useTranslation();
  const mapContainer = useRef<HTMLDivElement | null>(null);
  const map = useRef<MaplibreMap | null>(null);

  useEffect(() => {
    if (map.current) return;
    if (!mapContainer.current) return;
    console.log("initializing");
    const mapController = MapController.create();
    const maplibreMap = new maplibregl.Map({
      container: mapContainer.current,
      style: mapController.mapStyleDefinition(),
    });
    maplibreMap.setProjection({ type: mapController.getMapProjection() });
    maplibreMap.addControl(new maplibregl.NavigationControl(), "bottom-right");

    maplibreMap.on("load", () => {
      mapController.registerMap(maplibreMap, i18n.resolvedLanguage);
      i18n.on("languageChanged", (_) => {
        mapController.setResolvedLanguage(i18n.resolvedLanguage);
      });
      maplibreMap.resize();

      // give things a little bit of time
      setTimeout(() => {
        props.initialized(mapController);
      }, 200);
    });

    map.current = maplibreMap;

    return function cleanup() {
      // TODO: This clean up seems wrong
      // mapController.unregisterMap(maplibreMap);
    };
  }, []);

  return (
    <div className="absolute inset-0">
      <div ref={mapContainer} className="absolute w-full h-full inset-0" />
      <div className="absolute w-full h-full inset-0 z-10 pointer-events-none"></div>
    </div>
  );
}

export default Map;
