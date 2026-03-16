import type { Feature, FeatureCollection, Geometry } from "geojson";
import maplibregl, { type FlyToOptions, type Map as MapLibreMap, type PaddingOptions } from "maplibre-gl";
import type { Entity, Pack } from "../data/types";
import {
  getDarkQuizStyle,
  getMonochromeStyle,
  getNightLightsStyle,
  getPhysicalBasicStyle,
  getPhysicalReliefStyle,
  getPoliticalStyleUrl,
  getSatelliteStyle
} from "./layers";

const SOURCE_POLYGONS = "entities-polygons-source";
const SOURCE_LINES = "entities-lines-source";
const SOURCE_POINTS = "entities-points-source";
const SOURCE_RANK_POINTS = "entities-rank-points-source";
const SOURCE_TARGET_LINE = "entities-target-line-source";
const SOURCE_USA_STATE_BORDERS = "usa-state-borders-source";
const SOURCE_STORY_OVERLAYS = "story-overlays-source";

const LAYER_POLYGONS = "entities-polygons";
const LAYER_POLYGON_OUTLINE = "entities-polygon-outline";
const LAYER_LINES = "entities-lines";
const LAYER_LINES_CASING = "entities-lines-casing";
const LAYER_POINTS = "entities-points";
const LAYER_MASTERED_BADGE = "entities-mastered-badge";
const LAYER_RANK_BADGE = "entities-rank-badge";
const LAYER_RANK_TEXT = "entities-rank-text";
const LAYER_HIGHLIGHT_POLYGON = "entities-highlight-polygon";
const LAYER_HIGHLIGHT_POLYGON_OUTLINE = "entities-highlight-polygon-outline";
const LAYER_HIGHLIGHT_LINE = "entities-highlight-line";
const LAYER_TARGET_LINE_CASING = "entities-target-line-casing";
const LAYER_TARGET_LINE = "entities-target-line";
const LAYER_HIGHLIGHT_POINT = "entities-highlight-point";
const LAYER_HIGHLIGHT_LABEL = "entities-highlight-label";
const LAYER_USA_STATE_FILL = "usa-state-fill";
const LAYER_USA_STATE_BORDERS = "usa-state-borders";
const LAYER_STORY_OVERLAY_LINE = "story-overlay-line";
const LAYER_STORY_OVERLAY_AREA = "story-overlay-area";
const LAYER_STORY_OVERLAY_AREA_OUTLINE = "story-overlay-area-outline";
const LAYER_STORY_OVERLAY_ARROWS = "story-overlay-arrows";
const LAYER_STORY_OVERLAY_ARROWHEADS = "story-overlay-arrowheads";

type Mode = "learn" | "quiz" | "story";
type MapDetail =
  | "quiz_clean"
  | "reference_full"
  | "physical_basic"
  | "physical_relief"
  | "dark_quiz"
  | "monochrome"
  | "satellite"
  | "night_lights";

export type TargetMarkerShape = "star" | "circle" | "diamond" | "pin" | "triangle" | "square";
export type TargetMarkerColor = "cyan" | "gold" | "pink" | "lime" | "violet" | "orange" | "teal";

type EntityFeatureProps = {
  id: string;
  name: string;
  entityType: string;
  geometryType: "point" | "line" | "polygon";
  mastery: "not_learned" | "learning" | "mastered";
  rank?: number;
};

type RankFeatureProps = {
  id: string;
  name: string;
  rank: number;
};

export class MapView {
  private readonly host: HTMLElement;
  private map: MapLibreMap | null = null;
  private mapLoaded = false;

  private pendingEntities: Entity[] = [];
  private pendingHighlightedEntityId: string | null = null;
  private pendingPack: Pack | null = null;
  private pendingMode: Mode = "learn";
  private pendingMapDetail: MapDetail = "quiz_clean";
  private pendingLowDataMode = true;
  private pendingMasteryById: Record<string, "not_learned" | "learning" | "mastered"> = {};
  private pendingShowPolygons = true;
  private pendingStoryOverlays: FeatureCollection = { type: "FeatureCollection", features: [] };
  private pendingTargetMarkerShape: TargetMarkerShape = "star";
  private pendingTargetMarkerColor: TargetMarkerColor = "cyan";
  private pendingFocusEntity: Entity | null = null;
  private pendingCamera:
    | {
        center: [number, number];
        zoom: number;
        bearing: number;
        pitch: number;
      }
    | null = null;
  private highlightedDotMarker: maplibregl.Marker | null = null;
  private highlightedLabelMarker: maplibregl.Marker | null = null;
  private highlightedRiverMarkers: maplibregl.Marker[] = [];
  private pointStatusMarkers: maplibregl.Marker[] = [];
  private pointStatusMarkerByEntityId = new Map<string, maplibregl.Marker>();
  private recentlyMasteredIds = new Set<string>();
  private usaStatesGeoJson: FeatureCollection | null = null;
  private usaStatesGeoJsonRequest: Promise<void> | null = null;
  private currentStyleSignature = "political";
  private entityClickHandler: ((entityId: string) => void) | null = null;
  private styleReloadToken = 0;
  private readonly coarsePointer =
    typeof window !== "undefined" && typeof window.matchMedia === "function"
      ? window.matchMedia("(pointer: coarse)").matches
      : false;

  constructor(host: HTMLElement) {
    this.host = host;
  }

  mount(): void {
    const map = new maplibregl.Map({
      container: this.host,
      style: getPoliticalStyleUrl(),
      center: [10, 30],
      zoom: 1.4,
      renderWorldCopies: false
    });

    map.addControl(new maplibregl.NavigationControl(), "top-right");

    map.on("load", () => {
      this.mapLoaded = true;
      this.applyBaseDetailVisibility();
      this.addEntityLayers(map);
      this.bindInteractionHandlers(map);
      this.applyPendingState();
    });

    map.on("style.load", () => {
      this.mapLoaded = true;
      this.applyBaseDetailVisibility();
      this.addEntityLayers(map);
      this.bindInteractionHandlers(map);
      this.applyPendingState();
      requestAnimationFrame(() => {
        this.applyPendingState();
      });
    });

    this.map = map;
  }

  setMode(mode: Mode): void {
    this.pendingMode = mode;
    if (!this.map || !this.mapLoaded) {
      return;
    }

    if (mode === "story") {
      this.setLayerVisibility(LAYER_POLYGONS, "none");
      this.setLayerVisibility(LAYER_POLYGON_OUTLINE, "none");
      this.setLayerVisibility(LAYER_LINES_CASING, "none");
      this.setLayerVisibility(LAYER_LINES, "none");
      this.setLayerVisibility(LAYER_TARGET_LINE_CASING, "visible");
      this.setLayerVisibility(LAYER_TARGET_LINE, "visible");
      this.setLayerVisibility(LAYER_POINTS, "none");
      this.setLayerVisibility(LAYER_MASTERED_BADGE, "none");
      this.setLayerVisibility(LAYER_RANK_BADGE, "none");
      this.setLayerVisibility(LAYER_RANK_TEXT, "none");
      this.setLayerVisibility(LAYER_HIGHLIGHT_LABEL, "visible");
      this.setLayerVisibility(LAYER_STORY_OVERLAY_AREA, "visible");
      this.setLayerVisibility(LAYER_STORY_OVERLAY_AREA_OUTLINE, "visible");
      this.setLayerVisibility(LAYER_STORY_OVERLAY_LINE, "visible");
      this.setLayerVisibility(LAYER_STORY_OVERLAY_ARROWS, "visible");
      this.setLayerVisibility(LAYER_STORY_OVERLAY_ARROWHEADS, "visible");
      this.renderPointStatusMarkers();
      this.renderHighlightedMarkers();
      return;
    }

    const showAll = mode === "learn";
    const hasPolygonEntities = this.pendingEntities.some((entity) => entity.geometryType === "polygon");
    const showPolygonContext = this.pendingShowPolygons && (showAll || hasPolygonEntities);

    this.setLayerVisibility(LAYER_POLYGONS, showPolygonContext ? "visible" : "none");
    this.setLayerVisibility(LAYER_POLYGON_OUTLINE, showPolygonContext ? "visible" : "none");
    this.setLayerPaint(LAYER_POLYGONS, "fill-opacity", showAll ? 0.33 : 0.14);
    this.setLayerPaint(LAYER_POLYGON_OUTLINE, "line-opacity", showAll ? 1 : 0.88);
    this.setLayerVisibility(LAYER_LINES_CASING, "none");
    this.setLayerVisibility(LAYER_LINES, showAll ? "visible" : "none");
    this.setLayerVisibility(LAYER_TARGET_LINE_CASING, "visible");
    this.setLayerVisibility(LAYER_TARGET_LINE, "visible");
    this.setLayerVisibility(LAYER_POINTS, showAll ? "visible" : "none");
    this.setLayerVisibility(LAYER_MASTERED_BADGE, showAll ? "visible" : "none");
    this.setLayerVisibility(LAYER_RANK_BADGE, "none");
    this.setLayerVisibility(LAYER_RANK_TEXT, "none");
    this.setLayerVisibility(LAYER_HIGHLIGHT_LABEL, mode === "learn" ? "visible" : "none");
    this.setLayerVisibility(LAYER_STORY_OVERLAY_AREA, "none");
    this.setLayerVisibility(LAYER_STORY_OVERLAY_AREA_OUTLINE, "none");
    this.setLayerVisibility(LAYER_STORY_OVERLAY_LINE, "none");
    this.setLayerVisibility(LAYER_STORY_OVERLAY_ARROWS, "none");
    this.setLayerVisibility(LAYER_STORY_OVERLAY_ARROWHEADS, "none");
    this.renderPointStatusMarkers();
    this.renderHighlightedMarkers();
  }

  flyToViewport(
    viewport: {
      center: [number, number];
      zoom: number;
      bearing?: number;
      pitch?: number;
      padding?: Partial<PaddingOptions>;
    },
    durationMs = 800
  ): void {
    if (!this.map || !this.mapLoaded) {
      return;
    }
    const flyToOptions: FlyToOptions = {
      center: viewport.center,
      zoom: viewport.zoom,
      bearing: viewport.bearing ?? this.map.getBearing(),
      pitch: viewport.pitch ?? this.map.getPitch(),
      duration: durationMs
    };
    if (viewport.padding) {
      flyToOptions.padding = viewport.padding as PaddingOptions;
    }
    this.map.flyTo(flyToOptions);
  }

  setPolygonVisibility(enabled: boolean): void {
    this.pendingShowPolygons = enabled;
    if (!this.map || !this.mapLoaded) {
      return;
    }
    this.setMode(this.pendingMode);
    if (!enabled) {
      this.setLayerVisibility(LAYER_HIGHLIGHT_POLYGON, "none");
      this.setLayerVisibility(LAYER_HIGHLIGHT_POLYGON_OUTLINE, "none");
    } else {
      this.setLayerVisibility(LAYER_HIGHLIGHT_POLYGON, "visible");
      this.setLayerVisibility(LAYER_HIGHLIGHT_POLYGON_OUTLINE, "visible");
      this.applyHighlightFilter(this.pendingHighlightedEntityId);
    }
    this.renderPointStatusMarkers();
  }

  setMapDetail(mapDetail: MapDetail): void {
    this.pendingMapDetail = mapDetail;
    if (!this.map) {
      return;
    }

    if (this.applyStyleIfNeeded()) {
      return;
    }

    if (!this.mapLoaded) {
      return;
    }

    this.applyBaseDetailVisibility();
    this.applyUsStateOverlayVisibility();
    this.renderHighlightedMarkers();
  }

  setLowDataMode(enabled: boolean): void {
    this.pendingLowDataMode = enabled;
    if (!this.map) {
      return;
    }

    this.applyStyleIfNeeded();
  }

  setEntityClickHandler(handler: (entityId: string) => void): void {
    this.entityClickHandler = handler;
  }

  setTargetMarkerStyle(shape: TargetMarkerShape, color: TargetMarkerColor): void {
    this.pendingTargetMarkerShape = shape;
    this.pendingTargetMarkerColor = color;
    this.renderHighlightedMarkers();
  }

  setMasteryById(masteryById: Record<string, "not_learned" | "learning" | "mastered">): void {
    this.recentlyMasteredIds.clear();
    for (const [entityId, mastery] of Object.entries(masteryById)) {
      if (mastery === "mastered" && this.pendingMasteryById[entityId] !== "mastered") {
        this.recentlyMasteredIds.add(entityId);
      }
    }
    this.pendingMasteryById = masteryById;
    this.setEntities(this.pendingEntities);
    this.renderPointStatusMarkers();
  }

  setStoryOverlays(features: Feature[]): void {
    this.pendingStoryOverlays = { type: "FeatureCollection", features };
    this.updateStoryOverlaySource();
  }

  clearStoryOverlays(): void {
    this.pendingStoryOverlays = { type: "FeatureCollection", features: [] };
    this.updateStoryOverlaySource();
  }

  setEntities(entities: Entity[]): void {
    this.pendingEntities = entities;
    if (!this.map || !this.mapLoaded) {
      return;
    }

    const polygonSource = this.map.getSource(SOURCE_POLYGONS) as maplibregl.GeoJSONSource | undefined;
    const lineSource = this.map.getSource(SOURCE_LINES) as maplibregl.GeoJSONSource | undefined;
    const pointSource = this.map.getSource(SOURCE_POINTS) as maplibregl.GeoJSONSource | undefined;
    const rankPointSource = this.map.getSource(SOURCE_RANK_POINTS) as maplibregl.GeoJSONSource | undefined;
    if (!polygonSource || !lineSource || !pointSource || !rankPointSource) {
      return;
    }

    const polygonFeatures: Feature[] = [];
    const lineFeatures: Feature[] = [];
    const pointFeatures: Feature[] = [];
    const rankPointFeatures: Feature[] = [];

    for (const entity of entities) {
      if (entity.geometryType === "point") {
        const pointFeature = this.toPointFeature(entity);
        pointFeatures.push(pointFeature);
      }
      if (typeof entity.packMeta?.rank === "number") {
        rankPointFeatures.push(this.toRankPointFeature(entity));
      }

      if (entity.geometryType === "polygon" && entity.geometry) {
        polygonFeatures.push(this.toGeometryFeature(entity));
      }
      if (entity.geometryType === "line" && entity.geometry) {
        lineFeatures.push(this.toGeometryFeature(entity));
      }
    }

    polygonSource.setData({ type: "FeatureCollection", features: polygonFeatures } as FeatureCollection);
    lineSource.setData({ type: "FeatureCollection", features: lineFeatures } as FeatureCollection);
    pointSource.setData({ type: "FeatureCollection", features: pointFeatures } as FeatureCollection);
    rankPointSource.setData({ type: "FeatureCollection", features: rankPointFeatures } as FeatureCollection);
    this.renderPointStatusMarkers();
    this.renderHighlightedMarkers();
  }

  setHighlightedEntity(entityId: string | null): void {
    this.pendingHighlightedEntityId = entityId;
    if (!this.map || !this.mapLoaded) {
      return;
    }
    this.applyHighlightFilter(entityId);
    this.updateTargetLineData(entityId);
    this.renderHighlightedMarkers();
  }

  focusEntity(entity: Entity): void {
    this.pendingFocusEntity = entity;
    if (!this.map || !this.mapLoaded) {
      return;
    }

    if (entity.bbox) {
      const lonSpan = Math.abs(entity.bbox[2] - entity.bbox[0]);
      const latSpan = Math.abs(entity.bbox[3] - entity.bbox[1]);
      const span = Math.max(lonSpan, latSpan);
      const contextMaxZoom = span < 1 ? 4.4 : span < 3 ? 4.0 : 3.6;
      this.map.fitBounds(
        [
          [entity.bbox[0], entity.bbox[1]],
          [entity.bbox[2], entity.bbox[3]]
        ],
        { padding: 120, maxZoom: contextMaxZoom, duration: 500 }
      );
      return;
    }

    this.map.flyTo({ center: entity.labelPoint, zoom: 3.8, duration: 500 });
  }

  flyToPack(pack: Pack): void {
    this.pendingPack = pack;
    if (!this.map || !this.mapLoaded) {
      return;
    }

    this.applyPackBounds(pack);
    this.applyUsStateOverlayVisibility();
    this.map.flyTo({ center: pack.defaultViewport.center, zoom: pack.defaultViewport.zoom, duration: 600 });
  }

  private applyPendingState(): void {
    if (this.applyStyleIfNeeded()) {
      return;
    }

    this.syncUsaStateOverlaySource();
    this.updateStoryOverlaySource();
    this.setEntities(this.pendingEntities);
    this.setMode(this.pendingMode);
    this.applyBaseDetailVisibility();
    this.applyHighlightFilter(this.pendingHighlightedEntityId);
    this.updateTargetLineData(this.pendingHighlightedEntityId);
    this.renderHighlightedMarkers();

    if (this.pendingPack && this.map) {
      this.applyPackBounds(this.pendingPack);
      this.applyUsStateOverlayVisibility();
      if (!this.pendingCamera) {
        this.map.jumpTo({ center: this.pendingPack.defaultViewport.center, zoom: this.pendingPack.defaultViewport.zoom });
      }
    }

    if (this.pendingCamera && this.map) {
      this.map.jumpTo({
        center: this.pendingCamera.center,
        zoom: this.pendingCamera.zoom,
        bearing: this.pendingCamera.bearing,
        pitch: this.pendingCamera.pitch
      });
      this.pendingCamera = null;
    }

    if (this.pendingFocusEntity) {
      this.focusEntity(this.pendingFocusEntity);
    }
  }

  private applyHighlightFilter(entityId: string | null): void {
    if (!this.map) {
      return;
    }

    const idFilter = entityId ? ["==", "id", entityId] : ["==", "id", ""];
    this.setLayerFilter(LAYER_HIGHLIGHT_POLYGON, idFilter as never);
    this.setLayerFilter(LAYER_HIGHLIGHT_POLYGON_OUTLINE, idFilter as never);
    this.setLayerFilter(LAYER_HIGHLIGHT_LINE, idFilter as never);
    this.setLayerFilter(LAYER_HIGHLIGHT_POINT, idFilter as never);
    this.setLayerFilter(LAYER_HIGHLIGHT_LABEL, idFilter as never);
  }

  private applyBaseDetailVisibility(): void {
    if (!this.map || !this.mapLoaded) {
      return;
    }

    const showLabels = this.pendingMapDetail === "reference_full";
    const styleLayers = this.map.getStyle().layers ?? [];
    for (const layer of styleLayers) {
      if (layer.id.startsWith("entities-")) {
        continue;
      }
      if (layer.type === "symbol") {
        this.map.setLayoutProperty(layer.id, "visibility", showLabels ? "visible" : "none");
      }
    }
  }

  private applyStyleIfNeeded(): boolean {
    if (!this.map) {
      return false;
    }

    const desiredStyleSignature = this.getStyleSignature(this.pendingMapDetail, this.pendingLowDataMode);
    if (desiredStyleSignature === this.currentStyleSignature) {
      return false;
    }

    this.pendingCamera = {
      center: [this.map.getCenter().lng, this.map.getCenter().lat],
      zoom: this.map.getZoom(),
      bearing: this.map.getBearing(),
      pitch: this.map.getPitch()
    };
    const reloadToken = ++this.styleReloadToken;
    const recoverAfterStyleSwitch = (): void => {
      if (!this.map || reloadToken !== this.styleReloadToken) {
        return;
      }
      this.mapLoaded = true;
      this.applyBaseDetailVisibility();
      this.addEntityLayers(this.map);
      this.bindInteractionHandlers(this.map);
      this.applyPendingState();
    };
    this.currentStyleSignature = desiredStyleSignature;
    this.mapLoaded = false;
    this.map.setStyle(this.getStyleForDetail(this.pendingMapDetail, this.pendingLowDataMode));
    this.map.once("style.load", recoverAfterStyleSwitch);
    this.map.once("idle", recoverAfterStyleSwitch);
    window.setTimeout(recoverAfterStyleSwitch, 1200);
    return true;
  }

  private getStyleSignature(mapDetail: MapDetail, lowDataMode: boolean): string {
    if (mapDetail === "physical_basic") {
      return lowDataMode ? "physical_basic_low" : "physical_basic_full";
    }
    if (mapDetail === "physical_relief") {
      return lowDataMode ? "physical_relief_low" : "physical_relief_full";
    }
    if (mapDetail === "dark_quiz") {
      return lowDataMode ? "dark_quiz_low" : "dark_quiz_full";
    }
    if (mapDetail === "monochrome") {
      return lowDataMode ? "monochrome_low" : "monochrome_full";
    }
    if (mapDetail === "satellite") {
      return lowDataMode ? "satellite_low" : "satellite_full";
    }
    if (mapDetail === "night_lights") {
      return lowDataMode ? "night_lights_low" : "night_lights_full";
    }
    return "political";
  }

  private getStyleForDetail(
    mapDetail: MapDetail,
    lowDataMode: boolean
  ): string | maplibregl.StyleSpecification {
    if (mapDetail === "physical_basic") {
      return getPhysicalBasicStyle(lowDataMode);
    }
    if (mapDetail === "physical_relief") {
      return getPhysicalReliefStyle(lowDataMode);
    }
    if (mapDetail === "dark_quiz") {
      return getDarkQuizStyle(lowDataMode);
    }
    if (mapDetail === "monochrome") {
      return getMonochromeStyle(lowDataMode);
    }
    if (mapDetail === "satellite") {
      return getSatelliteStyle(lowDataMode);
    }
    if (mapDetail === "night_lights") {
      return getNightLightsStyle(lowDataMode);
    }
    return getPoliticalStyleUrl();
  }

  private addEntityLayers(map: MapLibreMap): void {
    const emptyData: FeatureCollection = { type: "FeatureCollection", features: [] };

    if (!map.getSource(SOURCE_POLYGONS)) {
      map.addSource(SOURCE_POLYGONS, { type: "geojson", data: emptyData });
    }
    if (!map.getSource(SOURCE_LINES)) {
      map.addSource(SOURCE_LINES, { type: "geojson", data: emptyData });
    }
    if (!map.getSource(SOURCE_POINTS)) {
      map.addSource(SOURCE_POINTS, { type: "geojson", data: emptyData });
    }
    if (!map.getSource(SOURCE_RANK_POINTS)) {
      map.addSource(SOURCE_RANK_POINTS, { type: "geojson", data: emptyData });
    }
    if (!map.getSource(SOURCE_TARGET_LINE)) {
      map.addSource(SOURCE_TARGET_LINE, { type: "geojson", data: emptyData });
    }
    if (!map.getSource(SOURCE_USA_STATE_BORDERS)) {
      map.addSource(SOURCE_USA_STATE_BORDERS, {
        type: "geojson",
        data: this.usaStatesGeoJson ?? emptyData
      });
    }
    if (!map.getSource(SOURCE_STORY_OVERLAYS)) {
      map.addSource(SOURCE_STORY_OVERLAYS, { type: "geojson", data: emptyData });
    }
    void this.ensureUsaStateOverlayData();

    this.addLayerSafe({
      id: LAYER_POLYGONS,
      type: "fill",
      source: SOURCE_POLYGONS,
      paint: {
        "fill-color": [
          "match",
          ["get", "mastery"],
          "mastered", "#34d399",
          "learning", "#facc15",
          "not_learned", "#f87171",
          "#14b8a6"
        ],
        "fill-opacity": 0.33
      }
    });

    this.addLayerSafe({
      id: LAYER_POLYGON_OUTLINE,
      type: "line",
      source: SOURCE_POLYGONS,
      paint: { "line-color": "#0b5560", "line-width": 2.5 }
    });

    this.addLayerSafe({
      id: LAYER_POINTS,
      type: "circle",
      source: SOURCE_POINTS,
      paint: {
        "circle-color": [
          "match",
          ["get", "mastery"],
          "mastered", "#16a34a",
          "learning", "#d97706",
          "not_learned", "#dc2626",
          "#0f766e"
        ],
        "circle-radius": [
          "match",
          ["get", "mastery"],
          "mastered", 9,
          "learning", 7,
          5
        ],
        "circle-stroke-color": [
          "match",
          ["get", "mastery"],
          "mastered", "#14532d",
          "learning", "#7c2d12",
          "not_learned", "#7f1d1d",
          "#ffffff"
        ],
        "circle-stroke-width": 1.5
      }
    });

    this.addLayerSafe({
      id: LAYER_RANK_BADGE,
      type: "circle",
      source: SOURCE_RANK_POINTS,
      paint: {
        "circle-color": [
          "case",
          ["==", ["get", "rank"], 1], "#facc15",
          ["==", ["get", "rank"], 2], "#cbd5e1",
          ["==", ["get", "rank"], 3], "#fdba74",
          "#0f172a"
        ],
        "circle-radius": [
          "case",
          ["==", ["get", "rank"], 1], 16,
          ["<=", ["get", "rank"], 3], 15,
          14
        ],
        "circle-stroke-color": [
          "case",
          ["==", ["get", "rank"], 1], "#92400e",
          ["==", ["get", "rank"], 2], "#334155",
          ["==", ["get", "rank"], 3], "#9a3412",
          "#cbd5e1"
        ],
        "circle-stroke-width": 2.25
      }
    });

    if (this.canUseTextLayers()) {
      this.addLayerSafe({
        id: LAYER_RANK_TEXT,
        type: "symbol",
        source: SOURCE_RANK_POINTS,
        layout: {
          "text-field": ["to-string", ["get", "rank"]],
          "text-size": 15,
          "text-font": ["Open Sans Bold"],
          "text-anchor": "center",
          "text-allow-overlap": true,
          "text-ignore-placement": true
        },
        paint: {
          "text-color": [
            "case",
            ["<=", ["get", "rank"], 3], "#111827",
            "#f8fafc"
          ],
          "text-halo-color": "rgba(255,255,255,0.35)",
          "text-halo-width": 0.9
        }
      });
    }

    if (this.canUseTextLayers()) {
      this.addLayerSafe({
        id: LAYER_MASTERED_BADGE,
        type: "symbol",
        source: SOURCE_POINTS,
        filter: ["==", "mastery", "mastered"],
        layout: {
          "text-field": "✓",
          "text-size": 12,
          "text-anchor": "center"
        },
        paint: {
          "text-color": "#ffffff",
          "text-halo-color": "#14532d",
          "text-halo-width": 1.2
        }
      });
    }

    this.addLayerSafe({
      id: LAYER_LINES_CASING,
      type: "line",
      source: SOURCE_LINES,
      paint: {
        "line-color": "#ffffff",
        "line-opacity": 0.45,
        "line-width": [
          "interpolate",
          ["linear"],
          ["zoom"],
          1, 3,
          3, 4.5,
          5, 6.5
        ]
      }
    });

    this.addLayerSafe({
      id: LAYER_LINES,
      type: "line",
      source: SOURCE_LINES,
      paint: {
        "line-color": [
          "case",
          ["==", ["get", "entityType"], "mountain"], "#9a3412",
          "#1d4ed8"
        ],
        "line-opacity": 0.95,
        "line-width": ["interpolate", ["linear"], ["zoom"], 1, 3.5, 3, 5, 5, 7]
      }
    });

    this.addLayerSafe({
      id: LAYER_HIGHLIGHT_POLYGON,
      type: "fill",
      source: SOURCE_POLYGONS,
      filter: ["==", "id", ""],
      paint: { "fill-color": "#f59e0b", "fill-opacity": 0.56 }
    });

    this.addLayerSafe({
      id: LAYER_HIGHLIGHT_POLYGON_OUTLINE,
      type: "line",
      source: SOURCE_POLYGONS,
      filter: ["==", "id", ""],
      paint: { "line-color": "#7c2d12", "line-width": 4 }
    });

    this.addLayerSafe({
      id: LAYER_HIGHLIGHT_LINE,
      type: "line",
      source: SOURCE_LINES,
      filter: ["==", "id", ""],
      paint: {
        "line-color": [
          "case",
          ["==", ["get", "entityType"], "mountain"], "#b45309",
          "#2563eb"
        ],
        "line-opacity": 1,
        "line-width": ["interpolate", ["linear"], ["zoom"], 1, 6, 3, 8, 5, 11]
      }
    });

    this.addLayerSafe({
      id: LAYER_TARGET_LINE_CASING,
      type: "line",
      source: SOURCE_TARGET_LINE,
      paint: {
        "line-color": "#ffffff",
        "line-opacity": 1,
        "line-width": [
          "interpolate",
          ["linear"],
          ["zoom"],
          1, 14,
          3, 18,
          5, 24
        ]
      },
      layout: {
        "line-cap": "round",
        "line-join": "round"
      }
    });

    this.addLayerSafe({
      id: LAYER_TARGET_LINE,
      type: "line",
      source: SOURCE_TARGET_LINE,
      paint: {
        "line-color": [
          "case",
          ["==", ["get", "entityType"], "mountain"], "#b45309",
          "#2563eb"
        ],
        "line-opacity": 1,
        "line-blur": 0,
        "line-width": ["interpolate", ["linear"], ["zoom"], 1, 8, 3, 10, 5, 14]
      },
      layout: {
        "line-cap": "round",
        "line-join": "round"
      }
    });

    this.addLayerSafe({
      id: LAYER_HIGHLIGHT_POINT,
      type: "circle",
      source: SOURCE_POINTS,
      filter: ["==", "id", ""],
      paint: {
        "circle-color": "#f59e0b",
        "circle-radius": 13,
        "circle-opacity": 0.45,
        "circle-stroke-color": "#92400e",
        "circle-stroke-width": 2.5
      }
    });

    this.addLayerSafe({
      id: LAYER_STORY_OVERLAY_AREA,
      type: "fill",
      source: SOURCE_STORY_OVERLAYS,
      filter: ["==", ["get", "shapeType"], "area"],
      paint: {
        "fill-color": ["coalesce", ["get", "fillColor"], "#f59e0b"],
        "fill-opacity": ["coalesce", ["get", "fillOpacity"], 0.22]
      },
      layout: { visibility: "none" }
    });

    this.addLayerSafe({
      id: LAYER_STORY_OVERLAY_AREA_OUTLINE,
      type: "line",
      source: SOURCE_STORY_OVERLAYS,
      filter: ["==", ["get", "shapeType"], "area"],
      paint: {
        "line-color": ["coalesce", ["get", "outlineColor"], "#f59e0b"],
        "line-width": ["coalesce", ["get", "outlineWidth"], 3],
        "line-opacity": ["coalesce", ["get", "opacity"], 1]
      },
      layout: { visibility: "none" }
    });

    this.addLayerSafe({
      id: LAYER_STORY_OVERLAY_LINE,
      type: "line",
      source: SOURCE_STORY_OVERLAYS,
      filter: ["==", ["get", "shapeType"], "line"],
      paint: {
        "line-color": ["coalesce", ["get", "color"], "#f59e0b"],
        "line-width": ["coalesce", ["get", "width"], 5],
        "line-opacity": ["coalesce", ["get", "opacity"], 1]
      },
      layout: { "line-cap": "round", "line-join": "round", visibility: "none" }
    });

    this.addLayerSafe({
      id: LAYER_STORY_OVERLAY_ARROWHEADS,
      type: "line",
      source: SOURCE_STORY_OVERLAYS,
      filter: ["==", ["get", "shapeType"], "arrowhead"],
      paint: {
        "line-color": ["coalesce", ["get", "color"], "#f59e0b"],
        "line-width": ["coalesce", ["get", "width"], 3],
        "line-opacity": ["coalesce", ["get", "opacity"], 1]
      },
      layout: { "line-cap": "round", "line-join": "round", visibility: "none" }
    });

    if (this.canUseTextLayers()) {
      this.addLayerSafe({
        id: LAYER_STORY_OVERLAY_ARROWS,
        type: "symbol",
        source: SOURCE_STORY_OVERLAYS,
        filter: ["all", ["==", ["get", "shapeType"], "line"], ["==", ["get", "hasArrow"], 1]],
        layout: {
          "text-field": "➤",
          "text-size": ["coalesce", ["get", "arrowSize"], 16],
          "symbol-placement": "line",
          "symbol-spacing": ["coalesce", ["get", "arrowSpacing"], 90],
          "text-allow-overlap": true,
          "text-ignore-placement": true
        },
        paint: {
          "text-color": ["coalesce", ["get", "color"], "#f59e0b"],
          "text-halo-color": "rgba(255,255,255,0.75)",
          "text-halo-width": 1.1
        }
      });
    }

    if (this.canUseTextLayers()) {
      this.addLayerSafe({
        id: LAYER_HIGHLIGHT_LABEL,
        type: "symbol",
        source: SOURCE_POINTS,
        filter: ["==", "id", ""],
        layout: {
          "text-field": ["get", "name"],
          "text-size": 16,
          "text-font": ["Open Sans Bold"],
          "text-anchor": "top",
          "text-offset": [0, 1.1]
        },
        paint: {
          "text-color": "#102a43",
          "text-halo-color": "#ffffff",
          "text-halo-width": 1.6
        }
      });
    }

    this.addLayerSafe({
      id: LAYER_USA_STATE_FILL,
      type: "fill",
      source: SOURCE_USA_STATE_BORDERS,
      paint: {
        "fill-color": "#22c55e",
        "fill-opacity": 0.06
      },
      layout: { visibility: "none" }
    });

    this.addLayerSafe({
      id: LAYER_USA_STATE_BORDERS,
      type: "line",
      source: SOURCE_USA_STATE_BORDERS,
      paint: {
        "line-color": "#f8fafc",
        "line-opacity": 1,
        "line-width": 1.8
      },
      layout: { visibility: "none" }
    });

    // Ensure overlays are stacked intentionally: ranks above polygon highlights; target line at top.
    map.moveLayer(LAYER_RANK_BADGE);
    if (this.canUseTextLayers()) {
      map.moveLayer(LAYER_RANK_TEXT);
    }
    map.moveLayer(LAYER_TARGET_LINE_CASING);
    map.moveLayer(LAYER_TARGET_LINE);
    map.moveLayer(LAYER_STORY_OVERLAY_AREA);
    map.moveLayer(LAYER_STORY_OVERLAY_AREA_OUTLINE);
    map.moveLayer(LAYER_STORY_OVERLAY_LINE);
    map.moveLayer(LAYER_STORY_OVERLAY_ARROWHEADS);
    if (map.getLayer(LAYER_STORY_OVERLAY_ARROWS)) {
      map.moveLayer(LAYER_STORY_OVERLAY_ARROWS);
    }
  }

  private updateStoryOverlaySource(): void {
    if (!this.map || !this.mapLoaded) {
      return;
    }
    const source = this.map.getSource(SOURCE_STORY_OVERLAYS) as maplibregl.GeoJSONSource | undefined;
    source?.setData(this.pendingStoryOverlays);
  }

  private applyUsStateOverlayVisibility(): void {
    if (!this.map || !this.mapLoaded) {
      return;
    }
    const isUsaStatesPack = this.pendingPack?.id === "usa_states";
    const isPhysical = this.pendingMapDetail === "physical_basic" || this.pendingMapDetail === "physical_relief";
    this.syncUsaStateOverlaySource();
    this.setLayerVisibility(LAYER_USA_STATE_FILL, isUsaStatesPack ? "visible" : "none");
    this.setLayerVisibility(LAYER_USA_STATE_BORDERS, isUsaStatesPack ? "visible" : "none");
    this.setLayerPaint(LAYER_USA_STATE_FILL, "fill-opacity", isPhysical ? 0.04 : 0.06);
    this.setLayerPaint(LAYER_USA_STATE_BORDERS, "line-color", isPhysical ? "#0f3d8f" : "#f8fafc");
    this.setLayerPaint(LAYER_USA_STATE_BORDERS, "line-width", isPhysical ? 2.2 : 1.8);
    this.setLayerPaint(LAYER_POLYGON_OUTLINE, "line-color", "#0b5560");
    this.setLayerPaint(LAYER_POLYGON_OUTLINE, "line-width", 2.5);
  }

  private ensureUsaStateOverlayData(): Promise<void> {
    if (this.usaStatesGeoJson) {
      this.syncUsaStateOverlaySource();
      return Promise.resolve();
    }
    if (this.usaStatesGeoJsonRequest) {
      return this.usaStatesGeoJsonRequest;
    }

    this.usaStatesGeoJsonRequest = fetch("./data/source/us-states.geojson", { cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`Failed to load us-states overlay (${response.status})`);
        }
        const raw = (await response.json()) as FeatureCollection;
        const normalized = this.normalizeFeatureCollectionLongitudes(raw);
        this.usaStatesGeoJson = normalized;
        if (!this.map || !this.mapLoaded) {
          return;
        }
        const source = this.map.getSource(SOURCE_USA_STATE_BORDERS) as maplibregl.GeoJSONSource | undefined;
        source?.setData(this.usaStatesGeoJson);
      })
      .catch((error) => {
        console.error(error);
      })
      .finally(() => {
        this.usaStatesGeoJsonRequest = null;
      });

    return this.usaStatesGeoJsonRequest;
  }

  private syncUsaStateOverlaySource(): void {
    if (!this.map || !this.mapLoaded || !this.usaStatesGeoJson) {
      return;
    }
    const source = this.map.getSource(SOURCE_USA_STATE_BORDERS) as maplibregl.GeoJSONSource | undefined;
    source?.setData(this.usaStatesGeoJson);
  }

  private canUseTextLayers(): boolean {
    return Boolean(this.map?.getStyle()?.glyphs);
  }

  private addLayerSafe(layer: { id: string } & Record<string, unknown>): void {
    if (!this.map || this.map.getLayer(layer.id)) {
      return;
    }
    try {
      this.map.addLayer(layer as never);
    } catch (error) {
      console.error(`Failed adding layer ${layer.id}`, error);
    }
  }

  private normalizeFeatureCollectionLongitudes(data: FeatureCollection): FeatureCollection {
    const wrapLongitude = (lon: number): number => ((((lon + 180) % 360) + 360) % 360) - 180;
    const normalizeCoords = (node: unknown): unknown => {
      if (!Array.isArray(node)) {
        return node;
      }
      if (typeof node[0] === "number" && typeof node[1] === "number") {
        return [wrapLongitude(node[0]), node[1]];
      }
      return node.map((child) => normalizeCoords(child));
    };

    return {
      ...data,
      features: (data.features ?? []).map((feature) => ({
        ...feature,
        geometry: feature.geometry
          ? {
              ...feature.geometry,
              coordinates: normalizeCoords((feature.geometry as { coordinates: unknown }).coordinates) as never
            }
          : feature.geometry
      }))
    };
  }

  private bindInteractionHandlers(map: MapLibreMap): void {
    map.off("click", this.handleMapClick);
    map.on("click", this.handleMapClick);
  }

  private setLayerVisibility(layerId: string, visibility: "visible" | "none"): void {
    if (!this.map?.getLayer(layerId)) {
      return;
    }
    this.map.setLayoutProperty(layerId, "visibility", visibility);
  }

  private setLayerPaint(layerId: string, property: string, value: unknown): void {
    if (!this.map?.getLayer(layerId)) {
      return;
    }
    this.map.setPaintProperty(layerId, property, value as never);
  }

  private setLayerFilter(layerId: string, filter: unknown): void {
    if (!this.map?.getLayer(layerId)) {
      return;
    }
    this.map.setFilter(layerId, filter as never);
  }

  private handleMapClick = (event: maplibregl.MapMouseEvent): void => {
    if (!this.entityClickHandler || !this.mapLoaded || !this.map || this.pendingMode !== "learn") {
      return;
    }

    const tapRadius = this.coarsePointer ? 20 : 2;
    const queryTarget: [maplibregl.PointLike, maplibregl.PointLike] | maplibregl.PointLike =
      tapRadius > 0
        ? [
            [event.point.x - tapRadius, event.point.y - tapRadius],
            [event.point.x + tapRadius, event.point.y + tapRadius]
          ]
        : event.point;
    const features = this.map.queryRenderedFeatures(queryTarget as never, {
      layers: [
        LAYER_RANK_BADGE,
        LAYER_RANK_TEXT,
        LAYER_HIGHLIGHT_POINT,
        LAYER_POINTS,
        LAYER_HIGHLIGHT_LINE,
        LAYER_LINES,
        LAYER_POLYGONS
      ]
    });
    const first = features[0];
    const id = first?.properties?.id as string | undefined;
    if (!id) {
      return;
    }

    this.entityClickHandler(id);
  };

  private toPointFeature(entity: Entity): Feature {
    const rank = typeof entity.packMeta?.rank === "number" ? entity.packMeta.rank : undefined;
    return {
      type: "Feature",
      id: entity.id,
      geometry: { type: "Point", coordinates: entity.labelPoint },
      properties: {
        id: entity.id,
        name: entity.name,
        entityType: entity.type,
        geometryType: "point",
        mastery: this.pendingMasteryById[entity.id] ?? "not_learned",
        rank
      } satisfies EntityFeatureProps
    };
  }

  private toRankPointFeature(entity: Entity): Feature {
    return {
      type: "Feature",
      id: entity.id,
      geometry: { type: "Point", coordinates: entity.labelPoint },
      properties: {
        id: entity.id,
        name: entity.name,
        rank: entity.packMeta?.rank ?? 0
      } satisfies RankFeatureProps
    };
  }

  private toGeometryFeature(entity: Entity): Feature {
    return {
      type: "Feature",
      id: entity.id,
      geometry: entity.geometry as Geometry,
      properties: {
        id: entity.id,
        name: entity.name,
        entityType: entity.type,
        geometryType: entity.geometryType,
        mastery: this.pendingMasteryById[entity.id] ?? "not_learned"
      } satisfies EntityFeatureProps
    };
  }

  private applyPackBounds(pack: Pack): void {
    if (!this.map) {
      return;
    }

    if (pack.id.startsWith("europe_")) {
      this.map.setMaxBounds([
        [-25, 34],
        [45, 72]
      ]);
      this.map.setMinZoom(2.8);
      return;
    }

    this.map.setMaxBounds(null);
    this.map.setMinZoom(0.5);
  }

  private renderPointStatusMarkers(): void {
    this.removeDanglingMarkerElements([".status-marker"]);
    for (const marker of this.pointStatusMarkers) {
      marker.remove();
    }
    this.pointStatusMarkers = [];
    this.pointStatusMarkerByEntityId.clear();
    if (!this.map || !this.mapLoaded) {
      return;
    }
    if (this.pendingMode !== "learn") {
      return;
    }
    for (const entity of this.pendingEntities) {
      const hasRankBadge = this.pendingMode === "learn" && typeof entity.packMeta?.rank === "number";
      // Polygon entities are visible/clickable directly on the map; skip point dots to avoid visual clutter.
      if (entity.geometryType === "polygon" && this.pendingShowPolygons && !hasRankBadge) {
        continue;
      }
      const mastery = this.pendingMasteryById[entity.id] ?? "not_learned";
      const color = mastery === "mastered" ? "#16a34a" : mastery === "learning" ? "#d97706" : "#dc2626";
      const border = mastery === "mastered" ? "#14532d" : mastery === "learning" ? "#7c2d12" : "#7f1d1d";
      const baseSize = mastery === "mastered" ? 18 : mastery === "learning" ? 14 : 11;
      const rankedSize = hasRankBadge ? 28 : baseSize;
      const size = this.coarsePointer ? Math.max(rankedSize + 8, 20) : rankedSize;

      const el = document.createElement("div");
      el.className = "status-marker";
      el.style.width = `${size}px`;
      el.style.height = `${size}px`;
      el.style.borderRadius = entity.geometryType === "line" ? "5px" : "999px";
      el.style.background = color;
      el.style.border = `2px solid ${border}`;
      el.style.boxShadow = "0 1px 4px rgba(0,0,0,0.25)";
      el.style.display = "flex";
      el.style.alignItems = "center";
      el.style.justifyContent = "center";
      el.style.color = "#fff";
      el.style.fontSize = "11px";
      el.style.fontWeight = "700";
      el.style.cursor = "pointer";
      if (hasRankBadge) {
        const rank = entity.packMeta?.rank ?? 0;
        const palette = this.getRankMarkerPalette(rank);
        el.classList.add("status-marker--ranked");
        el.classList.add(`status-marker--rank-${this.getRankTier(rank)}`);
        el.style.background = palette.background;
        el.style.border = `2px solid ${palette.border}`;
        el.style.color = palette.text;
        el.style.boxShadow = palette.shadow;
        el.textContent = `${entity.packMeta?.rank}`;
      } else if (mastery === "mastered") {
        el.classList.add("status-marker--mastered");
        el.textContent = "✓";
      } else if (entity.geometryType === "line") {
        el.textContent = this.coarsePointer ? "" : "≈";
      }
      if (this.recentlyMasteredIds.has(entity.id)) {
        el.classList.add("status-marker--pulse");
      }
      el.addEventListener("click", (event) => {
        event.stopPropagation();
        if (this.pendingMode === "learn" && this.entityClickHandler) {
          this.entityClickHandler(entity.id);
        }
      });

      const marker = new maplibregl.Marker({ element: el }).setLngLat(entity.labelPoint).addTo(this.map);
      this.pointStatusMarkers.push(marker);
      this.pointStatusMarkerByEntityId.set(entity.id, marker);
    }
    this.recentlyMasteredIds.clear();
  }

  private renderHighlightedMarkers(): void {
    this.removeDanglingMarkerElements([".target-dot", ".highlighted-entity-label"]);
    this.highlightedDotMarker?.remove();
    this.highlightedDotMarker = null;
    this.highlightedLabelMarker?.remove();
    this.highlightedLabelMarker = null;
    for (const marker of this.highlightedRiverMarkers) {
      marker.remove();
    }
    this.highlightedRiverMarkers = [];
    if (!this.map || !this.mapLoaded) {
      return;
    }

    if (!this.pendingHighlightedEntityId) {
      return;
    }

    const target = this.pendingEntities.find((entity) => entity.id === this.pendingHighlightedEntityId);
    if (!target) {
      return;
    }

    if (target.geometryType === "point" || target.geometryType === "polygon") {
      const dot = document.createElement("div");
      dot.className = `target-dot target-dot--${this.pendingTargetMarkerShape} ${
        this.pendingMode === "quiz" ? "target-dot--quiz" : "target-dot--learn"
      }`;
      dot.style.setProperty("--target-accent", this.getTargetMarkerAccentColor(this.pendingTargetMarkerColor));
      const rankBadge =
        this.pendingMode === "learn" && target.packMeta?.rank && !this.hasRankedLearnMarkers()
          ? `<span class="target-dot-rank target-dot-rank--${this.getRankTier(target.packMeta.rank)}">${target.packMeta.rank}</span>`
          : "";
      dot.innerHTML = `<span class="target-dot-ping"></span><span class="target-dot-core"></span>${rankBadge}`;
      this.highlightedDotMarker = new maplibregl.Marker({ element: dot }).setLngLat(target.labelPoint).addTo(this.map);
    }
    if (target.geometryType === "line" && target.geometry?.type === "LineString") {
      const isRiverLine = target.type === "river";
      const arrowColor = isRiverLine ? "#2563eb" : "#b45309";
      const anchors = this.sampleLineAnchors(target.geometry.coordinates as [number, number][], 12);
      for (const anchor of anchors) {
        const markerRoot = document.createElement("div");
        markerRoot.style.width = "0";
        markerRoot.style.height = "0";

        const arrowWrap = document.createElement("div");
        arrowWrap.style.width = "0";
        arrowWrap.style.height = "0";
        arrowWrap.style.marginLeft = "-7px";
        arrowWrap.style.marginTop = "-7px";
        arrowWrap.style.transformOrigin = "center";
        arrowWrap.style.transform = `rotate(${anchor.angleDeg}deg)`;
        arrowWrap.style.filter = "drop-shadow(0 1px 2px rgba(0,0,0,0.25))";

        const back = document.createElement("div");
        back.style.position = "absolute";
        back.style.left = "0";
        back.style.top = "0";
        back.style.width = "0";
        back.style.height = "0";
        back.style.borderTop = "6px solid transparent";
        back.style.borderBottom = "6px solid transparent";
        back.style.borderLeft = "12px solid #ffffff";

        const front = document.createElement("div");
        front.style.position = "absolute";
        front.style.left = "1px";
        front.style.top = "1px";
        front.style.width = "0";
        front.style.height = "0";
        front.style.borderTop = "5px solid transparent";
        front.style.borderBottom = "5px solid transparent";
        front.style.borderLeft = `10px solid ${arrowColor}`;

        arrowWrap.append(back, front);
        markerRoot.append(arrowWrap);

        const marker = new maplibregl.Marker({ element: markerRoot }).setLngLat(anchor.point).addTo(this.map);
        this.highlightedRiverMarkers.push(marker);
      }
    }
    if (this.pendingMode === "learn") {
      const label = document.createElement("div");
      label.className = "highlighted-entity-label";
      const rankPrefix = target.packMeta?.rank ? `#${target.packMeta.rank} ` : "";
      label.textContent = `${rankPrefix}${target.name}`;
      label.style.padding = "4px 8px";
      label.style.borderRadius = "8px";
      label.style.fontSize = "14px";
      label.style.fontWeight = "700";
      label.style.background = "rgba(255,255,255,0.92)";
      label.style.color = "#102a43";
      label.style.border = "1px solid rgba(16,42,67,0.25)";
      label.style.boxShadow = "0 2px 6px rgba(0,0,0,0.2)";
      this.highlightedLabelMarker = new maplibregl.Marker({ element: label, offset: [0, -48] })
        .setLngLat(target.labelPoint)
        .addTo(this.map);
    }
  }

  private getTargetMarkerAccentColor(color: TargetMarkerColor): string {
    switch (color) {
      case "gold":
        return "#f59e0b";
      case "pink":
        return "#ec4899";
      case "lime":
        return "#84cc16";
      case "violet":
        return "#8b5cf6";
      case "orange":
        return "#f97316";
      case "teal":
        return "#14b8a6";
      case "cyan":
      default:
        return "#22d3ee";
    }
  }

  private getRankTier(rank: number): "gold" | "silver" | "bronze" | "base" {
    if (rank === 1) {
      return "gold";
    }
    if (rank === 2) {
      return "silver";
    }
    if (rank === 3) {
      return "bronze";
    }
    return "base";
  }

  private getRankMarkerPalette(rank: number): {
    background: string;
    border: string;
    text: string;
    shadow: string;
  } {
    const tier = this.getRankTier(rank);
    if (tier === "gold") {
      return {
        background: "linear-gradient(145deg, #fde68a, #f59e0b)",
        border: "#92400e",
        text: "#422006",
        shadow: "0 2px 10px rgba(146, 64, 14, 0.42), 0 0 0 2px rgba(255,255,255,0.75) inset"
      };
    }
    if (tier === "silver") {
      return {
        background: "linear-gradient(145deg, #e5e7eb, #94a3b8)",
        border: "#334155",
        text: "#0f172a",
        shadow: "0 2px 10px rgba(15, 23, 42, 0.35), 0 0 0 2px rgba(255,255,255,0.75) inset"
      };
    }
    if (tier === "bronze") {
      return {
        background: "linear-gradient(145deg, #fdba74, #b45309)",
        border: "#7c2d12",
        text: "#2f1308",
        shadow: "0 2px 10px rgba(124, 45, 18, 0.4), 0 0 0 2px rgba(255,255,255,0.7) inset"
      };
    }
    return {
      background: "linear-gradient(145deg, #1e293b, #0f172a)",
      border: "#cbd5e1",
      text: "#f8fafc",
      shadow: "0 2px 10px rgba(2, 6, 23, 0.45), 0 0 0 1px rgba(255,255,255,0.35) inset"
    };
  }

  private updateTargetLineData(entityId: string | null): void {
    if (!this.map || !this.mapLoaded) {
      return;
    }

    const targetLineSource = this.map.getSource(SOURCE_TARGET_LINE) as maplibregl.GeoJSONSource | undefined;
    if (!targetLineSource) {
      return;
    }

    const target = entityId
      ? this.pendingEntities.find((entity) => entity.id === entityId && entity.geometryType === "line" && entity.geometry)
      : null;

    if (!target) {
      targetLineSource.setData({ type: "FeatureCollection", features: [] });
      return;
    }

    targetLineSource.setData({
      type: "FeatureCollection",
      features: [this.toGeometryFeature(target)]
    } as FeatureCollection);
  }

  private hasRankedLearnMarkers(): boolean {
    return (
      this.pendingMode === "learn" &&
      this.pendingEntities.some((entity) => typeof entity.packMeta?.rank === "number")
    );
  }

  private removeDanglingMarkerElements(selectors: string[]): void {
    if (!this.map) {
      return;
    }
    const container = this.map.getContainer();
    for (const selector of selectors) {
      for (const el of container.querySelectorAll(selector)) {
        el.remove();
      }
    }
  }


  private sampleLineAnchors(
    coords: [number, number][],
    maxPoints: number
  ): Array<{ point: [number, number]; angleDeg: number }> {
    if (coords.length <= 1) {
      return coords.map((point) => ({ point, angleDeg: 0 }));
    }

    const dense: Array<{ point: [number, number]; angleDeg: number }> = [];
    for (let i = 0; i < coords.length - 1; i += 1) {
      const [x1, y1] = coords[i];
      const [x2, y2] = coords[i + 1];
      const angleDeg = (Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI;
      for (let step = 0; step < 8; step += 1) {
        const t = step / 8;
        dense.push({
          point: [x1 + (x2 - x1) * t, y1 + (y2 - y1) * t],
          angleDeg
        });
      }
    }
    dense.push({ point: coords[coords.length - 1], angleDeg: 0 });

    if (dense.length <= maxPoints) {
      return dense;
    }

    const sampled: Array<{ point: [number, number]; angleDeg: number }> = [];
    const stride = (dense.length - 1) / (maxPoints - 1);
    for (let i = 0; i < maxPoints; i += 1) {
      sampled.push(dense[Math.round(i * stride)]);
    }
    return sampled;
  }

}
