export type PilotDuty = {
  id: string; startTime: string; endTime: string; origin: string; destination: string;
  passengers?: number | null; currentVehicle?: string | null;
};
export type PilotContract = {
  vehicle: string; capacity: number;
  am: { startTime: string; endTime: string; origin: string; destination: string };
  pm: { startTime: string; endTime: string; origin: string; destination: string };
};
export type PilotPlan = {
  vehicle: string;
  selected: Array<PilotDuty & { repositionMinutes: number; repositionDistanceKm: number | null; explanation: string }>;
  rejected: Array<{ duty: PilotDuty; reason: string }>;
  productiveMinutes: number; deadheadMinutes: number; deadheadDistanceKm: number | null;
  returnMinutes: number | null; returnDistanceKm: number | null;
  availableGapMinutes: number; score: number; notes: string[];
};
const minutes=(value:string):number|null=>{const m=String(value??"").match(/^(\d{1,2}):(\d{2})$/);if(!m)return null;const h=Number(m[1]),n=Number(m[2]);return h<24&&n<60?h*60+n:null;};
const key=(value:string)=>value.trim().toLocaleLowerCase("en-GB");
const pairKey=(from:string,to:string)=>`${key(from)}|${key(to)}`;
const route=(matrix:Record<string,number>,from:string,to:string)=>{const v=matrix[pairKey(from,to)];return Number.isFinite(v)&&v>=0?v:null;};
const distance=(matrix:Record<string,number>|undefined,from:string,to:string):number|null=>{const v=matrix?.[pairKey(from,to)];return typeof v==="number"&&Number.isFinite(v)&&v>=0?v:null;};
type Job=PilotDuty&{start:number;end:number};
type Path={items:Job[];productive:number;deadheadMinutes:number;deadheadKm:number|null;score:number;lastLocation:string;end:number;lastLegMinutes:number;lastLegKm:number|null};
const MINUTE_WEIGHT=1.5;
const KM_WEIGHT=1.25;
const JOB_BONUS=3;
export function buildSingleContractPilot(input:{
 contract:PilotContract;availableJobs:PilotDuty[];travelMinutes:Record<string,number>;
 travelDistanceKm?:Record<string,number>;searchLimit?:number;
}):PilotPlan{
 const {contract,travelMinutes}=input,travelDistance=input.travelDistanceKm??{};
 const amEnd=minutes(contract.am.endTime),pmStart=minutes(contract.pm.startTime);
 if(amEnd===null||pmStart===null||pmStart<=amEnd)throw new Error("The pilot contract must have valid AM finish and PM start times on the same day.");
 const gap=pmStart-amEnd,valid:Job[]=[],rejected:PilotPlan["rejected"]=[];
 for(const duty of input.availableJobs){
  const start=minutes(duty.startTime),end=minutes(duty.endTime);
  if(start===null||end===null||end<=start||!duty.origin?.trim()||!duty.destination?.trim())rejected.push({duty,reason:"Missing or invalid time or location."});
  else if(duty.passengers!=null&&duty.passengers>contract.capacity)rejected.push({duty,reason:`Needs ${duty.passengers} seats, but ${contract.vehicle} has ${contract.capacity}.`});
  else if(start<amEnd||end>pmStart)rejected.push({duty,reason:"Falls outside the available gap between the protected AM and PM duties."});
  else valid.push({...duty,start,end});
 }
 valid.sort((a,b)=>a.start-b.start||a.end-b.end||a.id.localeCompare(b.id));
 // The job graph is chronological, so dynamic programming finds the best
 // feasible path without enumerating every possible combination.
 const states:Path[]=[];
 const best:{value:Path|null}={value:null};
 const makeScore=(productive:number,deadheadMinutes:number,deadheadKm:number|null,jobCount:number)=>
  productive-MINUTE_WEIGHT*deadheadMinutes-(deadheadKm===null?0:KM_WEIGHT*deadheadKm)+JOB_BONUS*jobCount;
 const consider=(path:Path)=>{
  const returnMinutes=route(travelMinutes,path.lastLocation,contract.pm.origin);
  if(returnMinutes===null||path.end+returnMinutes>pmStart)return;
  const returnKm=distance(travelDistance,path.lastLocation,contract.pm.origin);
  const totalMinutes=path.deadheadMinutes+returnMinutes;
  const totalKm=path.deadheadKm===null||returnKm===null?null:path.deadheadKm+returnKm;
  const score=makeScore(path.productive,totalMinutes,totalKm,path.items.length);
  if(!best.value||score>best.value.score)best.value={...path,deadheadMinutes:totalMinutes,deadheadKm:totalKm,score,lastLegMinutes:returnMinutes,lastLegKm:returnKm};
 };
 const startState:Path={items:[],productive:0,deadheadMinutes:0,deadheadKm:0,score:0,lastLocation:contract.am.destination,end:amEnd,lastLegMinutes:0,lastLegKm:0};
 consider(startState);
 for(let j=0;j<valid.length;j++){
  const job=valid[j];
  let bestEnding:Path|null=null;
  const tryAppend=(prior:Path)=>{
   const reposition=route(travelMinutes,prior.lastLocation,job.origin);
   if(reposition===null||prior.end+reposition>job.start)return;
   const repositionKm=distance(travelDistance,prior.lastLocation,job.origin);
   const totalKm=prior.deadheadKm===null||repositionKm===null?null:prior.deadheadKm+repositionKm;
   const productive=prior.productive+(job.end-job.start);
   const deadhead=prior.deadheadMinutes+reposition;
   const score=makeScore(productive,deadhead,totalKm,prior.items.length+1);
   const candidate:Path={items:[...prior.items,job],productive,deadheadMinutes:deadhead,deadheadKm:totalKm,score,lastLocation:job.destination,end:job.end,lastLegMinutes:reposition,lastLegKm:repositionKm};
   if(!bestEnding||candidate.score>bestEnding.score)bestEnding=candidate;
  };
  tryAppend(startState);
  for(let i=0;i<j;i++){const prior=states[i];if(prior&&prior.end<=job.start)tryAppend(prior);}
  states[j]=bestEnding??{...startState,items:[job],productive:job.end-job.start,deadheadMinutes:Number.POSITIVE_INFINITY,deadheadKm:null,score:Number.NEGATIVE_INFINITY,lastLocation:job.destination,end:job.end};
  if(bestEnding)consider(bestEnding);
 }
 const chosen:Job[]=best.value?.items??[],chosenIds=new Set(chosen.map(x=>x.id));
 for(const duty of valid){
  if(chosenIds.has(duty.id))continue;
  const previous=[...chosen].filter(x=>x.start<duty.start).at(-1);
  const from=previous?.destination??contract.am.destination,availableAt=previous?.end??amEnd;
  const reposition=route(travelMinutes,from,duty.origin);
  rejected.push({duty,reason:reposition===null?`No route estimate from "${from}" to "${duty.origin}".`:availableAt+reposition>duty.start?`Cannot reach pickup: ${reposition} min repositioning, only ${Math.max(0,duty.start-availableAt)} min available.`:"Not selected because another feasible sequence scored better after productive time and repositioning were balanced."});
 }
 let previousLocation=contract.am.destination,previousEnd=amEnd;
 const selected=chosen.map(job=>{
  const from=previousLocation,repositionMinutes=route(travelMinutes,from,job.origin)??0,repositionDistanceKm=distance(travelDistance,from,job.origin);
  previousLocation=job.destination;previousEnd=job.end;
  return {id:job.id,startTime:job.startTime,endTime:job.endTime,origin:job.origin,destination:job.destination,passengers:job.passengers,currentVehicle:job.currentVehicle,repositionMinutes,repositionDistanceKm,explanation:`From ${from}: ${repositionMinutes} min${repositionDistanceKm===null?"":` / ${repositionDistanceKm.toFixed(1)} km`} reposition, then duty ${job.startTime} to ${job.endTime}.`};
 });
 const returnMinutes=route(travelMinutes,previousLocation,contract.pm.origin),returnDistanceKm=distance(travelDistance,previousLocation,contract.pm.origin);
 const deadheadMinutes=best.value?.deadheadMinutes??0,deadheadDistanceKm=best.value?.deadheadKm??null;
 const notes=[
  `Protected AM duty: ${contract.am.startTime}-${contract.am.endTime}.`,
  `Protected PM duty: ${contract.pm.startTime}-${contract.pm.endTime}.`,
  "Selection uses chronological dynamic programming, not a capped brute-force combination search.",
  "Scoring balances productive minutes against road repositioning time and distance.",
  "Driver allocation, driver hours and WTD are outside this pilot."
 ];
 if(Object.keys(travelDistance).length===0)notes.push("Road distance data was unavailable, so the score used road travel time only.");
 if(returnMinutes===null)notes.push(`No route estimate is available from ${previousLocation} back to the PM contract at ${contract.pm.origin}; the plan needs route review.`);
 else if(previousEnd+returnMinutes>pmStart)notes.push(`The selected sequence cannot reach the PM contract: ${returnMinutes} min return journey is required.`);
 return {vehicle:contract.vehicle,selected,rejected,productiveMinutes:best.value?.productive??0,deadheadMinutes,deadheadDistanceKm,returnMinutes,returnDistanceKm,availableGapMinutes:gap,score:best.value?.score??0,notes};
}
