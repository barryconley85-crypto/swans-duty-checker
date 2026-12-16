export type AllocationJob = {
  id: string;
  startTime: string | null;
  pickupTime?: string | null;
  endTime: string | null;
  origin: string | null;
  destination: string | null;
  seats?: number | null;
  currentDriver?: string | null;
  currentVehicle?: string | null;
  /** A protected master-contract duty may only use its nominated driver and vehicle. */
  protected?: boolean;
};

export type AllocationVehicle = { id: string; capacity: number | null };

export type AutoAllocationInput = {
  jobs: AllocationJob[];
  drivers: string[];
  /** Drivers available for additional work; protected contract drivers are still retained for their fixed duties. */
  availableDrivers?: string[];
  vehicles: AllocationVehicle[];
  depot: string;
  /** Keys are normalised "from|to" labels. Values are driving minutes. */
  travelMinutes: Record<string, number>;
  maxDriverShiftMinutes?: number;
  beamWidth?: number;
  changePenalty?: number;
};

export type ProposedAssignment = {
  jobId: string;
  driver: string;
  vehicle: string;
  estimatedDeadheadMinutes: number;
  explanation: string[];
};

export type AllocationRejection = { jobId: string; reason: string };

export type AutoAllocationResult = {
  assignments: ProposedAssignment[];
  unallocated: AllocationRejection[];
  totalDeadheadMinutes: number;
  changedDriverCount: number;
  changedVehicleCount: number;
  complete: boolean;
  notes: string[];
};

type PlacedJob = AllocationJob & { start: number; shiftStart: number; end: number };
type State = {
  assignments: ProposedAssignment[];
  driverLast: Map<string, PlacedJob>;
  vehicleLast: Map<string, PlacedJob>;
  driverFirstStart: Map<string, number>;
  deadhead: number;
  changes: number;
  unallocated: AllocationRejection[];
};

export const parseClockMinutes = (value: string | null | undefined): number | null => {
  const match = value?.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hours = Number(match[1]), minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return hours * 60 + minutes;
};

const normalise = (value: string) => value.trim().toLocaleLowerCase("en-GB");
const routeKey = (from: string, to: string) => `${normalise(from)}|${normalise(to)}`;
const getTravel = (input: AutoAllocationInput, from: string, to: string) => {
  const value = input.travelMinutes[routeKey(from, to)];
  return Number.isFinite(value) && value >= 0 ? value : null;
};
const forwardSpan = (start: number, end: number) => end >= start ? end - start : end + 1440 - start;
const cloneState = (state: State): State => ({
  assignments: [...state.assignments],
  driverLast: new Map(state.driverLast),
  vehicleLast: new Map(state.vehicleLast),
  driverFirstStart: new Map(state.driverFirstStart),
  deadhead: state.deadhead,
  changes: state.changes,
  unallocated: [...state.unallocated]
});

function checkResource(
  input: AutoAllocationInput,
  previous: PlacedJob | undefined,
  job: PlacedJob,
  firstStart: number | undefined,
  resourceName: string,
  isDriver: boolean
): { ok: true; deadhead: number } | { ok: false; reason: string } {
  const from = previous?.destination ?? input.depot;
  const to = job.origin;
  if (!to) return { ok: false, reason: `Duty ${job.id} has no origin, so repositioning cannot be verified.` };
  const travel = getTravel(input, from, to);
  if (travel === null) return { ok: false, reason: `Missing route estimate from "${from}" to "${to}" for ${resourceName}.` };
  // The first positioning leg must fit after the driver has signed on and completed the required 30-minute vehicle checks. Never treat minutes since midnight as available travel time.
  const available = previous ? forwardSpan(previous.end, job.start) : Math.max(0, forwardSpan((firstStart ?? job.shiftStart) + 30, job.start));
  if (travel > available) return { ok: false, reason: `${resourceName} cannot reach duty ${job.id}: ${travel} min repositioning, only ${available} min available.` };
  if (previous && previous.end > job.start && forwardSpan(job.start, previous.end) < 720) {
    return { ok: false, reason: `${resourceName} has overlapping duties ${previous.id} and ${job.id}.` };
  }
  if (isDriver) {
    const shiftStart = firstStart ?? job.start;
    const shiftLength = forwardSpan(shiftStart, job.end);
    if (shiftLength > (input.maxDriverShiftMinutes ?? 900)) {
      return { ok: false, reason: `${resourceName} would exceed the ${input.maxDriverShiftMinutes ?? 900}-minute shift limit.` };
    }
  }
  return { ok: true, deadhead: travel };
}

/**
 * Suggests an allocation using a bounded beam search. It never invents missing
 * route times: a candidate is only accepted when the required repositioning
 * estimate exists. Results are proposals and must be reviewed before applying.
 */
export function autoAllocate(input: AutoAllocationInput): AutoAllocationResult {
  const notes: string[] = [];
  const maxShift = input.maxDriverShiftMinutes ?? 900;
  const jobs: PlacedJob[] = [];
  const invalid: AllocationRejection[] = [];

  for (const raw of input.jobs) {
    const shiftStart = parseClockMinutes(raw.startTime);
    const start = parseClockMinutes(raw.pickupTime ?? raw.startTime);
    const end = parseClockMinutes(raw.endTime);
    if (shiftStart === null || start === null || end === null || !raw.origin?.trim() || !raw.destination?.trim()) {
      invalid.push({ jobId: raw.id, reason: "Missing or invalid start/end time, origin or destination. This duty was not auto-allocated." });
      continue;
    }
    jobs.push({ ...raw, start, shiftStart, end: end < start ? end + 1440 : end });
  }
  const ambiguousOvernightIds = new Set<string>();
  for (const overnight of jobs.filter(job => job.end >= 1440)) {
    const afterMidnightEnd = overnight.end - 1440;
    for (const other of jobs) {
      if (other.id !== overnight.id && other.start < afterMidnightEnd) {
        ambiguousOvernightIds.add(overnight.id);
        ambiguousOvernightIds.add(other.id);
      }
    }
  }
  if (ambiguousOvernightIds.size) {
    for (const id of ambiguousOvernightIds) invalid.push({
      jobId: id,
      reason: "A duty crosses midnight and another duty starts in the affected after-midnight window. The source has no service date to determine the correct order, so neither duty was auto-allocated."
    });
  }
  const safeJobs = jobs.filter(job => !ambiguousOvernightIds.has(job.id));
  safeJobs.sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id));

  const drivers = [...new Set(input.drivers.map(x => x.trim()).filter(Boolean))];
  const vehicles = input.vehicles.filter(v => v.id.trim());
  if (!drivers.length || !vehicles.length) {
    return {
      assignments: [], unallocated: [...invalid, ...safeJobs.map(j => ({ jobId: j.id, reason: "No usable driver or vehicle pool was supplied." }))],
      totalDeadheadMinutes: 0, changedDriverCount: 0, changedVehicleCount: 0, complete: false,
      notes: ["Automatic allocation needs a known driver pool, vehicle pool and route-time estimates."]
    };
  }

  let beam: State[] = [{
    assignments: [], driverLast: new Map(), vehicleLast: new Map(), driverFirstStart: new Map(),
    deadhead: 0, changes: 0, unallocated: [...invalid]
  }];
  const width = Math.max(1, input.beamWidth ?? 30);
  const changePenalty = input.changePenalty ?? 20;

  for (const job of safeJobs) {
    const expanded: State[] = [];
    const rejectionReasons: string[] = [];
    for (const state of beam) {
      const floatingDrivers = input.availableDrivers ? [...new Set(input.availableDrivers.map(x => x.trim()).filter(Boolean))] : drivers;
      const candidateDrivers = job.protected ? drivers.filter(d => normalise(d) === normalise(job.currentDriver ?? "")) : floatingDrivers;
      const candidateVehicles = job.protected ? vehicles.filter(v => normalise(v.id) === normalise(job.currentVehicle ?? "")) : vehicles;
      if (job.protected && (!candidateDrivers.length || !candidateVehicles.length)) rejectionReasons.push(`Protected contract ${job.id} has no complete matching driver/vehicle in the available resource pool.`);
      for (const driver of candidateDrivers) {
        const driverCheck = checkResource(input, state.driverLast.get(normalise(driver)), job,
          state.driverFirstStart.get(normalise(driver)), `driver "${driver}"`, true);
        if (!driverCheck.ok) { rejectionReasons.push(driverCheck.reason); continue; }
        for (const vehicle of candidateVehicles) {
          if (job.seats != null && vehicle.capacity != null && vehicle.capacity < job.seats) { rejectionReasons.push(`Vehicle "${vehicle.id}" has ${vehicle.capacity} seats but duty ${job.id} needs ${job.seats}.`); continue; }
          const vehicleCheck = checkResource(input, state.vehicleLast.get(normalise(vehicle.id)), job, undefined,
            `vehicle "${vehicle.id}"`, false);
          if (!vehicleCheck.ok) { rejectionReasons.push(vehicleCheck.reason); continue; }

          const next = cloneState(state);
          const driverKey = normalise(driver), vehicleKey = normalise(vehicle.id);
          const changes = Number(Boolean(job.currentDriver && normalise(job.currentDriver) !== driverKey)) +
            Number(Boolean(job.currentVehicle && normalise(job.currentVehicle) !== vehicleKey));
          next.assignments.push({
            jobId: job.id, driver, vehicle: vehicle.id,
            // Dead mileage/time is a vehicle movement. The driver and coach travel together, so do not count the same reposition twice.
            estimatedDeadheadMinutes: vehicleCheck.deadhead,
            explanation: [
              `Driver reposition: ${driverCheck.deadhead} min from ${state.driverLast.get(driverKey)?.destination ?? input.depot} to ${job.origin}`,
              `Vehicle reposition: ${vehicleCheck.deadhead} min from ${state.vehicleLast.get(vehicleKey)?.destination ?? input.depot} to ${job.origin}`,
              ...(job.protected ? ["Protected master-contract allocation, nominated driver and vehicle cannot be changed."] : []),
              job.seats != null && vehicle.capacity != null ? `Capacity: ${vehicle.capacity} seats for ${job.seats} passengers` : "Capacity not verified because passenger or vehicle capacity is missing"
            ]
          });
          next.driverLast.set(driverKey, job);
          next.vehicleLast.set(vehicleKey, job);
          if (!next.driverFirstStart.has(driverKey)) next.driverFirstStart.set(driverKey, job.shiftStart);
          next.deadhead += vehicleCheck.deadhead;
          next.changes += changes;
          expanded.push(next);
        }
      }
      const skipped = cloneState(state);
      skipped.unallocated.push({ jobId: job.id, reason: rejectionReasons[0] ?? "No driver/vehicle combination passed the current capacity, route, turnaround and shift checks." });
      expanded.push(skipped);
    }
    expanded.sort((a, b) =>
      (a.unallocated.length * 100000 + a.deadhead + a.changes * changePenalty) -
      (b.unallocated.length * 100000 + b.deadhead + b.changes * changePenalty)
    );
    const unique = new Set<string>();
    beam = expanded.filter(s => {
      const signature = s.assignments.map(a => `${a.jobId}:${normalise(a.driver)}:${normalise(a.vehicle)}`).join(";");
      if (unique.has(signature)) return false;
      unique.add(signature);
      return true;
    }).slice(0, width);
  }

  const best = beam[0] ?? { assignments: [], driverLast: new Map(), vehicleLast: new Map(), driverFirstStart: new Map(), deadhead: 0, changes: 0, unallocated: invalid };
  const changedDriverCount = best.assignments.filter(a => {
    const job = input.jobs.find(j => j.id === a.jobId);
    return Boolean(job?.currentDriver && normalise(job.currentDriver) !== normalise(a.driver));
  }).length;
  const changedVehicleCount = best.assignments.filter(a => {
    const job = input.jobs.find(j => j.id === a.jobId);
    return Boolean(job?.currentVehicle && normalise(job.currentVehicle) !== normalise(a.vehicle));
  }).length;
  if (best.unallocated.length) notes.push("Some duties remain unallocated. Review each reason; do not treat a partial plan as ready for service.");
  if (jobs.some(j => j.seats == null) || vehicles.some(v => v.capacity == null)) notes.push("Passenger or vehicle capacity is missing for some records; those assignments are not fully capacity-certified.");
  notes.push(`Shift limit used: ${maxShift} minutes. This is a planning guardrail, not a substitute for the full statutory drivers' hours and WTD assessment.`);
  return {
    assignments: best.assignments,
    unallocated: best.unallocated,
    totalDeadheadMinutes: best.deadhead,
    changedDriverCount,
    changedVehicleCount,
    complete: best.unallocated.length === 0 && best.assignments.length === input.jobs.length,
    notes
  };
}


export type VehicleOnlyAssignment = {
  jobId: string;
  vehicle: string;
  estimatedDeadheadMinutes: number;
  explanation: string[];
};
export type VehicleOnlyResult = {
  assignments: VehicleOnlyAssignment[];
  unallocated: AllocationRejection[];
  totalDeadheadMinutes: number;
  complete: boolean;
  notes: string[];
};

/**
 * Vehicle-only planning. Driver names and driver hours are deliberately not
 * considered here. Each vehicle must have confirmed capacity, no overlapping
 * duties, and enough route time to reposition, including the initial 30-minute
 * vehicle-check allowance before its first duty.
 */
export function autoAllocateVehicles(input: {
  jobs: AllocationJob[];
  vehicles: AllocationVehicle[];
  depot: string;
  travelMinutes: Record<string, number>;
}): VehicleOnlyResult {
  type VehicleState = {
    assignments: VehicleOnlyAssignment[];
    lastByVehicle: Map<string, PlacedJob>;
    unallocated: AllocationRejection[];
    deadhead: number;
    changes: number;
  };
  const invalid: AllocationRejection[] = [];
  const jobs: PlacedJob[] = [];

  for (const raw of input.jobs) {
    const shiftStart = parseClockMinutes(raw.startTime);
    const start = parseClockMinutes(raw.pickupTime ?? raw.startTime);
    const endValue = parseClockMinutes(raw.endTime);
    if (shiftStart === null || start === null || endValue === null || !raw.origin?.trim() || !raw.destination?.trim()) {
      invalid.push({ jobId: raw.id, reason: "Missing or invalid time, origin or destination. Vehicle allocation cannot be verified." });
      continue;
    }
    const end = endValue < start ? endValue + 1440 : endValue;
    jobs.push({ ...raw, start, shiftStart, end });
  }
  jobs.sort((a, b) => a.start - b.start || a.end - b.end || a.id.localeCompare(b.id));

  const vehicles = input.vehicles.filter(v => v.id.trim());
  if (!vehicles.length) {
    return {
      assignments: [],
      unallocated: [...invalid, ...jobs.map(j => ({ jobId: j.id, reason: "No vehicle pool was supplied." }))],
      totalDeadheadMinutes: 0,
      complete: false,
      notes: ["Vehicle-only allocation needs a fleet list and route-time estimates."]
    };
  }

  // Keep several competing fleet plans alive. A greedy first-fit decision can
  // consume the only suitable coach for a later high-capacity or tightly timed
  // duty, even when an alternative coach could have covered the earlier job.
  let beam: VehicleState[] = [{
    assignments: [],
    lastByVehicle: new Map(),
    unallocated: [...invalid],
    deadhead: 0,
    changes: 0
  }];
  const beamWidth = 50;
  const changePenalty = 20;
  const score = (state: VehicleState) =>
    state.unallocated.length * 100000 + state.changes * changePenalty + state.deadhead;

  for (const job of jobs) {
    const expanded: VehicleState[] = [];
    for (const state of beam) {
      const viable: Array<{ vehicle: AllocationVehicle; deadhead: number }> = [];
      const reasons: string[] = [];
      const candidates = job.protected
        ? vehicles.filter(v => normalise(v.id) === normalise(job.currentVehicle ?? ""))
        : vehicles;

      if (job.protected && !candidates.length) {
        reasons.push(`Protected commitment requires vehicle "${job.currentVehicle ?? "not specified"}", which is not available in the fleet pool.`);
      }

      for (const vehicle of candidates) {
        if (vehicle.capacity == null || !Number.isFinite(vehicle.capacity)) {
          reasons.push(`Vehicle "${vehicle.id}" has no confirmed seat capacity, so passenger capacity cannot be checked.`);
          continue;
        }
        if (job.seats == null || !Number.isFinite(job.seats) || job.seats <= 0) {
          reasons.push(`Duty ${job.id} has no valid passenger count, so vehicle capacity cannot be certified.`);
          continue;
        }
        if (vehicle.capacity < job.seats) {
          reasons.push(`Vehicle "${vehicle.id}" has ${vehicle.capacity} seats but duty ${job.id} needs ${job.seats}.`);
          continue;
        }
        const previous = state.lastByVehicle.get(normalise(vehicle.id));
        const check = checkResource(
          { jobs: input.jobs, drivers: [], vehicles, depot: input.depot, travelMinutes: input.travelMinutes },
          previous, job, undefined, `vehicle "${vehicle.id}"`, false
        );
        if (!check.ok) {
          reasons.push(check.reason);
          continue;
        }
        viable.push({ vehicle, deadhead: check.deadhead });
      }

      viable.sort((a, b) => {
        const aOriginal = Boolean(job.currentVehicle && normalise(a.vehicle.id) === normalise(job.currentVehicle));
        const bOriginal = Boolean(job.currentVehicle && normalise(b.vehicle.id) === normalise(job.currentVehicle));
        if (aOriginal !== bOriginal) return aOriginal ? -1 : 1;
        return a.deadhead - b.deadhead || a.vehicle.id.localeCompare(b.vehicle.id);
      });

      for (const option of viable) {
        const vehicleKey = normalise(option.vehicle.id);
        const next: VehicleState = {
          assignments: [...state.assignments],
          lastByVehicle: new Map(state.lastByVehicle),
          unallocated: [...state.unallocated],
          deadhead: state.deadhead + option.deadhead,
          changes: state.changes + Number(Boolean(job.currentVehicle && normalise(job.currentVehicle) !== vehicleKey))
        };
        next.assignments.push({
          jobId: job.id,
          vehicle: option.vehicle.id,
          estimatedDeadheadMinutes: option.deadhead,
          explanation: [
            `Vehicle reposition: ${option.deadhead} min from ${state.lastByVehicle.get(vehicleKey)?.destination ?? input.depot} to ${job.origin}`,
            `Capacity: ${option.vehicle.capacity} seats for ${job.seats} passengers`,
            ...(job.currentVehicle && normalise(option.vehicle.id) === normalise(job.currentVehicle)
              ? [`Existing allocation retained: ${job.currentVehicle}`]
              : job.currentVehicle
                ? [`Existing allocation changed from ${job.currentVehicle} to ${option.vehicle.id} because the original was not selected in the best feasible fleet plan.`]
                : ["No existing vehicle allocation was supplied."]),
            ...(job.protected ? ["Protected regular commitment, nominated vehicle retained."] : [])
          ]
        });
        next.lastByVehicle.set(vehicleKey, job);
        expanded.push(next);
      }

      // Keep an unallocated branch so the search can reserve scarce vehicles
      // for later duties when that produces a better overall day plan.
      const skipped: VehicleState = {
        assignments: [...state.assignments],
        lastByVehicle: new Map(state.lastByVehicle),
        unallocated: [...state.unallocated],
        deadhead: state.deadhead,
        changes: state.changes
      };
      const distinctReasons = [...new Set(reasons)];
      skipped.unallocated.push({
        jobId: job.id,
        reason: distinctReasons.length
          ? `No suitable vehicle passed all checks. Checked ${candidates.length} candidate vehicle(s). Reasons: ${distinctReasons.slice(0, 8).join(" | ")}${distinctReasons.length > 8 ? ` | and ${distinctReasons.length - 8} more` : ""}`
          : "No suitable vehicle passed the capacity, overlap and repositioning checks."
      });
      expanded.push(skipped);
    }

    expanded.sort((a, b) => score(a) - score(b));
    const unique = new Set<string>();
    beam = expanded.filter(state => {
      const signature = state.assignments.map(a => `${a.jobId}:${normalise(a.vehicle)}`).join(";");
      if (unique.has(signature)) return false;
      unique.add(signature);
      return true;
    }).slice(0, beamWidth);
  }

  const best = beam.sort((a, b) => score(a) - score(b))[0] ?? {
    assignments: [], lastByVehicle: new Map(), unallocated: [...invalid], deadhead: 0, changes: 0
  };
  const notes = [
    "Driver allocation and driver-hours checks are intentionally excluded at this stage.",
    "Vehicle legality checks cover confirmed seat capacity, duty overlap, repositioning time and a 30-minute pre-duty vehicle-check allowance. They do not replace a separate driver-hours/WTD assessment.",
    `Fleet allocation used a ${beamWidth}-plan look-ahead search to reduce avoidable conflicts between earlier and later duties.`
  ];
  if (best.unallocated.length) notes.push("Some duties remain unallocated and require review. No unsuitable vehicle has been forced onto a duty.");
  return {
    assignments: best.assignments,
    unallocated: best.unallocated,
    totalDeadheadMinutes: best.deadhead,
    complete: best.unallocated.length === 0 && best.assignments.length === input.jobs.length,
    notes
  };
}
