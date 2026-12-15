import { createClient } from "@supabase/supabase-js";
import { autoAllocate } from "../src/lib/autoAllocation.js";
import { routeMatrix } from "./routes.js";

const depot = "Swans Travel, Broadgate, Chadderton, OL9 9XA";

export default async function handler(req: any, res: any) {
  try {
    if (req.method !== "POST") return res.status(405).json({ error: "POST required" });
    const url = process.env.SUPABASE_URL, pub = process.env.SUPABASE_PUBLISHABLE_KEY, internal = process.env.DUTY_CHECKER_DB_KEY;
    if (!url || !pub || !internal) return res.status(503).json({ error: "Supabase is not configured" });
    const { importId } = req.body ?? {};
    if (!importId) return res.status(400).json({ error: "importId required" });

    const db = createClient(url, pub, { global: { headers: { "x-duty-checker-key": internal } } });
    const { data: rows, error } = await db.from("duties").select("*").eq("import_id", importId).order("sort_order");
    if (error) throw error;
    const duties = rows ?? [];
    if (!duties.length) return res.status(400).json({ error: "No imported duties were found for this report." });

    const { data: master, error: masterError } = await db.from("contract_route_master").select("alias,postcode").eq("active", true);
    if (masterError) throw masterError;
    const masterPostcodes: Record<string, string> = {};
    for (const row of master ?? []) if (row.alias && row.postcode) masterPostcodes[row.alias] = row.postcode;

    const [{ data: driverRows, error: driverError }, { data: vehicleRows, error: vehicleError }] = await Promise.all([
      db.from("drivers").select("name,depot,active,allocation_eligible").eq("active", true).eq("allocation_eligible", true),
      db.from("vehicles").select("id,capacity,operator,active,depot").eq("active", true).eq("operator", "Swans Tvl").eq("depot", "Swans")
    ]);
    if (driverError) throw driverError;
    if (vehicleError) throw vehicleError;

    // The optimiser must use the live registers, not the empty driver/vehicle fields
    // on a newly imported daily order. Cheltenham and unassigned drivers are excluded.
    const allowedDepots = new Set(["Swans", "Travelmaster", "Alderly Park"]);
    const drivers = (driverRows ?? []).filter((d: any) => allowedDepots.has(String(d.depot ?? ""))).map((d: any) => String(d.name));
    const depotByDriver: Record<string, string> = {};
    for (const d of driverRows ?? []) {
      const base = String(d.depot ?? "");
      if (!drivers.includes(String(d.name))) continue;
      depotByDriver[String(d.name)] = base === "Travelmaster" ? "Travelmaster, Manchester Road, Carrington, M31 4RA"
        : base === "Alderly Park" ? "Alderley Park, Macclesfield, SK10 4TG" : depot;
    }

    // Authority vehicles are excluded by the register filter. The CH-marked
    // Cheltenham vehicle is also excluded from this Manchester/Carrington plan.
    const excludedCheltenham = new Set(["YT23HYO"]);
    const vehicles = (vehicleRows ?? [])
      .filter((v: any) => !excludedCheltenham.has(String(v.id).toUpperCase()))
      .map((v: any) => ({ id: String(v.id), capacity: v.capacity == null ? null : Number(v.capacity) }));
    const carringtonVehicles = new Set(["K21SWA","YT73HZZ","YD19HGX","YD22BYG","YD22BYH","YT71GJU","YX74OHN","YX74OHS","LF71DKY"]);
    const alderleyVehicles = new Set(["RJ19HVU","SK18YSL"]);
    const depotByVehicle: Record<string, string> = {};
    for (const v of vehicles) depotByVehicle[v.id] = alderleyVehicles.has(v.id)
      ? "Alderley Park, Macclesfield, SK10 4TG"
      : carringtonVehicles.has(v.id) ? "Travelmaster, Manchester Road, Carrington, M31 4RA" : depot;

    const locations = [...new Set([depot, ...Object.values(depotByDriver), ...Object.values(depotByVehicle),
      ...duties.flatMap((d: any) => [d.origin, d.destination]).filter((v: any) => typeof v === "string" && v.trim())])];
    const matrix = await routeMatrix(locations, masterPostcodes);
    const result = autoAllocate({
      depot,
      drivers,
      vehicles,
      driverStartLocations: depotByDriver,
      vehicleStartLocations: depotByVehicle,
      travelMinutes: matrix.travelMinutes,
      travelDistanceKm: matrix.travelDistanceKm,
      maxDriverShiftMinutes: 900,
      beamWidth: 40,
      jobs: duties.map((d: any) => ({
        id: String(d.id),
        startTime: d.start_time,
        pickupTime: d.pickup_time,
        endTime: d.finish_time ?? d.calculated_return_position_time ?? d.return_arrival_time ?? d.leave_time,
        origin: d.origin,
        destination: d.destination,
        seats: d.seats == null ? null : Number(d.seats),
        currentDriver: d.driver_name,
        currentVehicle: d.vehicle_id
      }))
    });
    const distanceAssignments = result.assignments;
    const totalDeadheadKm = result.totalDeadheadKm;
    return res.json({
      importId,
      mode: "PREVIEW_ONLY",
      note: "Proposed allocation only. Road mileage and travel times use OpenStreetMap road routing via OSRM's standard driving profile, not a coach-restricted routing profile. No driver or vehicle assignments have been changed.",
      routeMatrix: { locationCount: matrix.locationCount, edgeCount: matrix.edgeCount, calculatedEdges: matrix.calculatedEdges, calculatedDistanceEdges: matrix.calculatedDistanceEdges, unresolved: matrix.unresolved, provider: matrix.routingProvider },
      assignments: distanceAssignments,
      totalDeadheadKm,
      resourcePool: { eligibleDrivers: drivers.length, eligibleVehicles: vehicles.length, excludedCheltenhamDrivers: (driverRows ?? []).filter((d:any)=>String(d.depot??"")==="Cheltenham").length, excludedCheltenhamVehicles: excludedCheltenham.size },
      ...Object.fromEntries(Object.entries(result).filter(([key]) => key !== "assignments" && key !== "totalDeadheadKm"))
    });
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : "Automatic allocation failed" });
  }
}
