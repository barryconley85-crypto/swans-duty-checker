export type VehicleJob = {
  id: string;
  startTime: string | null;
  pickupTime: string | null;
  endTime: string | null;
  origin: string | null;
  destination: string | null;
  seats: number | null;
  rawText?: string | null;
};
export type VehicleResource = { id: string; capacity: number | null; startLocation: string; status?: string };
export type VehicleProposal = {
  jobId: string; vehicle: string; startTime: string; endTime: string;
  from: string; to: string; positioningMinutes: number; positioningKm: number | null;
  explanation: string[];
};
export type VehicleRejection = { jobId: string; reason: string };
export type VehicleAllocationResult = {
  assignments: VehicleProposal[]; unallocated: VehicleRejection[];
  excluded: { jobId: string; reason: string }[];
  vehiclesUsed: number; totalDeadheadMinutes: number; totalDeadheadKm: number;
  complete: boolean; notes: string[];
};
const clock = (v: string | null | undefined): number | null => {
  const m = v?.match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2]);
  return h < 24 && min < 60 ? h * 60 + min : null;
};
const span = (a:number,b:number) => b >= a ? b-a : b+1440-a;
const key = (a:string,b:string) => a.trim().toLocaleLowerCase("en-GB")+"|"+b.trim().toLocaleLowerCase("en-GB");
const rawFields = (s:string|null|undefined) => String(s??"").split("|").map(x=>x.trim());
export function exclusionReason(job: VehicleJob): string | null {
  const fields=rawFields(job.rawText);
  if (fields.slice(10,12).some(x=>/^SWANS1$/i.test(x))) return "Client reference SWANS1, excluded from passenger vehicle allocation.";
  if (/^(?:cleaning(?: at swans)?|mot vehicle clean|lola lift test at swans travel)$/i.test(String(job.origin??"").trim()) ||
      /^(?:cleaning(?: at swans)?|mot vehicle clean|lola lift test at swans travel)$/i.test(String(job.destination??"").trim())) return "Depot cleaning or workshop duty, excluded from passenger vehicle allocation.";
  if (/^depot cover$/i.test(String(job.origin??"").trim()) && /^depot cover$/i.test(String(job.destination??"").trim())) return "Depot cover duty, excluded from passenger vehicle allocation.";
  return null;
}
/** Vehicle-only allocation. It deliberately does not require or inspect driver records. */
export function allocateVehicles(input:{
  jobs:VehicleJob[]; vehicles:VehicleResource[];
  travelMinutes:Record<string,number>; travelDistanceKm:Record<string,number>;
}):VehicleAllocationResult {
  const excluded:VehicleAllocationResult["excluded"]=[];
  const unallocated:VehicleRejection[]=[];
  const assignments:VehicleProposal[]=[];
  const usable=input.vehicles.filter(v=>v.status!=="VOR"&&v.status!=="UNAVAILABLE"&&v.startLocation);
  const states=new Map(usable.map(v=>[v.id,{lastEnd:null as number|null,lastLocation:v.startLocation,used:false}]));
  const jobs: {job:VehicleJob;start:number;end:number}[]=[];
  for(const job of input.jobs){
    const exclusion=exclusionReason(job);
    if(exclusion){excluded.push({jobId:job.id,reason:exclusion});continue;}
    const start=clock(job.pickupTime??job.startTime), end=clock(job.endTime);
    if(start===null||end===null||!job.origin||!job.destination){
      unallocated.push({jobId:job.id,reason:"Cannot safely schedule: a usable pickup/start time, finish time, origin and destination are required. Run route reconstruction or correct the source first."});
      continue;
    }
    jobs.push({job,start,end:end<start?end+1440:end});
  }
  jobs.sort((a,b)=>a.start-b.start||b.end-a.end);
  for(const {job,start,end} of jobs){
    const candidates:{vehicle:VehicleResource;minutes:number;km:number|null;newVehicle:boolean;available:number}[]=[];
    for(const vehicle of usable){
      const state=states.get(vehicle.id)!;
      if(job.seats!==null&&vehicle.capacity!==null&&vehicle.capacity<job.seats)continue;
      if(state.lastEnd!==null&&state.lastEnd>start)continue;
      const route=input.travelMinutes[key(state.lastLocation,job.origin!)];
      if(route===undefined||!Number.isFinite(route))continue;
      const available=state.lastEnd===null?start:span(state.lastEnd,start);
      if(route>available)continue;
      const km=input.travelDistanceKm[key(state.lastLocation,job.origin!)]??null;
      candidates.push({vehicle,minutes:route,km,newVehicle:!state.used,available});
    }
    candidates.sort((a,b)=>Number(a.newVehicle)-Number(b.newVehicle)||a.minutes-b.minutes||(a.km??1e9)-(b.km??1e9)||a.vehicle.id.localeCompare(b.vehicle.id));
    const chosen=candidates[0];
    if(!chosen){
      const capacityFits=usable.filter(v=>job.seats===null||v.capacity===null||v.capacity>=job.seats);
      unallocated.push({jobId:job.id,reason:capacityFits.length
        ?"No eligible vehicle can reach this job from its depot or previous job within the available time, or a required route is unresolved."
        :"No available vehicle has sufficient recorded capacity for "+job.seats+" passengers."});
      continue;
    }
    const state=states.get(chosen.vehicle.id)!;
    assignments.push({jobId:job.id,vehicle:chosen.vehicle.id,startTime:job.pickupTime??job.startTime!,endTime:job.endTime!,
      from:state.lastLocation,to:job.destination!,positioningMinutes:chosen.minutes,positioningKm:chosen.km,
      explanation:[state.used?"Reused vehicle from its previous job location.":"First job, vehicle positioned from its registered depot.",
        "Positioning: "+chosen.minutes+" minutes"+(chosen.km===null?" (distance unresolved)":" and "+chosen.km.toFixed(1)+" km")+".",
        job.seats!==null&&chosen.vehicle.capacity!==null?"Capacity: "+chosen.vehicle.capacity+" seats for "+job.seats+" passengers.":"Capacity could not be fully verified."]});
    state.used=true;state.lastEnd=end;state.lastLocation=job.destination!;
  }
  const used=new Set(assignments.map(a=>a.vehicle));
  const totalDeadheadMinutes=assignments.reduce((n,a)=>n+a.positioningMinutes,0);
  const totalDeadheadKm=assignments.reduce((n,a)=>n+(a.positioningKm??0),0);
  return {assignments,unallocated,excluded,vehiclesUsed:used.size,totalDeadheadMinutes,totalDeadheadKm:Number(totalDeadheadKm.toFixed(2)),
    complete:unallocated.length===0,notes:["Vehicle-only preview. No driver data or driver-hours/WTD decisions are used.","The allocator minimises additional vehicles first, then prefers the closest feasible vehicle based on its last known location.","A job is not chained after a previous job unless its finish time and onward route are available.","No assignments have been written to the imported duties."]};
}
