"use client";

import { useEffect, useRef, useState } from "react";
import { Maximize2 } from "lucide-react";
import { TYPE_STYLE } from "./nodeIcons";

export interface MapPoint {
  key: string;
  name: string;
  lat: number;
  lng: number;
  count: number;
  /** Dominant entity label, or null when mixed. */
  label?: string | null;
}

/**
 * Leaflet map for stored coordinates only. Tiles come from OpenStreetMap
 * (no key, no account); if tiles are unreachable the directory below keeps
 * working and a notice is shown. Markers are never invented — points with
 * missing or invalid coordinates never reach this component.
 */
export default function LocationMap({
  points,
  selectedKey = null,
  onSelect,
  onTilesDown,
}: {
  points: MapPoint[];
  selectedKey?: string | null;
  onSelect: (key: string | null) => void;
  onTilesDown: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const mapRef = useRef<import("leaflet").Map | null>(null);
  const layerRef = useRef<import("leaflet").LayerGroup | null>(null);
  const interactedRef = useRef(false);
  const [ready, setReady] = useState(false);
  const cbRef = useRef({ onSelect, onTilesDown });
  cbRef.current = { onSelect, onTilesDown };

  // Mount once.
  useEffect(() => {
    if (!ref.current || mapRef.current) return;
    let cancelled = false;
    (async () => {
      const L = await import("leaflet");
      await import("leaflet/dist/leaflet.css");
      if (cancelled || !ref.current) return;
      const map = L.map(ref.current, { zoomControl: true, attributionControl: true }).setView([20, 0], 2);
      const tiles = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      });
      let failures = 0;
      tiles.on("tileerror", () => {
        failures += 1;
        if (failures === 3) cbRef.current.onTilesDown();
      });
      tiles.addTo(map);
      layerRef.current = L.layerGroup().addTo(map);
      map.on("movestart", () => {
        interactedRef.current = true;
      });
      mapRef.current = map;
      const ro = new ResizeObserver(() => map.invalidateSize());
      ro.observe(ref.current);
      (map as unknown as { _ro?: ResizeObserver })._ro = ro;
      setReady(true);
    })();
    return () => {
      cancelled = true;
      (mapRef.current as unknown as { _ro?: ResizeObserver } | null)?._ro?.disconnect();
      mapRef.current?.remove();
      mapRef.current = null;
    };
  }, []);

  // Sync markers.
  useEffect(() => {
    if (!ready || !mapRef.current || !layerRef.current) return;
    (async () => {
      const L = await import("leaflet");
      const layer = layerRef.current!;
      layer.clearLayers();
      const bounds: Array<[number, number]> = [];
      for (const p of points) {
        const color = p.label && TYPE_STYLE[p.label] ? TYPE_STYLE[p.label]!.color : "#4b5563";
        const selected = p.key === selectedKey;
        const marker = L.circleMarker([p.lat, p.lng], {
          radius: 8 + 2 * Math.sqrt(Math.max(p.count - 1, 0)),
          color: selected ? "#0f172a" : color,
          weight: selected ? 3 : 2,
          fillColor: color,
          fillOpacity: selected ? 1 : 0.75,
        });
        marker.bindTooltip(`${p.name} · ${p.count} entit${p.count === 1 ? "y" : "ies"}`, { direction: "top" });
        marker.on("click", () => cbRef.current.onSelect(p.key));
        marker.addTo(layer);
        bounds.push([p.lat, p.lng]);
      }
      if (bounds.length > 0 && !interactedRef.current) {
        mapRef.current!.fitBounds(L.latLngBounds(bounds).pad(0.35));
      }
    })();
  }, [points, selectedKey, ready]);

  const fit = () => {
    const map = mapRef.current;
    if (!map || points.length === 0) return;
    interactedRef.current = false;
    (async () => {
      const L = await import("leaflet");
      map.fitBounds(L.latLngBounds(points.map((p) => [p.lat, p.lng] as [number, number])).pad(0.35));
    })();
  };

  return (
    <div className="graph-wrap map-wrap">
      <div ref={ref} className="map-canvas" />
      <div className="graph-actions">
        <button type="button" className="btn-sm" onClick={fit} disabled={points.length === 0} title="Fit to markers">
          <Maximize2 size={13} /> Fit
        </button>
      </div>
    </div>
  );
}
