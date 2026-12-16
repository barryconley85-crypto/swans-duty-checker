export type PilotDuty = {
  id: string;
  startTime: string;
  endTime: string;
  origin: string;
  destination: string;
  passengers?: number | null;
  currentVehicle?: string | null;
};

export type PilotContract = {
  vehicle: string;
  capacity: number;
  am: { startTime: string; endTime: string; origin: string; destination: string };
  pm: { startTime: string; endTime: string; origin: string; destination: string };
};

export type PilotPlan = {
  vehicle: string;
  selected: Array<PilotDuty & { repositionMinutes: number; explanation: string }>;
  rejected: Array<{ duty: PilotDuty; reason: string }>;
  productiveMinutes: number;
  deadheadMinutes: number;
  availableGapMinutes: number;
  score: number;
  notes: string[];
};

const minutes = (value: string): number | null => {
  const match = value.match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const h = Number(match[1]), m = Number(match[2]);
  return h < 24 && m < 60 ? h * 60 + m : null;
};
const key = (value: string) => value.trim().toLocaleLowerCase("en-GB");
const route = (matrix: Record<string, number>, from: string, to: string) => {
  const value = matrix[`${key(from)}|${key(to)}`];
  return Number.isFinite(value) && value >= 0 ? value : null;
};

/**
 * Finds a high-value chronological sequence of work between a split contract's
 * AM and PM duties. The fixed duties are treated as immovable boundaries.
 * No driver allocation or statutory-hours assessment is performed here.
 */
export function buildSingleContractPilot(input: {
  contract: PilotContract;
  availableJobs: PilotDuty[];
  travelMinutes: Record<string, number>;
  searchLimit?: number;
}): PilotPlan {
  const { contract, travelMinutes } = input;
  const amEnd = minutes(contract.am.endTime);
  const pmStart = minutes(contract.pm.startTime);
  if (amEnd === null || pmStart === null || pmStart <= amEnd) {
    throw new Error("The pilot contract must have valid AM finish and PM start times on the same day.");
  }
  const gap = pmStart - amEnd;
  const valid: Array<PilotDuty & { start: number; end: number }> = [];
  const rejected: PilotPlan["rejected"] = [];
  for (const duty of input.availableJobs) {
    const start = minutes(duty.startTime), end = minutes(duty.endTime);
    if (start === null || end === null || end <= start || !duty.origin?.trim() || !duty.destination?.trim()) {
      rejected.push({ duty, reason: "Missing or invalid time or location." });
    } else if (duty.passengers != null && duty.passengers > contract.capacity) {
      rejected.push({ duty, reason: `Needs ${duty.passengers} seats, but ${contract.vehicle} has ${contract.capacity}.` });
    } else if (start < amEnd || end > pmStart) {
      rejected.push({ duty, reason: "Falls outside the available gap between the protected AM and PM duties." });
    } else {
      valid.push({ ...duty, start, end });
    }
  }

  // Search chronological combinations. A job can only follow the previous job
  // when the routed reposition fits in the actual time available.
  valid.sort((a, b) => a.start - b.start || a.end - b.end);
  type Candidate = { items: typeof valid; deadhead: number; productive: number };
  let best: Candidate = { items: [], deadhead: 0, productive: 0 };
  let visited = 0;
  const limit = input.searchLimit ?? 20000;
  const walk = (index: number, chosen: typeof valid, from: string, availableAt: number, deadhead: number, productive: number) => {
    if (++visited > limit) return;
    const returnLeg = route(travelMinutes, from, contract.pm.origin);
    const canFinish = returnLeg !== null && availableAt + returnLeg <= pmStart;
    const score = productive - deadhead - (returnLeg ?? 0);
    const bestScore = best.productive - best.deadhead;
    if (canFinish && (score > bestScore || (score === bestScore && chosen.length > best.items.length))) {
      best = { items: [...chosen], deadhead: deadhead + returnLeg, productive };
    }
    for (let i = index; i < valid.length && visited <= limit; i++) {
      const duty = valid[i];
      if (duty.start < availableAt) continue;
      const reposition = route(travelMinutes, from, duty.origin);
      if (reposition === null) continue;
      if (availableAt + reposition > duty.start) continue;
      walk(i + 1, [...chosen, duty], duty.destination, duty.end, deadhead + reposition, productive + (duty.end - duty.start));
    }
  };
  walk(0, [], contract.am.destination, amEnd, 0, 0);

  const selectedIds = new Set(best.items.map(x => x.id));
  for (const duty of valid) {
    if (selectedIds.has(duty.id)) continue;
    const previous = best.items.filter(x => x.start < duty.start).at(-1);
    const from = previous?.destination ?? contract.am.destination;
    const availableAt = previous?.end ?? amEnd;
    const reposition = route(travelMinutes, from, duty.origin);
    rejected.push({
      duty,
      reason: reposition === null
        ? `No route estimate from "${from}" to "${duty.origin}".`
        : availableAt + reposition > duty.start
          ? `Cannot reach the pickup: ${reposition} min repositioning, only ${Math.max(0, duty.start - availableAt)} min available.`
          : "Not selected in the highest-value combination, or it conflicts with another selected job."
    });
  }

  let previousEnd = amEnd;
  let previousLocation = contract.am.destination;
  const selected = best.items.map(duty => {
    const fromLocation = previousLocation;
    const reposition = route(travelMinutes, fromLocation, duty.origin) ?? 0;
    previousEnd = duty.end;
    previousLocation = duty.destination;
    return {
      id: duty.id, startTime: duty.startTime, endTime: duty.endTime,
      origin: duty.origin, destination: duty.destination,
      passengers: duty.passengers, currentVehicle: duty.currentVehicle,
      repositionMinutes: reposition,
      explanation: `From ${fromLocation}: ${reposition} min reposition, then duty ${duty.startTime} to ${duty.endTime}.`
    };
  });
  const returnMinutes = route(travelMinutes, previousLocation, contract.pm.origin);
  const returnFeasible = returnMinutes !== null && previousEnd + returnMinutes <= pmStart;
  const notes = [
    `Protected AM duty: ${contract.am.startTime}-${contract.am.endTime}.`,
    `Protected PM duty: ${contract.pm.startTime}-${contract.pm.endTime}.`,
    "Only this nominated vehicle is considered. No other fleet vehicles are changed.",
    "Driver allocation, driver hours and WTD are outside this pilot."
  ];
  if (returnMinutes === null) notes.push(`No route estimate is available from ${previousLocation} back to the PM contract at ${contract.pm.origin}; the plan needs route review.`);
  else if (!returnFeasible) notes.push(`The selected sequence cannot reach the PM contract: ${returnMinutes} min return journey is required.`);
  if (visited > limit) notes.push(`Search reached its ${limit}-step safety limit; increase the limit or reduce the candidate list for a complete search.`);

  return {
    vehicle: contract.vehicle,
    selected,
    rejected,
    productiveMinutes: best.productive,
    deadheadMinutes: best.deadhead + (returnMinutes ?? 0),
    availableGapMinutes: gap,
    score: best.productive - best.deadhead - (returnMinutes ?? 0),
    notes
  };
}
