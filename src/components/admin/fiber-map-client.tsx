"use client";

import "leaflet/dist/leaflet.css";
import L from "leaflet";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Box,
  Cable,
  Layers,
  Loader2,
  MapPin,
  MousePointerClick,
  Plus,
  RefreshCw,
  Router,
  Search,
  Spline,
  Trash2,
  Undo2,
  Users,
  Wrench,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { PageHeader } from "@/src/components/admin/page-header";
import { Badge } from "@/src/components/ui/badge";
import { Button } from "@/src/components/ui/button";
import { Card, CardContent } from "@/src/components/ui/card";
import { Input, Textarea } from "@/src/components/ui/input";
import { Select } from "@/src/components/ui/select";
import { cn } from "@/src/lib/utils";
import {
  computeSplitterPowers,
  formatDbm,
  type SplitterPowerNode,
  type SplitterPowerResult,
} from "@/src/lib/fiber-loss";
import type {
  FiberCable,
  FiberCore,
  FiberCustomerMarker,
  FiberFdb,
  FiberMaintenance,
  FiberMapPayload,
  FiberOdf,
  FiberOltDevice,
  FiberOutage,
  FiberPole,
  FiberSplitterPort,
  GeoJsonLineString,
} from "@/src/lib/fiber-types";

type ToolMode = "select" | "add_node" | "draw_cable";
type NodeKindOption =
  | "fdb"
  | "pole"
  | "odf"
  | "outage"
  | "maintenance"
  | "customer_location"
  | "olt_location";

type SelectedEntity =
  | { kind: "olt"; item: FiberOltDevice }
  | { kind: "odf"; item: FiberOdf }
  | { kind: "pole"; item: FiberPole }
  | { kind: "fdb"; item: FiberFdb }
  | { kind: "cable"; item: FiberCable }
  | { kind: "customer"; item: FiberCustomerMarker }
  | { kind: "outage"; item: FiberOutage }
  | { kind: "maintenance"; item: FiberMaintenance };

type LayerKey =
  | "olts"
  | "odfs"
  | "poles"
  | "fdbs"
  | "cables"
  | "customers"
  | "outages"
  | "maintenance";

const TILE_LAYERS = {
  osm: {
    label: "OpenStreetMap",
    url: "https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution: "&copy; OpenStreetMap contributors",
  },
  dark: {
    label: "Dark",
    url: "https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png",
    attribution: "&copy; OpenStreetMap &copy; CARTO",
  },
  sat: {
    label: "Satellite",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution: "Tiles &copy; Esri",
  },
} as const;

const CABLE_COLORS: Record<string, string> = {
  backbone: "#7c3aed",
  feeder: "#2563eb",
  distribution: "#0891b2",
  drop: "#10b981",
};

const STATUS_BADGE: Record<string, string> = {
  active: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  online: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  available: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
  occupied: "bg-blue-100 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300",
  reserved: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  unpaid: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  overdue: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  maintenance: "bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-300",
  damaged: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  suspended: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  disconnected: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  inactive: "bg-slate-200 text-slate-700 dark:bg-slate-700 dark:text-slate-200",
  open: "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300",
  resolved: "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300",
};

function makeMarkerIcon(bg: string, label: string, size = 28, ring = "#ffffff") {
  return L.divIcon({
    className: "fiber-gis-marker",
    html: `<div style="width:${size}px;height:${size}px;border-radius:9999px;background:${bg};border:2.5px solid ${ring};box-shadow:0 3px 10px rgba(15,23,42,0.3);display:flex;align-items:center;justify-content:center;color:#fff;font-size:10px;font-weight:800;line-height:1;">${label}</div>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
  });
}

function customerColor(c: FiberCustomerMarker): string {
  if (c.rx_power !== null && c.rx_power <= -35) return "#e11d48"; // LOS
  if (c.status === "active") {
    if (c.rx_power !== null && c.rx_power < -27) return "#f59e0b"; // Low signal
    return "#10b981";
  }
  if (c.status === "unpaid" || c.status === "overdue") return "#f59e0b";
  return "#64748b";
}

function formatMeters(m: number | null) {
  if (m === null || !Number.isFinite(m)) return "—";
  if (m >= 1000) return `${(m / 1000).toFixed(2)} km`;
  return `${Math.round(m)} m`;
}

export function FiberMapClient() {
  const mapElRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
  const dataLayerRef = useRef<L.LayerGroup | null>(null);
  const drawLayerRef = useRef<L.LayerGroup | null>(null);
  const didFitRef = useRef(false);

  const [data, setData] = useState<FiberMapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "active" | "issues">("all");
  const [tileKey, setTileKey] = useState<keyof typeof TILE_LAYERS>("osm");
  const [layersOpen, setLayersOpen] = useState(false);
  const [layers, setLayers] = useState<Record<LayerKey, boolean>>({
    olts: true,
    odfs: true,
    poles: true,
    fdbs: true,
    cables: true,
    customers: true,
    outages: true,
    maintenance: true,
  });

  const [toolMode, setToolMode] = useState<ToolMode>("select");
  const [nodeKind, setNodeKind] = useState<NodeKindOption>("fdb");
  const [pickedLatLng, setPickedLatLng] = useState<{ lat: number; lng: number } | null>(null);
  const [draftPoints, setDraftPoints] = useState<Array<[number, number]>>([]); // [lat, lng]
  const [cableModalOpen, setCableModalOpen] = useState(false);

  const [selected, setSelected] = useState<SelectedEntity | null>(null);
  const [cableCores, setCableCores] = useState<FiberCore[]>([]);
  const [coresLoading, setCoresLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  // Add node form state
  const [nodeForm, setNodeForm] = useState<Record<string, string>>({
    code: "",
    name: "",
    label: "",
    address: "",
    notes: "",
    pole_type: "distribution",
    severity: "high",
    status: "active",
    capacity: "16",
    customer_id: "",
    olt_id: "",
    pon_port_id: "",
  });

  // Add splitter / cassette form (inside FDB drawer)
  const [splitterForm, setSplitterForm] = useState({
    code: "",
    split_ratio: "1:8",
    output_count: "8",
    technology: "FBT",
    ratio: "",
    fdb_id: "",
    parent_key: "",
  });

  // Add cable form state
  const [cableForm, setCableForm] = useState({
    code: "",
    name: "",
    cable_type: "distribution",
    installation_type: "aerial",
    core_count: "12",
    status: "active",
    notes: "",
  });

  const loadMap = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/fiber/map", { cache: "no-store" });
      const payload = await res.json();
      if (!res.ok) throw new Error(payload.error ?? "Failed to load fiber map.");
      setData(payload as FiberMapPayload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load fiber map.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMap();
  }, [loadMap]);

  // Keep selected entity fresh after reloads
  useEffect(() => {
    if (!data || !selected) return;
    if (selected.kind === "fdb") {
      const fresh = data.fdbs.find((f) => f.id === selected.item.id);
      if (fresh) setSelected({ kind: "fdb", item: fresh });
    } else if (selected.kind === "cable") {
      const fresh = data.cables.find((c) => c.id === selected.item.id);
      if (fresh) setSelected({ kind: "cable", item: fresh });
    } else if (selected.kind === "customer") {
      const fresh =
        data.customers.find((c) => c.id === selected.item.id) ??
        data.unplacedCustomers.find((c) => c.id === selected.item.id);
      if (fresh) setSelected({ kind: "customer", item: fresh });
    } else if (selected.kind === "olt") {
      const fresh = data.olts.find((o) => o.id === selected.item.id);
      if (fresh) setSelected({ kind: "olt", item: fresh });
    } else if (selected.kind === "outage") {
      const fresh = data.outages.find((o) => o.id === selected.item.id);
      if (fresh) setSelected({ kind: "outage", item: fresh });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  // Load cores when a cable is selected
  useEffect(() => {
    if (selected?.kind !== "cable") {
      setCableCores([]);
      return;
    }
    let cancelled = false;
    setCoresLoading(true);
    fetch(`/api/fiber/cores?cableId=${selected.item.id}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((res) => {
        if (!cancelled) setCableCores(res.cores ?? []);
      })
      .catch(() => {
        if (!cancelled) setCableCores([]);
      })
      .finally(() => {
        if (!cancelled) setCoresLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selected?.kind, selected?.kind === "cable" ? selected.item.id : null]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!mapElRef.current || mapRef.current) return;
    const map = L.map(mapElRef.current, {
      center: [13.41, 122.56],
      zoom: 6,
      zoomControl: true,
    });
    const tile = L.tileLayer(TILE_LAYERS.osm.url, {
      attribution: TILE_LAYERS.osm.attribution,
      maxZoom: 19,
    }).addTo(map);
    dataLayerRef.current = L.layerGroup().addTo(map);
    drawLayerRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    tileRef.current = tile;

    return () => {
      map.remove();
      mapRef.current = null;
      tileRef.current = null;
      dataLayerRef.current = null;
      drawLayerRef.current = null;
    };
  }, []);

  // Swap tile layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileRef.current) {
      map.removeLayer(tileRef.current);
    }
    const cfg = TILE_LAYERS[tileKey];
    tileRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: 19,
    }).addTo(map);
  }, [tileKey]);

  // Map click handler for Add Node & Draw Cable modes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const onClick = (ev: L.LeafletMouseEvent) => {
      const lat = Math.round(ev.latlng.lat * 1_000_000) / 1_000_000;
      const lng = Math.round(ev.latlng.lng * 1_000_000) / 1_000_000;
      if (toolMode === "add_node") {
        setPickedLatLng({ lat, lng });
      } else if (toolMode === "draw_cable") {
        setDraftPoints((prev) => [...prev, [lat, lng]]);
      }
    };
    map.on("click", onClick);
    map.getContainer().style.cursor = toolMode === "select" ? "" : "crosshair";
    return () => {
      map.off("click", onClick);
    };
  }, [toolMode]);

  // Render draw preview polyline
  useEffect(() => {
    const layer = drawLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (draftPoints.length === 1) {
      L.circleMarker(draftPoints[0], {
        radius: 6,
        color: "#2563eb",
        fillColor: "#3b82f6",
        fillOpacity: 1,
      }).addTo(layer);
    } else if (draftPoints.length >= 2) {
      L.polyline(draftPoints, {
        color: "#2563eb",
        weight: 4,
        dashArray: "8 6",
      }).addTo(layer);
      for (const pt of draftPoints) {
        L.circleMarker(pt, {
          radius: 4,
          color: "#1d4ed8",
          fillColor: "#fff",
          fillOpacity: 1,
          weight: 2,
        }).addTo(layer);
      }
    }
    if (pickedLatLng) {
      L.circleMarker([pickedLatLng.lat, pickedLatLng.lng], {
        radius: 8,
        color: "#2563eb",
        fillColor: "#3b82f6",
        fillOpacity: 0.4,
      }).addTo(layer);
    }
  }, [draftPoints, pickedLatLng]);

  const query = search.trim().toLowerCase();
  const matchesQuery = useCallback(
    (...values: Array<string | null | undefined>) => {
      if (!query) return true;
      return values.some((v) => v && v.toLowerCase().includes(query));
    },
    [query],
  );

  // Render all real assets & cables onto Leaflet layer group
  useEffect(() => {
    const map = mapRef.current;
    const layer = dataLayerRef.current;
    if (!map || !layer || !data) return;
    layer.clearLayers();

    const bounds: Array<[number, number]> = [];

    if (layers.cables) {
      for (const cable of data.cables) {
        if (!cable.geometry_geojson || cable.geometry_geojson.coordinates.length < 2) continue;
        if (!matchesQuery(cable.code, cable.name, cable.cable_type)) continue;
        if (statusFilter === "active" && cable.status !== "active") continue;
        if (statusFilter === "issues" && cable.status !== "damaged" && cable.status !== "maintenance") continue;

        const latlngs: Array<[number, number]> = cable.geometry_geojson.coordinates.map(
          ([lng, lat]) => [lat, lng],
        );
        latlngs.forEach((p) => bounds.push(p));
        const isDamaged = cable.status === "damaged";
        const color = isDamaged ? "#e11d48" : CABLE_COLORS[cable.cable_type] ?? "#0891b2";
        const poly = L.polyline(latlngs, {
          color,
          weight: cable.cable_type === "backbone" || cable.cable_type === "feeder" ? 5 : 3.5,
          opacity: 0.88,
          dashArray: cable.installation_type === "underground" ? "8 6" : undefined,
        });
        poly.bindTooltip(
          `<strong>${cable.code}</strong> · ${cable.name}<br/>${cable.core_count} cores · ${formatMeters(cable.length_meters)}`,
          { sticky: true },
        );
        poly.on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          setSelected({ kind: "cable", item: cable });
        });
        poly.addTo(layer);
      }
    }

    if (layers.poles) {
      for (const pole of data.poles) {
        if (!matchesQuery(pole.code, pole.label, pole.address)) continue;
        if (statusFilter === "active" && pole.status !== "active") continue;
        if (statusFilter === "issues" && pole.status === "active") continue;
        bounds.push([pole.latitude, pole.longitude]);
        const m = L.marker([pole.latitude, pole.longitude], {
          icon: makeMarkerIcon("#475569", "P", 22),
        });
        m.bindTooltip(`Pole ${pole.code}`);
        m.on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          setSelected({ kind: "pole", item: pole });
        });
        m.addTo(layer);
      }
    }

    if (layers.odfs) {
      for (const odf of data.odfs) {
        if (odf.latitude === null || odf.longitude === null) continue;
        if (!matchesQuery(odf.code, odf.name, odf.address)) continue;
        bounds.push([odf.latitude, odf.longitude]);
        const m = L.marker([odf.latitude, odf.longitude], {
          icon: makeMarkerIcon("#6366f1", "DF", 28),
        });
        m.bindTooltip(`ODF ${odf.code} · ${odf.name}`);
        m.on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          setSelected({ kind: "odf", item: odf });
        });
        m.addTo(layer);
      }
    }

    if (layers.olts) {
      for (const olt of data.olts) {
        if (olt.latitude === null || olt.longitude === null) continue;
        if (!matchesQuery(olt.device_name, olt.management_ip, olt.model)) continue;
        bounds.push([olt.latitude, olt.longitude]);
        const online = olt.connection_status === "online";
        const m = L.marker([olt.latitude, olt.longitude], {
          icon: makeMarkerIcon(online ? "#1d4ed8" : "#e11d48", "OLT", 34),
        });
        m.bindTooltip(`${olt.device_name} (${olt.connection_status ?? "unknown"})`);
        m.on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          setSelected({ kind: "olt", item: olt });
        });
        m.addTo(layer);
      }
    }

    if (layers.fdbs) {
      for (const fdb of data.fdbs) {
        if (!matchesQuery(fdb.code, fdb.name, fdb.address)) continue;
        if (statusFilter === "active" && fdb.status !== "active") continue;
        if (statusFilter === "issues" && fdb.status === "active") continue;
        bounds.push([fdb.latitude, fdb.longitude]);
        const m = L.marker([fdb.latitude, fdb.longitude], {
          icon: makeMarkerIcon("#0284c7", "FDB", 30),
        });
        m.bindTooltip(
          `<strong>${fdb.code}</strong> · ${fdb.name}<br/>Ports: ${fdb.used_ports}/${fdb.total_ports}`,
        );
        m.on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          setSelected({ kind: "fdb", item: fdb });
        });
        m.addTo(layer);
      }
    }

    if (layers.customers) {
      for (const cust of data.customers) {
        if (cust.latitude === null || cust.longitude === null) continue;
        if (!matchesQuery(cust.full_name, cust.pppoe_username, cust.account_number, cust.olt_onu_serial, cust.address)) {
          continue;
        }
        const hasIssue =
          cust.status !== "active" || (cust.rx_power !== null && cust.rx_power < -27);
        if (statusFilter === "active" && hasIssue) continue;
        if (statusFilter === "issues" && !hasIssue) continue;

        bounds.push([cust.latitude, cust.longitude]);
        const color = customerColor(cust);
        const m = L.marker([cust.latitude, cust.longitude], {
          icon: makeMarkerIcon(color, "●", 18),
        });
        m.bindTooltip(
          `<strong>${cust.full_name}</strong><br/>${cust.pppoe_username}${cust.rx_power !== null ? ` · RX ${cust.rx_power.toFixed(1)} dBm` : ""}`,
        );
        m.on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          setSelected({ kind: "customer", item: cust });
        });
        m.addTo(layer);
      }
    }

    if (layers.outages) {
      for (const o of data.outages) {
        if (o.latitude === null || o.longitude === null) continue;
        if (!matchesQuery(o.title, o.description)) continue;
        if (statusFilter === "active" && o.status !== "resolved") continue;
        bounds.push([o.latitude, o.longitude]);
        const m = L.marker([o.latitude, o.longitude], {
          icon: makeMarkerIcon(o.status === "resolved" ? "#10b981" : "#dc2626", "!", 28, "#fef2f2"),
        });
        m.bindTooltip(`Outage: ${o.title} (${o.status})`);
        m.on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          setSelected({ kind: "outage", item: o });
        });
        m.addTo(layer);
      }
    }

    if (layers.maintenance) {
      for (const rec of data.maintenance) {
        if (rec.latitude === null || rec.longitude === null) continue;
        if (!matchesQuery(rec.title, rec.description)) continue;
        bounds.push([rec.latitude, rec.longitude]);
        const m = L.marker([rec.latitude, rec.longitude], {
          icon: makeMarkerIcon("#d97706", "M", 26),
        });
        m.bindTooltip(`Maintenance: ${rec.title} (${rec.status})`);
        m.on("click", (e) => {
          L.DomEvent.stopPropagation(e);
          setSelected({ kind: "maintenance", item: rec });
        });
        m.addTo(layer);
      }
    }

    if (!didFitRef.current && bounds.length > 0) {
      didFitRef.current = true;
      map.fitBounds(L.latLngBounds(bounds), { padding: [48, 48], maxZoom: 17 });
    }
  }, [data, layers, matchesQuery, statusFilter]);

  const allCustomers = useMemo(() => {
    if (!data) return [];
    return [...data.customers, ...data.unplacedCustomers];
  }, [data]);

  // Expected optical power at each splitter input and output port, using the
  // live PON transmit power from the OLT and the FBT coupler loss chart.
  const splitterPower = useMemo(() => {
    const out = new Map<string, SplitterPowerResult>();
    if (!data) return out;
    const ponTxByIndex = new Map<string, number>();
    for (const p of data.ponPorts) {
      if (typeof p.tx_power_dbm === "number") {
        ponTxByIndex.set(String(p.pon_index), p.tx_power_dbm);
      }
    }
    const singleTx =
      ponTxByIndex.size === 1 ? Array.from(ponTxByIndex.values())[0] : null;
    const ponById = new Map(data.ponPorts.map((p) => [p.id, p.pon_index]));
    const allSplitters = data.fdbs.flatMap((fdb) =>
      fdb.splitters.map((sp) => ({ fdbId: fdb.id, sp })),
    );
    const fdbIdBySplitter = new Map(allSplitters.map(({ fdbId, sp }) => [sp.id, fdbId]));
    const fdbPonIndex = new Map(
      data.fdbs.map((fdb) => [fdb.id, fdb.pon_port_id ? ponById.get(fdb.pon_port_id) ?? null : null]),
    );
    const nodes: SplitterPowerNode[] = allSplitters.map(({ sp }) => ({
      id: sp.id,
      outputCount: sp.ports.length || sp.output_count,
      technology: sp.technology,
      ratio: sp.ratio,
      parentSplitterId: sp.parent_splitter_id ?? null,
      parentPortNumber: sp.parent_port_number ?? null,
    }));
    const rootInputDbm = (splitterId: string) => {
      const fdbId = fdbIdBySplitter.get(splitterId);
      const ponIndex = fdbId ? fdbPonIndex.get(fdbId) : null;
      const tx = ponIndex ? ponTxByIndex.get(String(ponIndex)) : undefined;
      if (typeof tx === "number") return tx;
      return singleTx;
    };
    return computeSplitterPowers(nodes, rootInputDbm);
  }, [data]);

  const portOutputDbm = (portId: string | null | undefined): number | null => {
    if (!portId || !data) return null;
    for (const fdb of data.fdbs) {
      for (const sp of fdb.splitters) {
        const port = sp.ports.find((p) => p.id === portId);
        if (port) {
          return (
            splitterPower.get(sp.id)?.ports.find((p) => p.portNumber === port.port_number)
              ?.outputDbm ?? null
          );
        }
      }
    }
    return null;
  };

  async function saveNewNode() {
    if (!pickedLatLng) return;
    setSaving(true);
    try {
      let res: Response;
      if (nodeKind === "customer_location") {
        if (!nodeForm.customer_id) throw new Error("Select a customer to pin.");
        res = await fetch("/api/fiber/nodes", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: "customer_location",
            id: nodeForm.customer_id,
            data: { latitude: pickedLatLng.lat, longitude: pickedLatLng.lng },
          }),
        });
      } else if (nodeKind === "olt_location") {
        if (!nodeForm.olt_id) throw new Error("Select an OLT device.");
        res = await fetch("/api/fiber/nodes", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            kind: "olt_location",
            id: nodeForm.olt_id,
            data: { latitude: pickedLatLng.lat, longitude: pickedLatLng.lng },
          }),
        });
      } else {
        const payload: Record<string, unknown> =
          nodeKind === "pole"
            ? {
                code: nodeForm.code.trim(),
                label: nodeForm.label.trim() || null,
                pole_type: nodeForm.pole_type,
                status: nodeForm.status,
                latitude: pickedLatLng.lat,
                longitude: pickedLatLng.lng,
                address: nodeForm.address.trim() || null,
                notes: nodeForm.notes.trim() || null,
              }
            : nodeKind === "odf"
              ? {
                  code: nodeForm.code.trim(),
                  name: nodeForm.name.trim(),
                  status: nodeForm.status,
                  latitude: pickedLatLng.lat,
                  longitude: pickedLatLng.lng,
                  address: nodeForm.address.trim() || null,
                  notes: nodeForm.notes.trim() || null,
                }
              : nodeKind === "fdb"
                ? {
                    code: nodeForm.code.trim(),
                    name: nodeForm.name.trim(),
                    capacity: nodeForm.capacity ? Number(nodeForm.capacity) : null,
                    pon_port_id: nodeForm.pon_port_id || null,
                    status: nodeForm.status,
                    latitude: pickedLatLng.lat,
                    longitude: pickedLatLng.lng,
                    address: nodeForm.address.trim() || null,
                    notes: nodeForm.notes.trim() || null,
                  }
                : nodeKind === "outage"
                  ? {
                      title: nodeForm.name.trim(),
                      description: nodeForm.notes.trim() || null,
                      severity: nodeForm.severity,
                      status: "open",
                      latitude: pickedLatLng.lat,
                      longitude: pickedLatLng.lng,
                    }
                  : {
                      title: nodeForm.name.trim(),
                      description: nodeForm.notes.trim() || null,
                      status: "scheduled",
                      latitude: pickedLatLng.lat,
                      longitude: pickedLatLng.lng,
                    };
        res = await fetch("/api/fiber/nodes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind: nodeKind, data: payload }),
        });
      }
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Failed to save node.");
      if (json.autoLinked) {
        toast.success("Saved to Fiber Map. A line was created automatically.");
      } else if (typeof json.autoLinkedCount === "number" && json.autoLinkedCount > 0) {
        toast.success(
          `OLT location saved. ${json.autoLinkedCount} line${json.autoLinkedCount === 1 ? "" : "s"} created to boxes on the map.`,
        );
      } else {
        toast.success("Saved to Fiber Map.");
      }
      setPickedLatLng(null);
      setToolMode("select");
      setNodeForm((prev) => ({ ...prev, code: "", name: "", label: "", address: "", notes: "" }));
      await loadMap();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save node.");
    } finally {
      setSaving(false);
    }
  }

  async function saveNewCable() {
    if (draftPoints.length < 2) return;
    setSaving(true);
    try {
      const geo: GeoJsonLineString = {
        type: "LineString",
        coordinates: draftPoints.map(([lat, lng]) => [lng, lat]),
      };
      const res = await fetch("/api/fiber/routes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: cableForm.code.trim(),
          name: cableForm.name.trim(),
          cable_type: cableForm.cable_type,
          installation_type: cableForm.installation_type,
          core_count: Number(cableForm.core_count) || 12,
          status: cableForm.status,
          notes: cableForm.notes.trim() || null,
          geometry_geojson: geo,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Failed to save fiber route.");
      toast.success("Fiber route saved.");
      setDraftPoints([]);
      setCableModalOpen(false);
      setToolMode("select");
      setCableForm({
        code: "",
        name: "",
        cable_type: "distribution",
        installation_type: "aerial",
        core_count: "12",
        status: "active",
        notes: "",
      });
      await loadMap();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save route.");
    } finally {
      setSaving(false);
    }
  }

  async function addSplitter(fdbId: string) {
    if (!splitterForm.code.trim()) {
      toast.error("Enter a splitter code.");
      return;
    }
    const targetFdbId = splitterForm.fdb_id || fdbId;
    const [parentSplitterId, parentPortRaw] = splitterForm.parent_key.split(":");
    const parentPortNumber = parentPortRaw ? Number(parentPortRaw) : null;
    setSaving(true);
    try {
      const res = await fetch("/api/fiber/nodes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "splitter",
          data: {
            code: splitterForm.code.trim(),
            fdb_id: targetFdbId,
            split_ratio: splitterForm.split_ratio,
            technology: splitterForm.technology || null,
            ratio: splitterForm.ratio.trim() || null,
            parent_splitter_id: parentSplitterId || null,
            parent_port_number: parentPortNumber,
            output_count: Number(splitterForm.output_count) || 8,
          },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Failed to add splitter.");
      toast.success(
        `Cassette saved. ${Number(splitterForm.output_count) || 0} outputs created (${splitterForm.split_ratio}${splitterForm.technology ? ` ${splitterForm.technology}` : ""}).`,
      );
      setSplitterForm({
        code: "",
        split_ratio: "1:8",
        output_count: "8",
        technology: "FBT",
        ratio: "",
        fdb_id: "",
        parent_key: "",
      });
      await loadMap();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to add splitter.");
    } finally {
      setSaving(false);
    }
  }

  async function updateFdbPon(fdbId: string, ponPortId: string | null) {
    try {
      const res = await fetch("/api/fiber/nodes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "fdb", id: fdbId, data: { pon_port_id: ponPortId } }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Failed to update FDB PON port.");
      toast.success("FDB PON port updated.");
      await loadMap();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update FDB PON port.");
    }
  }

  async function updateSplitterPort(port: FiberSplitterPort, patch: Record<string, unknown>) {
    try {
      const res = await fetch("/api/fiber/nodes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "splitter_port", id: port.id, data: patch }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Failed to update port.");
      toast.success(`Port ${port.port_number} updated.`);
      await loadMap();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update port.");
    }
  }

  async function updateCoreStatus(core: FiberCore, status: FiberCore["status"]) {
    try {
      const res = await fetch("/api/fiber/cores", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: core.id, status }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Failed to update core.");
      setCableCores((prev) => prev.map((c) => (c.id === core.id ? { ...c, status } : c)));
      toast.success(`Core ${core.core_number} set to ${status}.`);
      await loadMap();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update core.");
    }
  }

  async function deleteEntity(kind: string, id: string) {
    try {
      const url =
        kind === "cable"
          ? `/api/fiber/routes?id=${id}`
          : `/api/fiber/nodes?kind=${kind}&id=${id}`;
      const res = await fetch(url, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Delete failed.");
      toast.success("Removed from Fiber Map.");
      setSelected(null);
      await loadMap();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed.");
    }
  }

  async function removePin(kind: "customer" | "olt", id: string) {
    try {
      const res = await fetch("/api/fiber/nodes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: kind === "customer" ? "customer_location" : "olt_location",
          id,
          data: { latitude: null, longitude: null },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Failed to remove pin.");
      toast.success(kind === "customer" ? "Customer location pin removed." : "OLT location pin removed.");
      await loadMap();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to remove pin.");
    }
  }

  async function connectCustomer(customerId: string, splitterPortId: string | null) {
    try {
      const res = await fetch("/api/fiber/nodes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "customer_location",
          id: customerId,
          data: { splitter_port_id: splitterPortId },
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error ?? "Failed to connect customer.");
      toast.success(
        splitterPortId
          ? json.autoLinked
            ? "Customer connected to box port. Drop line created."
            : "Customer connected to box port."
          : "Customer disconnected from box.",
      );
      await loadMap();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to connect customer.");
    }
  }

  async function updateOutageStatus(id: string, status: FiberOutage["status"]) {
    try {
      const res = await fetch("/api/fiber/nodes", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "outage",
          id,
          data: {
            status,
            resolved_at: status === "resolved" ? new Date().toISOString() : null,
          },
        }),
      });
      if (!res.ok) throw new Error("Failed to update outage.");
      toast.success(`Outage marked ${status}.`);
      await loadMap();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update outage.");
    }
  }

  const s = data?.summary;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Fiber Map / GIS"
        description="OpenStreetMap view of OLTs, ODFs, poles, FDBs, splitters, fiber routes, outages, and subscriber ONUs."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/admin/topology">
              <Button variant="outline" size="sm">
                <Spline className="mr-1.5 h-4 w-4" /> Topology
              </Button>
            </Link>
            <Button variant="outline" size="sm" onClick={() => void loadMap()} disabled={loading}>
              <RefreshCw className={cn("mr-1.5 h-4 w-4", loading && "animate-spin")} />
              Refresh
            </Button>
          </div>
        }
      />

      {data?.migrationRequired ? (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="font-semibold">Phase 1 database migration required</p>
            <p className="mt-0.5 text-xs opacity-90">
              Run <code className="rounded bg-amber-100 px-1 py-0.5 dark:bg-amber-900/60">{data.migrationRequired}</code> in the Supabase SQL Editor to enable saving GIS nodes, fiber cables, splitters, and customer coordinates.
            </p>
          </div>
        </div>
      ) : null}

      {error ? (
        <div className="flex items-center gap-3 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800 dark:border-rose-800 dark:bg-rose-950/30 dark:text-rose-200">
          <AlertTriangle className="h-5 w-5 shrink-0" />
          <span>{error}</span>
        </div>
      ) : null}

      {data && !data.migrationRequired && data.olts.length === 0 ? (
        <div className="flex items-start gap-3 rounded-2xl border border-blue-200 bg-blue-50 p-4 text-sm text-blue-900 dark:border-blue-800 dark:bg-blue-950/30 dark:text-blue-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <span>
            No OLT device is on the map yet. Set <code className="rounded bg-blue-100 px-1 py-0.5 dark:bg-blue-900/60">VSOL_OLT_HOST</code> on the server, then click Refresh. The OLT appears automatically. Use Add / Pin → Set OLT Location to put it on the map.
          </span>
        </div>
      ) : null}

      {/* Summary KPI strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "OLTs / ODFs", value: `${s?.olts ?? 0} / ${s?.odfs ?? 0}`, icon: Router, tone: "text-blue-600" },
          { label: "Poles", value: String(s?.poles ?? 0), icon: MapPin, tone: "text-slate-600" },
          { label: "FDBs / Splitters", value: `${s?.fdbs ?? 0} / ${s?.splitters ?? 0}`, icon: Box, tone: "text-sky-600" },
          { label: "Splitter Ports", value: `${s?.usedSplitterPorts ?? 0}/${s?.totalSplitterPorts ?? 0}`, icon: Spline, tone: "text-indigo-600" },
          { label: "Fiber Routes", value: `${s?.cables ?? 0} (${formatMeters(s?.totalCableMeters ?? 0)})`, icon: Cable, tone: "text-cyan-600" },
          { label: "Pinned Clients", value: `${s?.placedCustomers ?? 0}/${(s?.placedCustomers ?? 0) + (s?.unplacedCustomers ?? 0)}`, icon: Users, tone: "text-emerald-600" },
        ].map((item) => {
          const Icon = item.icon;
          return (
            <Card key={item.label} className="p-3">
              <div className="flex items-center gap-2">
                <Icon className={cn("h-4 w-4 shrink-0", item.tone)} />
                <span className="truncate text-[11px] font-medium text-slate-500">{item.label}</span>
              </div>
              <p className="mt-1 text-base font-bold tabular-nums text-slate-900 dark:text-white">
                {item.value}
              </p>
            </Card>
          );
        })}
      </div>

      {/* Toolbar */}
      <Card className="p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={toolMode === "select" ? "default" : "outline"}
              onClick={() => {
                setToolMode("select");
                setPickedLatLng(null);
              }}
            >
              <MousePointerClick className="mr-1.5 h-3.5 w-3.5" /> Select
            </Button>
            <Button
              size="sm"
              variant={toolMode === "add_node" ? "default" : "outline"}
              onClick={() => {
                setToolMode("add_node");
                setDraftPoints([]);
                setCableModalOpen(false);
              }}
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" /> Add / Pin
            </Button>
            {toolMode === "add_node" ? (
              <Select
                className="h-9 w-44 text-xs"
                value={nodeKind}
                onChange={(e) => setNodeKind(e.target.value as NodeKindOption)}
              >
                <option value="fdb">FDB / ODP Box</option>
                <option value="pole">Fiber Pole</option>
                <option value="odf">ODF</option>
                <option value="customer_location">Pin Subscriber</option>
                <option value="olt_location">Set OLT Location</option>
                <option value="outage">Outage Marker</option>
                <option value="maintenance">Maintenance</option>
              </Select>
            ) : null}

            <Button
              size="sm"
              variant={toolMode === "draw_cable" ? "default" : "outline"}
              onClick={() => {
                setToolMode("draw_cable");
                setPickedLatLng(null);
              }}
            >
              <Cable className="mr-1.5 h-3.5 w-3.5" /> Draw Route
            </Button>
            {toolMode === "draw_cable" ? (
              <>
                <Badge variant="muted" className="text-xs">
                  {draftPoints.length} pt{draftPoints.length === 1 ? "" : "s"}
                </Badge>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={draftPoints.length === 0}
                  onClick={() => setDraftPoints((p) => p.slice(0, -1))}
                >
                  <Undo2 className="mr-1 h-3.5 w-3.5" /> Undo
                </Button>
                <Button
                  size="sm"
                  disabled={draftPoints.length < 2}
                  onClick={() => setCableModalOpen(true)}
                >
                  Save Route
                </Button>
              </>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <Input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search node, client, serial..."
                className="h-9 w-52 pl-8 text-xs"
              />
            </div>
            <Select
              className="h-9 w-32 text-xs"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as "all" | "active" | "issues")}
            >
              <option value="all">All statuses</option>
              <option value="active">Active / OK</option>
              <option value="issues">Issues / Low RX</option>
            </Select>
            <Select
              className="h-9 w-36 text-xs"
              value={tileKey}
              onChange={(e) => setTileKey(e.target.value as keyof typeof TILE_LAYERS)}
            >
              {Object.entries(TILE_LAYERS).map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
            </Select>
            <Button
              size="sm"
              variant="outline"
              onClick={() => setLayersOpen((v) => !v)}
            >
              <Layers className="mr-1.5 h-3.5 w-3.5" /> Layers
            </Button>
          </div>
        </div>

        {toolMode !== "select" ? (
          <p className="mt-2 text-xs text-blue-600 dark:text-blue-400">
            {toolMode === "add_node"
              ? "Click anywhere on the map to place the selected asset or pin a subscriber."
              : "Click points along the cable path on the map, then click Save Route."}
          </p>
        ) : null}
      </Card>

      {/* Map + Side Drawer */}
      <div className="grid gap-4 lg:grid-cols-12">
        <div className={cn("relative overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-950", selected || pickedLatLng ? "lg:col-span-8" : "lg:col-span-12")}>
          <div ref={mapElRef} className="h-[620px] w-full z-0" />

          {loading ? (
            <div className="absolute inset-0 z-[500] flex items-center justify-center bg-white/70 dark:bg-slate-950/70">
              <Loader2 className="h-8 w-8 animate-spin text-blue-600" />
            </div>
          ) : null}

          {layersOpen ? (
            <div className="absolute right-3 top-3 z-[500] w-48 rounded-xl border border-slate-200 bg-white/95 p-3 shadow-xl backdrop-blur dark:border-slate-700 dark:bg-slate-900/95">
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-bold">Map Layers</span>
                <button onClick={() => setLayersOpen(false)} className="text-slate-400 hover:text-slate-600">
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="space-y-1.5 text-xs">
                {(
                  [
                    ["olts", "OLT Devices", "#1d4ed8"],
                    ["odfs", "ODF Frames", "#6366f1"],
                    ["poles", "Fiber Poles", "#475569"],
                    ["fdbs", "FDB / ODP Boxes", "#0284c7"],
                    ["cables", "Fiber Cables", "#0891b2"],
                    ["customers", "Subscribers / ONUs", "#10b981"],
                    ["outages", "Outages", "#dc2626"],
                    ["maintenance", "Maintenance", "#d97706"],
                  ] as Array<[LayerKey, string, string]>
                ).map(([key, label, dot]) => (
                  <label key={key} className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={layers[key]}
                      onChange={(e) =>
                        setLayers((prev) => ({ ...prev, [key]: e.target.checked }))
                      }
                      className="rounded border-slate-300"
                    />
                    <span className="h-2.5 w-2.5 rounded-full" style={{ background: dot }} />
                    <span>{label}</span>
                  </label>
                ))}
              </div>
            </div>
          ) : null}
        </div>

        {/* Right drawer: Add Node form OR Selected entity details */}
        {pickedLatLng ? (
          <Card className="lg:col-span-4 max-h-[620px] overflow-y-auto">
            <CardContent className="space-y-3 p-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold capitalize">Add {nodeKind.replace("_", " ")}</h3>
                <Button variant="ghost" size="icon" onClick={() => setPickedLatLng(null)}>
                  <X className="h-4 w-4" />
                </Button>
              </div>
              <p className="rounded-lg bg-slate-100 px-2.5 py-1.5 font-mono text-[11px] text-slate-600 dark:bg-slate-900 dark:text-slate-300">
                {pickedLatLng.lat.toFixed(6)}, {pickedLatLng.lng.toFixed(6)}
              </p>

              {nodeKind === "customer_location" ? (
                <div className="space-y-2">
                  <label className="text-xs font-medium">Subscriber</label>
                  <Select
                    value={nodeForm.customer_id}
                    onChange={(e) => setNodeForm((p) => ({ ...p, customer_id: e.target.value }))}
                  >
                    <option value="">Select subscriber...</option>
                    {allCustomers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.full_name} ({c.pppoe_username}){c.latitude !== null ? " [pinned]" : ""}
                      </option>
                    ))}
                  </Select>
                </div>
              ) : nodeKind === "olt_location" ? (
                <div className="space-y-2">
                  <label className="text-xs font-medium">OLT Device</label>
                  <Select
                    value={nodeForm.olt_id}
                    onChange={(e) => setNodeForm((p) => ({ ...p, olt_id: e.target.value }))}
                  >
                    <option value="">Select OLT...</option>
                    {(data?.olts ?? []).map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.device_name} ({o.management_ip ?? "no IP"})
                      </option>
                    ))}
                  </Select>
                </div>
              ) : (
                <>
                  {nodeKind === "pole" || nodeKind === "odf" || nodeKind === "fdb" ? (
                    <Input
                      placeholder="Code (e.g. FDB-001)"
                      value={nodeForm.code}
                      onChange={(e) => setNodeForm((p) => ({ ...p, code: e.target.value }))}
                    />
                  ) : null}
                  {nodeKind !== "pole" ? (
                    <Input
                      placeholder={nodeKind === "outage" || nodeKind === "maintenance" ? "Title" : "Name"}
                      value={nodeForm.name}
                      onChange={(e) => setNodeForm((p) => ({ ...p, name: e.target.value }))}
                    />
                  ) : (
                    <Input
                      placeholder="Label (optional)"
                      value={nodeForm.label}
                      onChange={(e) => setNodeForm((p) => ({ ...p, label: e.target.value }))}
                    />
                  )}
                  {nodeKind === "pole" ? (
                    <Select
                      value={nodeForm.pole_type}
                      onChange={(e) => setNodeForm((p) => ({ ...p, pole_type: e.target.value }))}
                    >
                      <option value="distribution">Distribution</option>
                      <option value="feeder">Feeder</option>
                      <option value="drop">Drop</option>
                    </Select>
                  ) : null}
                  {nodeKind === "fdb" ? (
                    <>
                      <Input
                        type="number"
                        placeholder="Port capacity (optional)"
                        value={nodeForm.capacity}
                        onChange={(e) => setNodeForm((p) => ({ ...p, capacity: e.target.value }))}
                      />
                      <Select
                        value={nodeForm.pon_port_id}
                        onChange={(e) => setNodeForm((p) => ({ ...p, pon_port_id: e.target.value }))}
                      >
                        <option value="">PON port (for power estimate)</option>
                        {(data?.ponPorts ?? []).map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.port_name} · PON {p.pon_index}
                          </option>
                        ))}
                      </Select>
                    </>
                  ) : null}
                  {nodeKind === "outage" ? (
                    <Select
                      value={nodeForm.severity}
                      onChange={(e) => setNodeForm((p) => ({ ...p, severity: e.target.value }))}
                    >
                      <option value="critical">Critical</option>
                      <option value="high">High</option>
                      <option value="medium">Medium</option>
                      <option value="low">Low</option>
                      <option value="info">Info</option>
                    </Select>
                  ) : null}
                  <Textarea
                    placeholder="Notes / details"
                    value={nodeForm.notes}
                    onChange={(e) => setNodeForm((p) => ({ ...p, notes: e.target.value }))}
                  />
                </>
              )}

              <Button className="w-full" onClick={() => void saveNewNode()} disabled={saving}>
                {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
                Save to Map
              </Button>
            </CardContent>
          </Card>
        ) : selected ? (
          <Card className="lg:col-span-4 max-h-[620px] overflow-y-auto">
            <CardContent className="space-y-4 p-4 text-xs">
              <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3 dark:border-slate-800">
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    {selected.kind}
                  </p>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    {selected.kind === "customer"
                      ? selected.item.full_name
                      : selected.kind === "olt"
                        ? selected.item.device_name
                        : selected.kind === "outage" || selected.kind === "maintenance"
                          ? selected.item.title
                          : "name" in selected.item && selected.item.name
                            ? `${selected.item.code} · ${selected.item.name}`
                            : selected.item.code}
                  </h3>
                </div>
                <Button variant="ghost" size="icon" onClick={() => setSelected(null)}>
                  <X className="h-4 w-4" />
                </Button>
              </div>

              {selected.kind === "customer" ? (
                <div className="space-y-3">
                  <div className="flex items-center gap-2">
                    <span className={cn("rounded-full px-2 py-0.5 font-semibold", STATUS_BADGE[selected.item.status] ?? "bg-slate-100 text-slate-700")}>
                      {selected.item.status}
                    </span>
                    {selected.item.plan_name ? (
                      <Badge variant="info">{selected.item.plan_name}</Badge>
                    ) : null}
                  </div>
                  <div className="space-y-1.5 rounded-xl bg-slate-50 p-3 dark:bg-slate-900">
                    <DetailRow label="Account" value={selected.item.account_number} />
                    <DetailRow label="PPPoE" value={selected.item.pppoe_username} />
                    <DetailRow label="ONU Serial" value={selected.item.olt_onu_serial ?? "—"} />
                    <DetailRow label="PON / ONU" value={selected.item.olt_pon && selected.item.olt_onu_id ? `${selected.item.olt_pon}/${selected.item.olt_onu_id}` : "—"} />
                    <DetailRow label="RX Power" value={selected.item.rx_power !== null ? `${selected.item.rx_power.toFixed(2)} dBm` : "—"} />
                    <DetailRow label="TX Power" value={selected.item.tx_power !== null ? `${selected.item.tx_power.toFixed(2)} dBm` : "—"} />
                    <DetailRow label="Address" value={selected.item.address ?? "—"} />
                  </div>
                  <div className="space-y-1.5 rounded-xl bg-slate-50 p-3 dark:bg-slate-900">
                    <p className="font-semibold">Connection Point (Box / LCP)</p>
                    <DetailRow
                      label="FDB / Box"
                      value={
                        selected.item.connection_fdb_code
                          ? `${selected.item.connection_fdb_code} · ${selected.item.connection_fdb_name ?? ""}`.trim()
                          : "Not connected"
                      }
                    />
                    <DetailRow
                      label="Cassette"
                      value={
                        selected.item.connection_splitter_code
                          ? `${selected.item.connection_splitter_code}${selected.item.connection_splitter_ratio ? ` (${selected.item.connection_splitter_ratio})` : ""}`
                          : "—"
                      }
                    />
                    <DetailRow
                      label="Port"
                      value={selected.item.connection_splitter_port ? `P${selected.item.connection_splitter_port}` : "—"}
                    />
                    <DetailRow
                      label="Expected Power"
                      value={formatDbm(portOutputDbm(selected.item.splitter_port_id))}
                    />
                  </div>
                  <div className="space-y-2">
                    <label className="text-xs font-medium">Connect to Box / Port</label>
                    <Select
                      value={selected.item.splitter_port_id ?? ""}
                      onChange={(e) =>
                        void connectCustomer(selected.item.id, e.target.value || null)
                      }
                    >
                      <option value="">Not connected</option>
                      {(data?.fdbs ?? []).flatMap((fdb) =>
                        fdb.splitters.flatMap((sp) =>
                          sp.ports.map((port) => {
                            const takenByOther = Boolean(port.customer_id) && port.customer_id !== selected.item.id;
                            const isFeeder = Boolean(port.feeds_splitter_code);
                            return (
                              <option key={port.id} value={port.id} disabled={takenByOther || isFeeder}>
                                {fdb.code} · {sp.code} · P{port.port_number}
                                {isFeeder
                                  ? ` (feeds ${port.feeds_splitter_code})`
                                  : port.customer_id === selected.item.id
                                    ? " (this customer)"
                                    : port.customer_name
                                      ? ` (${port.customer_name})`
                                      : ""}
                              </option>
                            );
                          }),
                        ),
                      )}
                    </Select>
                    <p className="text-[11px] text-slate-500">
                      Add FDB boxes and cassettes on the map first. A drop line is drawn from the box to the customer when both locations exist.
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="w-full"
                    onClick={() => void removePin("customer", selected.item.id)}
                  >
                    <MapPin className="mr-1.5 h-3.5 w-3.5" /> Remove Location Pin
                  </Button>
                  <div className="flex gap-2">
                    <Link href="/admin/customers" className="flex-1">
                      <Button size="sm" className="w-full">Open Customers</Button>
                    </Link>
                    <Link href="/admin/olt" className="flex-1">
                      <Button size="sm" variant="outline" className="w-full">View OLT</Button>
                    </Link>
                  </div>
                </div>
              ) : null}

              {selected.kind === "fdb" ? (
                <div className="space-y-3">
                  <div className="space-y-1.5 rounded-xl bg-slate-50 p-3 dark:bg-slate-900">
                    <DetailRow label="Status" value={selected.item.status} />
                    <DetailRow label="Splitters" value={String(selected.item.splitters.length)} />
                    <DetailRow label="Ports Used" value={`${selected.item.used_ports} / ${selected.item.total_ports}`} />
                    <DetailRow label="Coords" value={`${selected.item.latitude.toFixed(5)}, ${selected.item.longitude.toFixed(5)}`} />
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500">PON Port</span>
                      <Select
                        className="h-7 w-40 text-[11px]"
                        value={selected.item.pon_port_id ?? ""}
                        onChange={(e) =>
                          void updateFdbPon(selected.item.id, e.target.value || null)
                        }
                      >
                        <option value="">Not set</option>
                        {(data?.ponPorts ?? []).map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.port_name} · PON {p.pon_index}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>

                  {selected.item.splitters.map((sp) => {
                    const power = splitterPower.get(sp.id);
                    return (
                    <div key={sp.id} className="rounded-xl border border-slate-200 p-2.5 dark:border-slate-800">
                      <div className="mb-2 flex items-center justify-between">
                        <span className="font-bold">
                          {sp.code} ({sp.split_ratio}
                          {sp.technology ? ` ${sp.technology}` : ""}
                          {sp.ratio ? ` ${sp.ratio}` : ""})
                          {sp.parent_splitter_code ? (
                            <span className="ml-1 font-normal text-slate-500">
                              ← fed by {sp.parent_splitter_code} P{sp.parent_port_number}
                            </span>
                          ) : null}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          {sp.used_ports}/{sp.ports.length || sp.output_count} used
                        </span>
                      </div>
                      <p className="mb-1.5 text-[11px] text-slate-500">
                        Input: {formatDbm(power?.inputDbm)}
                        {power ? ` · ${power.basis}` : ""}
                      </p>
                      <div className="space-y-1.5">
                        {sp.ports.map((port) => {
                          const portPower = power?.ports.find(
                            (p) => p.portNumber === port.port_number,
                          );
                          return (
                          <div key={port.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-2 py-1.5 dark:bg-slate-900">
                            <div className="min-w-0 flex-1">
                              <span className="font-semibold">P{port.port_number}</span>{" "}
                              <span className="truncate text-slate-500">
                                {port.feeds_splitter_code
                                  ? `Feeds ${port.feeds_splitter_code}`
                                  : port.customer_name ?? port.status}
                                {portPower?.outputDbm !== null && portPower?.outputDbm !== undefined
                                  ? ` · ${formatDbm(portPower.outputDbm)}`
                                  : ""}
                                {port.rx_power !== null && port.rx_power !== undefined
                                  ? ` · RX ${port.rx_power.toFixed(1)} dBm`
                                  : ""}
                              </span>
                            </div>
                            {port.feeds_splitter_code ? (
                              <Badge variant="info">→ {port.feeds_splitter_code}</Badge>
                            ) : (
                            <Select
                              className="h-7 w-28 text-[11px]"
                              value={port.customer_id ?? ""}
                              onChange={(e) =>
                                void updateSplitterPort(port, {
                                  customer_id: e.target.value || null,
                                  status: e.target.value ? "occupied" : "available",
                                })
                              }
                            >
                              <option value="">Unassigned</option>
                              {allCustomers.map((c) => (
                                <option key={c.id} value={c.id}>
                                  {c.full_name}
                                </option>
                              ))}
                            </Select>
                            )}
                          </div>
                          );
                        })}
                      </div>
                    </div>
                    );
                  })}

                  <div className="space-y-2 rounded-xl border border-dashed border-slate-300 p-2.5 dark:border-slate-700">
                    <p className="font-semibold">Add Cassette / Splitter to FDB</p>
                    <div className="grid grid-cols-2 gap-1.5">
                      <Input
                        className="h-8 text-xs"
                        placeholder="SP-01"
                        value={splitterForm.code}
                        onChange={(e) => setSplitterForm((p) => ({ ...p, code: e.target.value }))}
                      />
                      <Select
                        className="h-8 text-xs"
                        value={splitterForm.split_ratio}
                        onChange={(e) => {
                          const ratio = e.target.value;
                          const out = ratio.split(":")[1] ?? "2";
                          setSplitterForm((p) => ({ ...p, split_ratio: ratio, output_count: out }));
                        }}
                      >
                        <option value="1:2">1:2 (2 outputs)</option>
                        <option value="1:4">1:4 (4 outputs)</option>
                        <option value="1:8">1:8 (8 outputs)</option>
                        <option value="1:16">1:16 (16 outputs)</option>
                        <option value="1:32">1:32 (32 outputs)</option>
                      </Select>
                      <Select
                        className="h-8 text-xs"
                        value={splitterForm.technology}
                        onChange={(e) =>
                          setSplitterForm((p) => ({
                            ...p,
                            technology: e.target.value,
                            ratio: e.target.value === "FBT" ? p.ratio : "",
                          }))
                        }
                      >
                        <option value="FBT">FBT</option>
                        <option value="PLC">PLC</option>
                      </Select>
                      <Input
                        className="h-8 text-xs"
                        placeholder={splitterForm.technology === "FBT" ? "FBT ratio e.g. 50/50" : "Ratio note (optional)"}
                        value={splitterForm.ratio}
                        onChange={(e) => setSplitterForm((p) => ({ ...p, ratio: e.target.value }))}
                      />
                      <Select
                        className="col-span-2 h-8 text-xs"
                        value={splitterForm.fdb_id || selected.item.id}
                        onChange={(e) => setSplitterForm((p) => ({ ...p, fdb_id: e.target.value }))}
                      >
                        {(data?.fdbs ?? []).map((fdb) => (
                          <option key={fdb.id} value={fdb.id}>
                            Box: {fdb.code} · {fdb.name}
                          </option>
                        ))}
                      </Select>
                      <Select
                        className="col-span-2 h-8 text-xs"
                        value={splitterForm.parent_key}
                        onChange={(e) => setSplitterForm((p) => ({ ...p, parent_key: e.target.value }))}
                      >
                        <option value="">Fed directly from OLT / FDB (no parent splitter)</option>
                        {(data?.fdbs ?? []).flatMap((fdb) =>
                          fdb.splitters.flatMap((sp) =>
                            sp.ports
                              .filter((port) => port.status === "available" && !port.feeds_splitter_code && !port.customer_id)
                              .map((port) => (
                                <option key={`${sp.id}:${port.port_number}`} value={`${sp.id}:${port.port_number}`}>
                                  Parent: {fdb.code} · {sp.code} P{port.port_number} ({sp.split_ratio})
                                </option>
                              )),
                          ),
                        )}
                      </Select>
                      <Button size="sm" className="col-span-2 h-8" onClick={() => void addSplitter(selected.item.id)} disabled={saving}>
                        Add Cassette
                      </Button>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Pick the box and, if needed, a parent splitter port (for example a 1:2 fed from a 1:8). A 1:2 cassette creates 2 output ports. Record the FBT split ratio (for example 50/50 or 40/60) so technicians know the loss per port. Expected power uses the live PON TX power minus FBT coupler loss from the loss chart (PLC uses the ideal split loss).
                    </p>
                  </div>

                  <Button size="sm" variant="destructive" className="w-full" onClick={() => void deleteEntity("fdb", selected.item.id)}>
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Delete FDB
                  </Button>
                </div>
              ) : null}

              {selected.kind === "cable" ? (
                <div className="space-y-3">
                  <div className="space-y-1.5 rounded-xl bg-slate-50 p-3 dark:bg-slate-900">
                    <DetailRow label="Type" value={`${selected.item.cable_type} (${selected.item.installation_type})`} />
                    <DetailRow label="Length" value={formatMeters(selected.item.length_meters)} />
                    <DetailRow label="Status" value={selected.item.status} />
                    <DetailRow
                      label="Cores"
                      value={`A:${selected.item.core_summary.available} · O:${selected.item.core_summary.occupied} · R:${selected.item.core_summary.reserved} · D:${selected.item.core_summary.damaged}`}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <p className="font-semibold">Fiber Cores ({cableCores.length})</p>
                    {coresLoading ? (
                      <p className="text-slate-500">Loading cores...</p>
                    ) : (
                      <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
                        {cableCores.map((core) => (
                          <div key={core.id} className="flex items-center justify-between rounded-lg bg-slate-50 px-2 py-1 dark:bg-slate-900">
                            <span>
                              #{core.core_number} · {core.core_color ?? "—"}
                            </span>
                            <Select
                              className="h-7 w-28 text-[11px]"
                              value={core.status}
                              onChange={(e) =>
                                void updateCoreStatus(core, e.target.value as FiberCore["status"])
                              }
                            >
                              <option value="available">available</option>
                              <option value="occupied">occupied</option>
                              <option value="reserved">reserved</option>
                              <option value="damaged">damaged</option>
                            </Select>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                  <Button size="sm" variant="destructive" className="w-full" onClick={() => void deleteEntity("cable", selected.item.id)}>
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Delete Route
                  </Button>
                </div>
              ) : null}

              {selected.kind === "outage" ? (
                <div className="space-y-3">
                  <div className="space-y-1.5 rounded-xl bg-slate-50 p-3 dark:bg-slate-900">
                    <DetailRow label="Severity" value={selected.item.severity} />
                    <DetailRow label="Status" value={selected.item.status} />
                    <DetailRow label="Affected Clients" value={String(selected.item.affected_customer_count)} />
                  </div>
                  <Select
                    value={selected.item.status}
                    onChange={(e) =>
                      void updateOutageStatus(selected.item.id, e.target.value as FiberOutage["status"])
                    }
                  >
                    <option value="open">open</option>
                    <option value="investigating">investigating</option>
                    <option value="mitigated">mitigated</option>
                    <option value="resolved">resolved</option>
                  </Select>
                  <Button size="sm" variant="destructive" className="w-full" onClick={() => void deleteEntity("outage", selected.item.id)}>
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Delete Outage
                  </Button>
                </div>
              ) : null}

              {selected.kind === "pole" || selected.kind === "odf" || selected.kind === "maintenance" ? (
                <div className="space-y-3">
                  <div className="space-y-1.5 rounded-xl bg-slate-50 p-3 dark:bg-slate-900">
                    <DetailRow label="Status" value={selected.item.status} />
                    {selected.item.notes ? <DetailRow label="Notes" value={selected.item.notes} /> : null}
                  </div>
                  <Button size="sm" variant="destructive" className="w-full" onClick={() => void deleteEntity(selected.kind, selected.item.id)}>
                    <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Delete
                  </Button>
                </div>
              ) : null}

              {selected.kind === "olt" ? (
                <div className="space-y-3">
                  <div className="space-y-1.5 rounded-xl bg-slate-50 p-3 dark:bg-slate-900">
                    <DetailRow label="IP" value={selected.item.management_ip ?? "—"} />
                    <DetailRow label="Status" value={selected.item.connection_status ?? "unknown"} />
                    <DetailRow label="Model" value={selected.item.model ?? "VSOL V1600GS-F"} />
                    <DetailRow
                      label="Coords"
                      value={
                        selected.item.latitude !== null && selected.item.longitude !== null
                          ? `${selected.item.latitude.toFixed(5)}, ${selected.item.longitude.toFixed(5)}`
                          : "Not pinned"
                      }
                    />
                  </div>
                  {(data?.ponPorts ?? []).some((p) => typeof p.tx_power_dbm === "number") ? (
                    <div className="space-y-1.5 rounded-xl bg-slate-50 p-3 dark:bg-slate-900">
                      <p className="font-semibold">PON Transmit Power (OLT)</p>
                      {(data?.ponPorts ?? []).map((p) => (
                        <DetailRow
                          key={p.id}
                          label={`PON ${p.pon_index}${p.port_name ? ` · ${p.port_name}` : ""}`}
                          value={formatDbm(p.tx_power_dbm ?? null)}
                        />
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500">
                      No PON transmit power reading from the OLT yet. The value is read live from the OLT transceiver when the map loads.
                    </p>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    className="w-full"
                    onClick={() => void removePin("olt", selected.item.id)}
                    disabled={selected.item.latitude === null || selected.item.longitude === null}
                  >
                    <MapPin className="mr-1.5 h-3.5 w-3.5" /> Remove OLT Pin
                  </Button>
                  <Link href="/admin/olt">
                    <Button size="sm" className="w-full">Open OLT Management</Button>
                  </Link>
                </div>
              ) : null}
            </CardContent>
          </Card>
        ) : null}
      </div>

      {/* Save Cable Modal */}
      {cableModalOpen ? (
        <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm">
          <Card className="w-full max-w-md p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Save Fiber Route ({draftPoints.length} points)</h3>
              <Button variant="ghost" size="icon" onClick={() => setCableModalOpen(false)}>
                <X className="h-4 w-4" />
              </Button>
            </div>
            <Input
              placeholder="Cable Code (e.g. FDR-01)"
              value={cableForm.code}
              onChange={(e) => setCableForm((p) => ({ ...p, code: e.target.value }))}
            />
            <Input
              placeholder="Cable Name"
              value={cableForm.name}
              onChange={(e) => setCableForm((p) => ({ ...p, name: e.target.value }))}
            />
            <div className="grid grid-cols-2 gap-2">
              <Select
                value={cableForm.cable_type}
                onChange={(e) => setCableForm((p) => ({ ...p, cable_type: e.target.value }))}
              >
                <option value="backbone">Backbone</option>
                <option value="feeder">Feeder</option>
                <option value="distribution">Distribution</option>
                <option value="drop">Drop</option>
              </Select>
              <Select
                value={cableForm.installation_type}
                onChange={(e) => setCableForm((p) => ({ ...p, installation_type: e.target.value }))}
              >
                <option value="aerial">Aerial</option>
                <option value="underground">Underground</option>
                <option value="duct">Duct</option>
                <option value="indoor">Indoor</option>
              </Select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Input
                type="number"
                placeholder="Core count"
                value={cableForm.core_count}
                onChange={(e) => setCableForm((p) => ({ ...p, core_count: e.target.value }))}
              />
              <Select
                value={cableForm.status}
                onChange={(e) => setCableForm((p) => ({ ...p, status: e.target.value }))}
              >
                <option value="active">Active</option>
                <option value="planned">Planned</option>
                <option value="maintenance">Maintenance</option>
                <option value="damaged">Damaged</option>
              </Select>
            </div>
            <Textarea
              placeholder="Notes"
              value={cableForm.notes}
              onChange={(e) => setCableForm((p) => ({ ...p, notes: e.target.value }))}
            />
            <div className="flex justify-end gap-2 pt-1">
              <Button variant="outline" onClick={() => setCableModalOpen(false)}>Cancel</Button>
              <Button onClick={() => void saveNewCable()} disabled={saving || !cableForm.code.trim() || !cableForm.name.trim()}>
                {saving ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
                Save Route
              </Button>
            </div>
          </Card>
        </div>
      ) : null}

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-500">
        {[
          ["#1d4ed8", "OLT"],
          ["#6366f1", "ODF"],
          ["#475569", "Pole"],
          ["#0284c7", "FDB / ODP"],
          ["#10b981", "Active Client"],
          ["#f59e0b", "Low RX / Unpaid"],
          ["#e11d48", "LOS / Damaged / Outage"],
          ["#d97706", "Maintenance"],
        ].map(([color, label]) => (
          <span key={label} className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: color }} />
            {label}
          </span>
        ))}
        <span className="flex items-center gap-1.5">
          <Wrench className="h-3 w-3" /> Dashed line = underground cable
        </span>
      </div>
    </div>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-slate-500">{label}</span>
      <span className="truncate font-semibold text-slate-900 dark:text-white">{value}</span>
    </div>
  );
}
