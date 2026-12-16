import { createClient } from "@supabase/supabase-js";
import { autoAllocateVehicles } from "../src/lib/autoAllocation.js";
import { routeMatrix } from "./routes.js";
import { fixedContracts as legacyPairings } from "../src/lib/allocationTestData.js";

const depot = "Swans Travel, Broadgate, Chadderton, OL9 9XA";
const parseCsv = (text:string) => {
 const rows:string[][]=[]; let row:string[]=[], cell="", quoted=false;
 for(let i=0;i<text.length;i++){const ch=text[i];if(ch==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(ch===","&&!quoted){row.push(cell);cell="";}else if((ch==="\n"||ch==="\r")&&!quoted){if(ch==="\r"&&text[i+1]==="\n")i++;row.push(cell);cell="";if(row.some(v=>v.trim()))rows.push(row);row=[];}else cell+=ch;}
 if(cell||row.length){row.push(cell);if(row.some(v=>v.trim()))rows.push(row);}
 const headers=(rows.shift()??[]).map(x=>x.trim().toLowerCase());
 return rows.map(vals=>Object.fromEntries(headers.map((h,i)=>[h,(vals[i]??"").trim()])));
};
const clock=(v:string)=>{const m=String(v??"").match(/(?:^|\s)(\d{1,2}):(\d{2})(?:$|\s)/);return m?String(Number(m[1])).padStart(2,"0")+":"+m[2]:null;};
const addMinutes=(value:string,minutes:number)=>{const [h,m]=value.split(":").map(Number);const total=((h*60+m+minutes)%1440+1440)%1440;return String(Math.floor(total/60)).padStart(2,"0")+":"+String(total%60).padStart(2,"0");};
const subtractMinutes=(value:string,minutes:number)=>addMinutes(value,-minutes);
const day=(v:string)=>{const m=String(v??"").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);return m?m[1].padStart(2,"0")+"/"+m[2].padStart(2,"0")+"/"+m[3]:null;};
const normaliseRegistration=(value:string)=>String(value??"").toUpperCase().trim().replace(/[ ]+(TM|CH)$/,"").replace(/[^A-Z0-9]/g,"");
const isExcluded=(r:any)=>/cleaning/i.test([r.pickuppoint,r.destination,r.clientreference1,r.clientreference2].filter(Boolean).join(" "))||/stewarts/i.test(String(r.company??""));
export default async function handler(req:any,res:any){
 try{
  if(req.method!=="POST")return res.status(405).json({error:"POST required"});
  const url=process.env.SUPABASE_URL,pub=process.env.SUPABASE_PUBLISHABLE_KEY,internal=process.env.DUTY_CHECKER_DB_KEY;
  if(!url||!pub||!internal)return res.status(503).json({error:"Supabase is not configured"});
  const {importId,testDate:requestedDate}=req.body??{};if(!importId)return res.status(400).json({error:"Upload the Daily Orders CSV first"});
  const db=createClient(url,pub,{global:{headers:{"x-duty-checker-key":internal}}});
  const [{data:imp,error:ie},{data:fleet,error:fe},{data:masterRows,error:me}]=await Promise.all([
   db.from("duty_imports").select("filename,raw_text").eq("id",importId).single(),
   db.from("vehicles").select("registration,capacity,active,depot").eq("active",true).eq("depot","Swans"),
   db.from("master_contracts").select("*").eq("active",true).order("contract_name").order("service_code")
  ]);
  if(ie)throw ie;if(fe)throw fe;if(me)throw me;
  if(!imp?.raw_text)throw new Error("The uploaded source CSV is unavailable. Please upload the Daily Orders file again.");
  const rows=parseCsv(imp.raw_text);
  const availableDates=[...new Set(rows.map(r=>day(r.startdatetime)).filter(Boolean))] as string[];
  const targetDate=String(requestedDate||availableDates[0]||"");
  if(!targetDate)throw new Error("No usable service date was found in STARTDATETIME.");
  if(availableDates.length>1&&!requestedDate)throw new Error("This file contains multiple service dates. Select the date to test.");
  const dated=rows.filter(r=>day(r.startdatetime)===targetDate);
  if(!dated.length)throw new Error(`No jobs dated ${targetDate} were found in this file.`);
  const removed=dated.filter((r:any)=>isExcluded(r));
  const candidates=dated.filter((r:any)=>!isExcluded(r));
  const fixedRows:any[]=(masterRows??[]).filter((r:any)=>r.protected).map((r:any)=>({
   contract:r.contract_name,service:r.service_name,serviceCode:r.service_code,
   driver:r.regular_driver||null,vehicle:r.regular_vehicle||null,
   start:r.am_arrival_time||null,finish:r.pm_finish_time||null,
   startArea:r.start_area||null,finishArea:r.finish_area||null,
   status:r.regular_vehicle&&r.am_arrival_time&&r.pm_finish_time?"CONFIGURED":"INCOMPLETE",
   active:r.active,protected:r.protected,operatingDays:r.operating_days??[]
  }));
  const vehicleMap=new Map<string,{registration:string;capacity:number|null}>((fleet??[]).map((v:any)=>[normaliseRegistration(v.registration),{registration:String(v.registration).trim(),capacity:v.capacity==null?null:Number(v.capacity)}]));
  const vehicles=[...vehicleMap.values()].map((v:any)=>({id:v.registration,capacity:v.capacity}));
  const floatingJobs=candidates.map((r:any,i:number)=>({
   id:String(r.bookingid||"NO-BOOKING")+"#FLOAT#"+(i+1),
   startTime:clock(r.startdatetime),pickupTime:clock(r.pickupdatetime),
   endTime:clock(r.finishdatetime)||clock(r.backdatetime)||clock(r.leavedatetime)||clock(r.arrivaldatetime),
   origin:r.pickuppoint||null,destination:r.destination||null,
   seats:Number(r.seats)||null,
   currentVehicle:vehicleMap.get(normaliseRegistration(r.vehicleid))?.registration||null,
   currentDriver:r.drivername||null
  }));
  const protectedJobs:any[]=[];
  const unmatchedFixedRows:any[]=[];
  const jobs=[...floatingJobs];
  const locations=[depot,...jobs.flatMap(j=>[j.origin,j.destination]).filter((v:any)=>typeof v==="string"&&v.trim())];
  const matrix=await routeMatrix(locations,{});
  // Daily Orders often exports STARTDATETIME as a date only. Where no sign-on
  // time exists, derive the earliest feasible sign-on from the actual depot
  // route plus the mandatory 30-minute vehicle check period. Do not invent a
  // departure time when the route itself is unresolved.
  for(const job of jobs){
   // When the export has no finish time, use the routed passenger journey
   // duration, plus the configured five-minute contingency. Never assume a
   // blanket two-hour duty block, which creates false overlaps and blocks
   // vehicles from legitimate later circuit legs.
   if(!job.endTime&&job.pickupTime&&job.origin&&job.destination){
    const key=job.origin.trim().toLocaleLowerCase("en-GB")+"|"+job.destination.trim().toLocaleLowerCase("en-GB");
    const journey=matrix.travelMinutes[key];
    if(Number.isFinite(journey))job.endTime=addMinutes(job.pickupTime,Number(journey)+5);
   }
   if(!job.startTime&&job.pickupTime&&job.origin){
    const key=depot.trim().toLocaleLowerCase("en-GB")+"|"+job.origin.trim().toLocaleLowerCase("en-GB");
    const firstLeg=matrix.travelMinutes[key];
    if(Number.isFinite(firstLeg))job.startTime=subtractMinutes(job.pickupTime,Number(firstLeg)+30);
   }
  }
  const result=autoAllocateVehicles({depot,vehicles,travelMinutes:matrix.travelMinutes,jobs});
  const sourceById=new Map<string,any>(); floatingJobs.forEach((j:any,i:number)=>sourceById.set(j.id,candidates[i]));
  const duplicateGroups=new Map<string,any[]>();
  for(const r of candidates){const key=String(r.bookingid||"").trim();if(key){const group=duplicateGroups.get(key)||[];group.push(r);duplicateGroups.set(key,group);}}
  const duplicateFlags=(d:any)=>{const group=duplicateGroups.get(String(d?.bookingid||"").trim())||[];if(group.length<2)return [];const vehicles=[...new Set(group.map(x=>normaliseRegistration(x.vehicleid)).filter(Boolean))];const drivers=[...new Set(group.map(x=>String(x.drivername||"").trim()).filter(Boolean))];return [vehicles.length>1?"Booking reference appears against multiple vehicles, verify whether multiple coaches are required.":"Booking reference appears more than once, verify duplicate rows or driver split.",...(drivers.length>1?["Multiple driver names are recorded against this booking reference."]:[])];};
  const capacityFor=(vehicle:string|null|undefined)=>vehicleMap.get(normaliseRegistration(vehicle||""))?.capacity??null;
  const assignments=result.assignments.map((a:any)=>{const d:any=sourceById.get(a.jobId);const passengers=Number(d?.seats)||null;const capacity=capacityFor(a.vehicle);return {...a,bookingReference:d?.bookingid??d?.clientreference1??a.jobId,origin:d?.pickuppoint??"",destination:d?.destination??"",pickupTime:clock(d?.pickupdatetime)||clock(d?.startdatetime)||"",passengers,seats:passengers,vehicleCapacity:capacity,spareSeats:passengers!=null&&capacity!=null?capacity-passengers:null,originalVehicle:d?.vehicleid||null,originalDriver:d?.drivername||null,reviewFlags:duplicateFlags(d)};});
  const unallocated=result.unallocated.map((x:any)=>{const d:any=sourceById.get(x.jobId);const passengers=Number(d?.seats)||null;return {...x,bookingReference:d?.bookingid??d?.clientreference1??x.jobId,origin:d?.pickuppoint??"",destination:d?.destination??"",pickupTime:clock(d?.pickupdatetime)||clock(d?.startdatetime)||"",passengers,seats:passengers,originalVehicle:d?.vehicleid||null,originalDriver:d?.drivername||null,reviewFlags:duplicateFlags(d)};});
  return res.json({
   mode:"TEST_DAY_PROPOSAL_ONLY",testDate:targetDate,sourceFilename:imp.filename,
   sourceRows:rows.length,datedRows:dated.length,excludedRows:removed.length,fixedContractRows:0,
   candidateJobs:jobs.length,availableVehicles:vehicles.length,circuitLockedRows:0,
   exclusions:removed.map((r:any)=>({booking:r.bookingid,origin:r.pickuppoint,destination:r.destination,company:r.company,reason:"Cleaning or named subcontracted work excluded"})),
   baselineAssignments:dated.map((r:any)=>({booking:r.bookingid,vehicle:r.vehicleid||null,driver:r.drivername||null,passengers:Number(r.seats)||null})),
   unmatchedFixedRows:fixedRows.filter((x:any)=>x.status!=="CONFIGURED").length,
   protectedContracts:fixedRows,
   legacyPairingsForReview:legacyPairings.map((x:any)=>({...x,status:"LEGACY_SEED_REQUIRES_CONFIRMATION",applied:false})),
   duplicateReview:[...duplicateGroups.entries()].filter(([,group])=>group.length>1).map(([bookingReference,group])=>({bookingReference,rowCount:group.length,vehicles:[...new Set(group.map(x=>x.vehicleid).filter(Boolean))],drivers:[...new Set(group.map(x=>x.drivername).filter(Boolean))],passengerCounts:[...new Set(group.map(x=>Number(x.seats)||null))]})),
   assignments,
   unallocated,
   note:"Proposal only. No assignments have been written to Coach Manager. Existing vehicle allocations are retained where they pass capacity, timing and route checks. Any proposed change is identified in the assignment explanation. Driver allocation and statutory driver-hours checks are not performed by this vehicle-only test.",
   routeMatrix:{locationCount:matrix.locationCount,edgeCount:matrix.edgeCount,calculatedEdges:matrix.calculatedEdges,unresolved:matrix.unresolved},
   ...{totalDeadheadMinutes:result.totalDeadheadMinutes,complete:result.complete,notes:result.notes}
  });
 }catch(e){return res.status(400).json({error:e instanceof Error?e.message:"Test allocation failed"});}
}
