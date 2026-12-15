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

    const { data: routeMaster, error: masterError } = await db.from("contract_route_master").select("alias,postcode").eq("active", true);
    if (masterError) throw masterError;
    const { data: masterContracts, error: contractsError } = await db.from("master_contracts").select("service_code,service_name,service_key,regular_driver,regular_vehicle,start_area,start_location,finish_area,finish_location,active,protected");
    if (contractsError) throw contractsError;
    const { data: fleet, error: fleetError } = await db.from("vehicles").select("registration,capacity,active,depot").eq("active", true).eq("depot", "Swans");
    if (fleetError) throw fleetError;
    const { data: driverMaster, error: driverError } = await db.from("drivers").select("name,depot,active,allocation_eligible").eq("active", true).eq("allocation_eligible", true).in("depot", ["Swans", "Travelmaster", "Alderly Park"]);
    if (driverError) throw driverError;
    const masterPostcodes: Record<string, string> = {};
    for (const row of routeMaster ?? []) if (row.alias && row.postcode) masterPostcodes[row.alias] = row.postcode;
    const postcodeFrom = (value: unknown) => String(value ?? "").match(/\b([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b/i)?.[1]?.replace(/\s+/g, " ").toUpperCase();
    for (const contract of masterContracts ?? []) {
      const startPostcode = postcodeFrom(contract.start_location) ?? postcodeFrom(contract.start_area);
      const finishPostcode = postcodeFrom(contract.finish_location) ?? postcodeFrom(contract.finish_area);
      if (startPostcode) {
        if (contract.start_location) masterPostcodes[contract.start_location] = startPostcode;
        if (contract.start_area) masterPostcodes[contract.start_area] = startPostcode;
      }
      if (finishPostcode) {
        if (contract.finish_location) masterPostcodes[contract.finish_location] = finishPostcode;
        if (contract.finish_area) masterPostcodes[contract.finish_area] = finishPostcode;
      }
    }
    const contractsByKey = new Map<string, any[]>();
    for (const contract of masterContracts ?? []) if (contract.active && contract.protected && contract.service_key) contractsByKey.set(contract.service_key, [...(contractsByKey.get(contract.service_key) ?? []), contract]);
    // Only protect a service key when it resolves to exactly one master record. Multi-unit keys (for example two Altrincham vehicles) must never pick an arbitrary row.
    const protectedByKey = new Map([...contractsByKey.entries()].filter(([, matches]) => matches.length === 1).map(([key, matches]) => [key, matches[0]]));

    const drivers = [...new Set([
      ...(driverMaster ?? []).map((d: any) => String(d.name ?? "").trim()),
      ...duties.map((d: any) => String(d.driver_name ?? "").trim()),
      ...(masterContracts ?? []).filter((c: any) => c.active && c.protected).map((c: any) => String(c.regular_driver ?? "").trim())
    ].filter((v: string) => v && v.toUpperCase() !== "ON HIRE"))];
    const vehicleMap = new Map<string, number | null>();
    for (const d of duties) {
      const id = String(d.vehicle_id ?? "").trim();
      if (!id || id.toUpperCase() === "ON HIRE") continue;
      const capacity = Number.isFinite(Number(d.vehicle_capacity)) && d.vehicle_capacity != null ? Number(d.vehicle_capacity) : null;
      if (!vehicleMap.has(id) || (vehicleMap.get(id) == null && capacity != null)) vehicleMap.set(id, capacity);
    }
    for (const vehicle of fleet ?? []) {
      const id = String(vehicle.registration ?? "").trim();
      if (id && (!vehicleMap.has(id) || vehicleMap.get(id) == null)) vehicleMap.set(id, vehicle.capacity == null ? null : Number(vehicle.capacity));
    }
    for (const contract of masterContracts ?? []) {
      const id = String(contract.regular_vehicle ?? "").trim();
      if (id && !vehicleMap.has(id)) vehicleMap.set(id, null);
    }
    const vehicles = [...vehicleMap.entries()].map(([id, capacity]) => ({ id, capacity }));
    const locations = [depot, ...duties.flatMap((d: any) => [d.origin, d.destination]).filter((v: any) => typeof v === "string" && v.trim())];
    const matrix = await routeMatrix(locations, masterPostcodes);
    const result = autoAllocate({
      depot,
      drivers,
      vehicles,
      travelMinutes: matrix.travelMinutes,
      maxDriverShiftMinutes: 900,
      beamWidth: 40,
      jobs: duties.map((d: any) => {
        const contract = d.contract_service_key ? protectedByKey.get(d.contract_service_key) as any : null;
        const isProtected = Boolean(contract?.regular_driver && contract?.regular_vehicle);
        return {
        id: String(d.id),
        startTime: d.start_time,
        pickupTime: d.pickup_time,
        endTime: d.finish_time ?? d.calculated_return_position_time ?? d.return_arrival_time ?? d.leave_time,
        origin: d.origin,
        destination: d.destination,
        seats: d.seats == null ? null : Number(d.seats),
        currentDriver: isProtected ? contract.regular_driver : d.driver_name,
        currentVehicle: isProtected ? contract.regular_vehicle : d.vehicle_id,
        protected: isProtected
      };
      })
    });
    return res.json({
      importId,
      mode: "PREVIEW_ONLY",
      protectedContractCount: duties.filter((d: any) => { const c = d.contract_service_key ? protectedByKey.get(d.contract_service_key) as any : null; return Boolean(c?.regular_driver && c?.regular_vehicle); }).length,
      note: "This is a proposed allocation only. No driver or vehicle assignments have been changed in the database.",
      routeMatrix: { locationCount: matrix.locationCount, edgeCount: matrix.edgeCount, calculatedEdges: matrix.calculatedEdges, unresolved: matrix.unresolved },
      ...result
    });
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : "Automatic allocation failed" });
  }
}
