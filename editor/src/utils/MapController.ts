// TODO: consider reactify this?
import * as maplibregl from "maplibre-gl";
import type {
  GeoJSONSource,
  LngLat,
  Map as MaplibreMap,
  MapMouseEvent,
  MapOptions,
} from "maplibre-gl";
import * as fogMap from "./FogMap";
import { HistoryManager } from "./HistoryManager";
import { MapDraw } from "./MapDraw";
import { MapRenderer, MAPBOX_MAIN_CANVAS_LAYER } from "./MapRenderer";
import { Bbox } from "./CommonTypes";

type MapStyle = "standard" | "satellite" | "hybrid" | "none";
type MapProjection = "globe" | "mercator";
type FogConcentration = "low" | "medium" | "high";
type MapStyleDefinition = NonNullable<MapOptions["style"]>;
type RasterBaseLayer = {
  id: string;
  tiles: string[];
  tileSize?: number;
  attribution: string;
};

function rasterLayerStyle(
  layers: RasterBaseLayer[],
  backgroundColor = "#f8fafc"
): MapStyleDefinition {
  const sources: Record<string, object> = {};
  layers.forEach((layer) => {
    sources[layer.id] = {
      type: "raster",
      tiles: layer.tiles,
      tileSize: layer.tileSize || 256,
      attribution: layer.attribution,
    };
  });

  return {
    version: 8,
    sources,
    layers: [
      {
        id: "background",
        type: "background",
        paint: {
          "background-color": backgroundColor,
        },
      },
      ...layers.map((layer) => ({
        id: layer.id,
        type: "raster" as const,
        source: layer.id,
      })),
    ],
  } as MapStyleDefinition;
}

function blankMapStyle(): MapStyleDefinition {
  return {
    version: 8,
    sources: {},
    layers: [
      {
        id: "background",
        type: "background",
        paint: {
          "background-color": "#f8fafc",
        },
      },
    ],
  };
}

function esriStreetStyle(): MapStyleDefinition {
  return rasterLayerStyle([
    {
      id: "esri-street",
      tiles: [
        "https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/{z}/{y}/{x}",
      ],
      attribution: "Tiles (c) Esri",
    },
  ]);
}

function satelliteLayer(): RasterBaseLayer {
  const token = process.env.REACT_APP_MAPBOX_TOKEN;
  if (token) {
    return {
      id: "mapbox-satellite",
      tiles: [
        `https://api.mapbox.com/v4/mapbox.satellite/{z}/{x}/{y}@2x.jpg90?access_token=${token}`,
      ],
      tileSize: 512,
      attribution: "Imagery (c) Mapbox, (c) OpenStreetMap contributors, Maxar",
    };
  }

  return {
    id: "esri-satellite",
    tiles: [
      "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    ],
    attribution: "Tiles (c) Esri",
  };
}

function satelliteStyle(): MapStyleDefinition {
  return rasterLayerStyle([satelliteLayer()], "#020617");
}

function hybridStyle(): MapStyleDefinition {
  return rasterLayerStyle(
    [
      satelliteLayer(),
      {
        id: "esri-boundaries-and-places",
        tiles: [
          "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
        ],
        attribution: "Reference tiles (c) Esri",
      },
      {
        id: "esri-transportation",
        tiles: [
          "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}",
        ],
        attribution: "Reference tiles (c) Esri",
      },
    ],
    "#020617"
  );
}

export enum ControlMode {
  View,
  Eraser,
  DrawLine,
  DrawScribble,
}

export class MapController {
  private static instance: MapController | null = null;
  private map: MaplibreMap | null;
  private mapRenderer: MapRenderer | null;
  public fogMap: fogMap.FogMap;
  public historyManager: HistoryManager;
  private controlMode: ControlMode;
  private eraserArea: [LngLat, GeoJSONSource] | null;
  private scribbleLastPos: LngLat | null;
  private scribbleStrokeBbox: Bbox | null;
  private mapDraw: MapDraw | null;
  private onChangeCallback: { [key: string]: () => void };
  private mapStyle: MapStyle;
  private mapProjection: MapProjection;
  private resolvedLanguage: string;
  private fogConcentration: FogConcentration;

  private constructor() {
    this.map = null;
    this.fogMap = fogMap.FogMap.empty;
    this.controlMode = ControlMode.View;
    this.eraserArea = null;
    this.scribbleLastPos = null;
    this.scribbleStrokeBbox = null;
    this.historyManager = new HistoryManager(this.fogMap);
    this.onChangeCallback = {};
    this.mapStyle = "standard";
    this.mapProjection = "mercator";
    this.resolvedLanguage = "en";
    this.fogConcentration = "medium";
    this.mapDraw = null;
    this.mapRenderer = null;
  }

  static create(): MapController {
    if (MapController.instance) {
      console.log(
        "WARNING: One shouldn't create a second copy of `mapController`"
      );
    } else {
      MapController.instance = new MapController();
    }
    return MapController.instance;
  }

  private setMapLanguage(): void {
    const mapLanguage = this.resolvedLanguage == "zh" ? "zh-Hans" : "en";
    const map = this.map;
    if (!map) {
      return;
    }

    map.getStyle().layers.forEach(function (thisLayer) {
      if (thisLayer.id.indexOf("-label") > 0) {
        map.setLayoutProperty(thisLayer.id, "text-field", [
          "get",
          "name_" + mapLanguage,
        ]);
      }
    });
  }

  mapStyleDefinition(): MapStyleDefinition {
    if (this.mapStyle == "standard") {
      return esriStreetStyle();
    } else if (this.mapStyle == "satellite") {
      return satelliteStyle();
    } else if (this.mapStyle == "hybrid") {
      return hybridStyle();
    }
    return blankMapStyle();
  }

  private setMapVisibility(visibility: "visible" | "none"): void {
    this.map?.getStyle().layers.forEach((thisLayer) => {
      if (thisLayer.id !== MAPBOX_MAIN_CANVAS_LAYER) {
        this.map?.setLayoutProperty(thisLayer.id, "visibility", visibility);
      }
    });
  }

  setMapStyle(style: MapStyle): void {
    if (style != this.mapStyle) {
      if (style == "none") {
        this.mapStyle = style;
        this.setMapVisibility("none");
      } else {
        if (this.mapStyle == "none") {
          this.setMapVisibility("visible");
        }
        this.mapStyle = style;
        this.map?.setStyle(this.mapStyleDefinition());
      }
    }
  }

  getMapStyle(): MapStyle {
    return this.mapStyle;
  }

  setMapProjection(projection: MapProjection): void {
    if (projection != this.mapProjection) {
      this.mapProjection = projection;
      this.map?.setProjection({ type: projection });
      this.mapRenderer?.maybeRenderOnce();
    }
  }

  getMapProjection(): MapProjection {
    return this.mapProjection;
  }

  setFogConcentration(fogConcentration: FogConcentration): void {
    if (fogConcentration != this.fogConcentration) {
      this.fogConcentration = fogConcentration;
      this.redrawArea("all");
    }
  }

  getFogConcentration(): FogConcentration {
    return this.fogConcentration;
  }

  private onChange() {
    Object.keys(this.onChangeCallback).map((key) => {
      const callback = this.onChangeCallback[key];
      callback();
    });
  }

  registerMap(map: MaplibreMap, resolvedLanguage: string): void {
    this.map = map;
    this.map.on("mousedown", this.handleMouseClick.bind(this));
    this.map.on("mouseup", this.handleMouseRelease.bind(this));
    this.map.on("mousemove", this.handleMouseMove.bind(this));
    map.on("styledata", () => {
      // Set the default atmosphere style for globe mode
      (map as MaplibreMap & { setFog?: (fog: object) => void }).setFog?.({});
      this.setMapLanguage();
    });
    this.setControlMode(this.controlMode);
    this.onChange();
    this.resolvedLanguage = resolvedLanguage;
    this.mapRenderer = new MapRenderer(
      map,
      0,
      () => {
        return this.fogMap;
      },
      () => {
        if (this.fogConcentration == "high") {
          return 0.8;
        } else if (this.fogConcentration == "medium") {
          return 0.6;
        } else {
          return 0.4;
        }
      }
    );

    this.mapDraw = new MapDraw(
      map,
      () => {
        return this.fogMap;
      },
      (newMap, areaChanged) => {
        this.updateFogMap(newMap, areaChanged);
      }
    );
  }

  setResolvedLanguage(resolvedLanguage: string) {
    if (resolvedLanguage != this.resolvedLanguage) {
      this.resolvedLanguage = resolvedLanguage;
      this.setMapLanguage();
    }
  }

  unregisterMap(_map: MaplibreMap): void {
    // TODO
  }

  registerOnChangeCallback(key: string, callback: () => void) {
    this.onChangeCallback[key] = callback;
    this.onChange();
  }

  unregisterOnChangeCallback(key: string) {
    delete this.onChangeCallback[key];
  }

  redrawArea(area: Bbox | "all"): void {
    this.mapRenderer?.redrawArea(area);
  }

  private applyFogMapUpdate(newMap: fogMap.FogMap, areaChanged: Bbox | "all") {
    this.fogMap = newMap;
    this.redrawArea(areaChanged);

    if (this.onChange) {
      this.onChange();
    }
  }

  private updateFogMap(
    newMap: fogMap.FogMap,
    areaChanged: Bbox | "all",
    skipHistory = false
  ): void {
    if (this.fogMap !== newMap) {
      if (!skipHistory) {
        this.historyManager.append(newMap, areaChanged);
      }
      this.applyFogMapUpdate(newMap, areaChanged);
    }
  }

  replaceFogMap(newMap: fogMap.FogMap): void {
    this.historyManager = new HistoryManager(fogMap.FogMap.empty);
    this.updateFogMap(newMap, "all");
  }

  undo(): void {
    this.historyManager.undo(this.applyFogMapUpdate.bind(this));
  }

  redo(): void {
    this.historyManager.redo(this.applyFogMapUpdate.bind(this));
  }

  handleMouseClick(e: MapMouseEvent): void {
    if (this.controlMode === ControlMode.Eraser) {
      console.log(
        `A click event has occurred on a visible portion of the poi-label layer at ${e.lngLat}`
      );

      if (!this.eraserArea) {
        this.map?.addSource("eraser", {
          type: "geojson",
          data: {
            type: "Feature",
            properties: {},
            geometry: {
              type: "Polygon",
              coordinates: [[]],
            },
          },
        });

        this.map?.addLayer({
          id: "eraser",
          type: "fill",
          source: "eraser",
          layout: {},
          paint: {
            "fill-color": "#969696",
            "fill-opacity": 0.5,
          },
        });
        this.map?.addLayer({
          id: "eraser-outline",
          type: "line",
          source: "eraser",
          layout: {},
          paint: {
            "line-color": "#969696",
            "line-width": 1,
          },
        });

        const eraserSource = this.map?.getSource(
          "eraser"
        ) as GeoJSONSource | null;
        if (eraserSource) {
          const startPoint = new maplibregl.LngLat(e.lngLat.lng, e.lngLat.lat);
          this.eraserArea = [startPoint, eraserSource];
        }
      }
    } else if (this.controlMode === ControlMode.DrawScribble) {
      this.map?.dragPan.disable();
      this.scribbleLastPos = e.lngLat;
      this.scribbleStrokeBbox = new Bbox(
        e.lngLat.lng,
        e.lngLat.lat,
        e.lngLat.lng,
        e.lngLat.lat
      );
    }
  }

  handleMouseMove(e: MapMouseEvent): void {
    if (this.controlMode === ControlMode.Eraser && this.eraserArea) {
      const [startPoint, eraserSource] = this.eraserArea;
      const west = Math.min(e.lngLat.lng, startPoint.lng);
      const north = Math.max(e.lngLat.lat, startPoint.lat);
      const east = Math.max(e.lngLat.lng, startPoint.lng);
      const south = Math.min(e.lngLat.lat, startPoint.lat);

      eraserSource.setData({
        type: "Feature",
        properties: {},
        geometry: {
          type: "Polygon",
          coordinates: [
            [
              [east, north],
              [west, north],
              [west, south],
              [east, south],
              [east, north],
            ],
          ],
        },
      });
    } else if (
      this.controlMode === ControlMode.DrawScribble &&
      this.scribbleLastPos
    ) {
      const currentPos = e.lngLat;
      const newMap = this.fogMap.addLine(
        this.scribbleLastPos.lng,
        this.scribbleLastPos.lat,
        currentPos.lng,
        currentPos.lat
      );

      // TODO: the computation below cannot handle anti-meridian crossing correctly.
      // It is tricky and most people don't need it.
      const segmentBbox = new Bbox(
        Math.min(this.scribbleLastPos.lng, currentPos.lng),
        Math.min(this.scribbleLastPos.lat, currentPos.lat),
        Math.max(this.scribbleLastPos.lng, currentPos.lng),
        Math.max(this.scribbleLastPos.lat, currentPos.lat)
      );

      if (this.scribbleStrokeBbox) {
        this.scribbleStrokeBbox = new Bbox(
          Math.min(this.scribbleStrokeBbox.west, segmentBbox.west),
          Math.min(this.scribbleStrokeBbox.south, segmentBbox.south),
          Math.max(this.scribbleStrokeBbox.east, segmentBbox.east),
          Math.max(this.scribbleStrokeBbox.north, segmentBbox.north)
        );
      }

      this.updateFogMap(newMap, segmentBbox, true);
      this.scribbleLastPos = currentPos;
    }
  }

  handleMouseRelease(e: MapMouseEvent): void {
    if (this.controlMode === ControlMode.Eraser && this.eraserArea) {
      const startPoint = this.eraserArea[0];
      const west = Math.min(e.lngLat.lng, startPoint.lng);
      const north = Math.max(e.lngLat.lat, startPoint.lat);
      const east = Math.max(e.lngLat.lng, startPoint.lng);
      const south = Math.min(e.lngLat.lat, startPoint.lat);

      this.map?.removeLayer("eraser");
      this.map?.removeLayer("eraser-outline");
      this.map?.removeSource("eraser");

      const bbox = new Bbox(west, south, east, north);
      console.log(`clearing the bbox ${west} ${north} ${east} ${south}`);

      const newMap = this.fogMap.clearBbox(bbox);
      this.updateFogMap(newMap, bbox);

      this.eraserArea = null;
    } else if (
      this.controlMode === ControlMode.DrawScribble &&
      this.scribbleLastPos
    ) {
      if (this.scribbleStrokeBbox) {
        this.historyManager.append(this.fogMap, this.scribbleStrokeBbox);
      }
      this.scribbleLastPos = null;
      this.scribbleStrokeBbox = null;
      this.map?.dragPan.enable();
    }
  }

  setControlMode(mode: ControlMode): void {
    const mapboxCanvas = this.map?.getCanvasContainer();
    if (!mapboxCanvas) {
      return;
    }

    // disable the current active mode
    switch (this.controlMode) {
      case ControlMode.View:
        break;
      case ControlMode.Eraser:
        mapboxCanvas.style.cursor = "";
        this.map?.dragPan.enable();
        if (this.eraserArea) {
          this.map?.removeLayer("eraser");
          this.map?.removeLayer("eraser-outline");
          this.map?.removeSource("eraser");
          this.eraserArea = null;
        }
        break;
      case ControlMode.DrawLine:
        mapboxCanvas.style.cursor = "";
        this.map?.dragPan.enable();
        this.mapDraw?.deactivate();
        break;
      case ControlMode.DrawScribble:
        mapboxCanvas.style.cursor = "";
        this.map?.dragPan.enable();
        this.scribbleLastPos = null;
        break;
    }

    // enable the new mode
    switch (mode) {
      case ControlMode.View:
        break;
      case ControlMode.Eraser:
        mapboxCanvas.style.cursor = "cell";
        this.map?.dragPan.disable();
        break;
      case ControlMode.DrawLine:
        mapboxCanvas.style.cursor = "crosshair";
        this.map?.dragPan.disable();
        this.mapDraw?.activate();
        break;
      case ControlMode.DrawScribble:
        mapboxCanvas.style.cursor = "crosshair";
        this.map?.dragPan.disable();
        break;
    }
    this.controlMode = mode;
  }
}
