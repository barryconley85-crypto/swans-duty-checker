import { geocodeMany } from "./routes.js";

type Stop = {
  name?: string;
  address?: string;
  latitude?: number | null;
  longitude?: number | null;
  dwellMinutes?: number;
};

const validPoint = (lat: unknown, lon: unknown): lat is number =>
  typeof lat === "number" && Number.isFinite(lat) && lat >= -90 && lat <= 90 &&
  typeof lon === "number" && Number.isFinite(lon) && lon >= -180 && lon <= 180;

async function getLeg(from: [number, number], to: [number, number]) {
  const url = `https://router.project-osrm.org/route/v1/driving/${from[0]},${from[1]};${to[0]},${to[1]}?overview=false&steps=false`;
  const response = await fetch(url, { headers: { "User-Agent": "Swans-Duty-Checker/1.0" } });
  if (!response.ok) throw new Error(`Road routing service returned HTTP ${response.status}`);
  const result: any = await response.json();
  const route = result.routes?.[0];
  if (result.code !== "Ok" || !route) throw new Error("No drivable road route was found for one of the route legs.");
  return { distanceKm: Number(route.distance) / 1000, driveMinutes: Math.ceil(Number(route.duration) / 60) };
}

export default async function handler(req: any, res: any) {
  try {
    if (req.method !== "POST") return res.status(405).json({ error: "POST required" });
    const stops: Stop[] = Array.isArray(req.body?.stops) ? req.body.stops : [];
    if (stops.length < 2) return res.status(400).json({ error: "Add at least a start and finish stop before calculating the route." });
    if (stops.length > 30) return res.status(400).json({ error: "A route can contain a maximum of 30 stops." });

    const unresolvedLabels = stops.filter(s => !validPoint(s.latitude, s.longitude)).map(s => String(s.address || s.name || "").trim()).filter(Boolean);
    const geocoded = unresolvedLabels.length ? await geocodeMany([...new Set(unresolvedLabels)]) : new Map<string, [number, number]>();
    const resolved = stops.map((stop, index) => {
      const label = String(stop.address || stop.name || "").trim();
      const point = validPoint(stop.latitude, stop.longitude)
        ? [Number(stop.longitude), Number(stop.latitude)] as [number, number]
        : geocoded.get(label);
      if (!point) throw new Error(`Could not locate stop ${index + 1} (${label || "unnamed"}). Enter its latitude and longitude or a more specific address/postcode.`);
      return { ...stop, name: String(stop.name || label || `Stop ${index + 1}`), address: String(stop.address || ""), latitude: point[1], longitude: point[0] };
    });

    const legs = [];
    for (let i = 0; i < resolved.length - 1; i++) {
      const a = resolved[i], b = resolved[i + 1];
      const leg = await getLeg([a.longitude!, a.latitude!], [b.longitude!, b.latitude!]);
      legs.push({ from: a.name, to: b.name, ...leg });
    }
    const distanceKm = legs.reduce((sum, leg) => sum + leg.distanceKm, 0);
    const driveMinutes = legs.reduce((sum, leg) => sum + leg.driveMinutes, 0);
    const dwellMinutes = resolved.reduce((sum, stop) => sum + Math.max(0, Number(stop.dwellMinutes) || 0), 0);
    const contingencyMinutes = 5;
    return res.json({
      stops: resolved,
      legs,
      distanceKm: Math.round(distanceKm * 100) / 100,
      driveMinutes,
      dwellMinutes,
      contingencyMinutes,
      planningMinutes: driveMinutes + contingencyMinutes,
      elapsedMinutes: driveMinutes + dwellMinutes + contingencyMinutes,
      euBreakReviewRequired: driveMinutes >= 270,
      euBreakMessage: driveMinutes >= 270
        ? "This route reaches or exceeds 4 hours 30 minutes of driving. A qualifying 45-minute break, or permitted split break, must be planned and checked against the driver's wider duty."
        : "This route is below the 4 hours 30 minutes continuous-driving threshold on its own. The driver's other driving in the applicable period must still be checked.",
      calculatedAt: new Date().toISOString(),
      routingProvider: "OSRM road routing"
    });
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : "Route calculation failed." });
  }
}
