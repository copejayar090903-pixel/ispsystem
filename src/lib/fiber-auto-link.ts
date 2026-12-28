import { computeGeoJsonLengthMeters, type GeoJsonLineString } from "./fiber-types";

type AnyClient = { from: (table: string) => any };

const CORE_COLORS = [
  "Blue",
  "Orange",
  "Green",
  "Brown",
  "Slate",
  "White",
  "Red",
  "Black",
  "Yellow",
  "Violet",
  "Rose",
  "Aqua",
];

export type StraightCableInput = {
  fromType: string;
  fromId: string;
  fromLat: number;
  fromLng: number;
  toType: string;
  toId: string;
  toLat: number;
  toLng: number;
  cableType: "feeder" | "distribution" | "drop" | "backbone";
  name: string;
  coreCount?: number;
};

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

export function readLatLng(value: unknown): { lat: number; lng: number } | null {
  if (!value || typeof value !== "object") return null;
  const meta = value as { latitude?: unknown; longitude?: unknown };
  if (!isFiniteNumber(meta.latitude) || !isFiniteNumber(meta.longitude)) return null;
  return { lat: meta.latitude, lng: meta.longitude };
}

export function distanceMeters(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Create a straight-line fiber cable between two map nodes when one does not
 * exist yet (same from -> to pair). Returns the created/existing cable, or null.
 */
export async function ensureStraightCable(
  supabase: AnyClient,
  input: StraightCableInput,
): Promise<{ id: string; code: string } | null> {
  if (
    !isFiniteNumber(input.fromLat) ||
    !isFiniteNumber(input.fromLng) ||
    !isFiniteNumber(input.toLat) ||
    !isFiniteNumber(input.toLng)
  ) {
    return null;
  }

  try {
    const { data: existing, error: findErr } = await supabase
      .from("fiber_cables")
      .select("id, code")
      .eq("from_node_type", input.fromType)
      .eq("from_node_id", input.fromId)
      .eq("to_node_type", input.toType)
      .eq("to_node_id", input.toId)
      .limit(1)
      .maybeSingle();
    if (!findErr && existing?.id) {
      return { id: existing.id, code: existing.code };
    }

    const geo: GeoJsonLineString = {
      type: "LineString",
      coordinates: [
        [input.fromLng, input.fromLat],
        [input.toLng, input.toLat],
      ],
    };
    // Auto lines use one core by default (single-fiber customer drops and links).
    const coreCount = input.coreCount ?? 1;
    const prefix =
      input.cableType === "drop"
        ? "DROP"
        : input.cableType === "feeder"
          ? "FDR"
          : input.cableType === "backbone"
            ? "BB"
            : "DST";

    for (let attempt = 0; attempt < 4; attempt++) {
      const suffix = `${Date.now().toString(36).toUpperCase().slice(-5)}${attempt ? `-${attempt}` : ""}`;
      const code = `AUTO-${prefix}-${suffix}`;
      const { data: cable, error } = await supabase
        .from("fiber_cables")
        .insert({
          code,
          name: input.name.slice(0, 120),
          cable_type: input.cableType,
          installation_type: "aerial",
          core_count: coreCount,
          length_meters: computeGeoJsonLengthMeters(geo),
          status: "active",
          from_node_type: input.fromType,
          from_node_id: input.fromId,
          to_node_type: input.toType,
          to_node_id: input.toId,
          geometry_geojson: geo,
          notes: "Auto-created straight line from Fiber Map node locations.",
        })
        .select("id, code")
        .single();

      if (!error && cable) {
        const cores = Array.from({ length: coreCount }, (_, i) => ({
          cable_id: cable.id,
          core_number: i + 1,
          tube_color: CORE_COLORS[Math.floor(i / 12) % CORE_COLORS.length],
          core_color: CORE_COLORS[i % CORE_COLORS.length],
          status: "available",
        }));
        const { error: coreErr } = await supabase.from("fiber_cores").insert(cores);
        if (coreErr) {
          console.warn("[fiber-auto-link] failed to seed cores:", coreErr.message);
        }
        return { id: cable.id, code: cable.code };
      }
      if (error && !/duplicate key|unique/i.test(error.message ?? "")) {
        console.warn("[fiber-auto-link] cable insert failed:", error.message);
        return null;
      }
    }
  } catch (error) {
    console.warn(
      "[fiber-auto-link] unexpected error:",
      error instanceof Error ? error.message : String(error),
    );
  }
  return null;
}

export type LocatedBox = {
  id: string;
  code: string;
  lat: number;
  lng: number;
};

export async function getLocatedFdb(
  supabase: AnyClient,
  fdbId: string,
): Promise<LocatedBox | null> {
  const { data, error } = await supabase
    .from("fiber_fdbs")
    .select("id, code, latitude, longitude")
    .eq("id", fdbId)
    .maybeSingle();
  if (error || !data) return null;
  if (!isFiniteNumber(data.latitude) || !isFiniteNumber(data.longitude)) return null;
  return { id: data.id, code: data.code, lat: data.latitude, lng: data.longitude };
}

export type LocatedOlt = {
  id: string;
  device_name: string;
  lat: number;
  lng: number;
};

export async function listLocatedOlts(supabase: AnyClient): Promise<LocatedOlt[]> {
  const { data, error } = await supabase
    .from("network_devices")
    .select("id, device_name, metadata")
    .eq("device_type", "olt");
  if (error || !data) return [];
  const out: LocatedOlt[] = [];
  for (const row of data as Array<{ id: string; device_name: string; metadata?: unknown }>) {
    const coords = readLatLng(row.metadata);
    if (coords) out.push({ id: row.id, device_name: row.device_name, lat: coords.lat, lng: coords.lng });
  }
  return out;
}

export function findNearestOlt(
  olts: LocatedOlt[],
  lat: number,
  lng: number,
): LocatedOlt | null {
  let best: LocatedOlt | null = null;
  let bestDist = Number.POSITIVE_INFINITY;
  for (const olt of olts) {
    const d = distanceMeters(olt.lat, olt.lng, lat, lng);
    if (d < bestDist) {
      bestDist = d;
      best = olt;
    }
  }
  return best;
}
