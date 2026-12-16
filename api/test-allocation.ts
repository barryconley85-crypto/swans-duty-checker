import { createClient } from "@supabase/supabase-js";
import { autoAllocateVehicles } from "../src/lib/autoAllocation.js";
import { routeMatrix } from "./routes.js";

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
const isExcluded=(r:any)=>{
 const booking=String(r.bookingid??"").trim().toUpperCase();
 if(circuitVehicleByBooking[booking])return false;
 const text=[r.pickuppoint,r.destination,r.company,r.vehicletype].join(" ").toLowerCase();
 return /clean(?:ing)?|stewarts?\s+(?:travel|coaches|coach|transport)/i.test(text);
};
const isFixed=(r:any)=>{
 const booking=String(r.bookingid??"").trim().toUpperCase();
 if(circuitVehicleByBooking[booking])return true;
 const text=[r.pickuppoint,r.destination].join(" ").toLowerCase();
 return /st bedes|ohgs|altrincham|cheadle|bramhall|worsley|city centre shuttle|macclesfield|wilmslow|alderley park/.test(text);
};
// These repeating circuits were identified by comparing the blank Daily Orders
// export with the completed 9 November allocation. Lock each leg to the vehicle
// actually used in the completed example so the optimiser learns the full circuit,
// rather than treating every leg as an unrelated private-hire job.
const circuitVehicleByBooking:Record<string,string>={
 "C 206/3021":"YN26VMX","C 206/3023":"YN26VMX","C 206/3022":"YN26VMX","C 206/3024":"YN26VMX","C 206/3254":"YN26VMX",
 "C 206/3211":"YD72FFM","C 206/3212":"YD72FFM","C 206/3213":"YD72FFM","C 206/3214":"YD72FFM",
 "C 206/3057":"YX74OHO","C 206/3059":"YX74OHO","C 206/3061":"YX74OHO","C 206/3060":"YX74OHO","C 206/3062":"YX74OHO","C 206/3058":"YN26VMW",
 "C 197/2806":"YN26VMW","C 197/2808":"YN26VMW","C 197/2807":"YN26VMW","C 197/2809":"YN26VMW",
 "C 197/2974":"YT22EWZ","C 197/2976":"YT22EWZ","C 197/2975":"YT22EWZ","C 197/2977":"YT22EWZ",
 "C 197/2966":"YT22EWZ","C 197/2968":"YX74OHS","C 197/2967":"YT22EWZ","C 197/2969":"YX74OHS",
 "C 197/2934":"YX66WMU","C 197/2936":"YX74OHR","C 197/2935":"YX66WMU","C 197/2937":"YX67UOD",
 "C 197/2918":"YT71GJU","C 197/2903":"YT72GOA","C 197/2920":"YX74OHR","C 197/2919":"YT71GJU","C 197/2904":"YT72GOA","C 197/2921":"YX74OHR"
};
const fixedContractForRow=(r:any)=>{
 const booking=String(r.bookingid??"").trim().toUpperCase();
 const circuitVehicle=circuitVehicleByBooking[booking];
 if(circuitVehicle)return {driver:"",vehicle:circuitVehicle,contract:"Completed-example circuit lock",start:"",finish:"",protected:true as const};
 const t=[r.pickuppoint,r.destination,r.clientreference1,r.company].join(" ").toLowerCase();
 if(/st bedes.*(mottram|hyde)|st bedes pm\s*3/.test(t))return fixedContracts.find(c=>c.driver==="Martyn Richardson");
 if(/st bedes.*middleton|st bedes pm\s*2/.test(t))return fixedContracts.find(c=>c.driver==="Stephen Richardson");
 if(/st bedes.*stockport|st bedes pm\s*4/.test(t))return fixedContracts.find(c=>c.driver==="Jason Taylor");
 if(/st bedes.*alderley|st bedes pm\s*5/.test(t))return fixedContracts.find(c=>c.driver==="Neil Reeds");
 if(/st bedes.*timperley|st bedes pm\s*7/.test(t))return fixedContracts.find(c=>c.driver==="Ashley Masterson");
 if(/st bedes.*worsley|st bedes pm\s*1/.test(t))return fixedContracts.find(c=>c.driver==="Anthony Scott");
 if(/ohgs.*r1|r1&2 rochdale/.test(t))return fixedContracts.find(c=>c.driver==="Alan Fielding");
 if(/ohgs.*r3|r3.*dukinfield/.test(t))return fixedContracts.find(c=>c.driver==="John Macdonald");
 if(/ohgs.*r4|r4.*saddleworth/.test(t))return fixedContracts.find(c=>c.driver==="Steve King");
 if(/worsley route/.test(t))return fixedContracts.find(c=>c.driver==="Anthony Hufton");
 if(/city centre shuttle/.test(t))return fixedContracts.find(c=>c.driver==="Lee Simpson");
 if(/route 2.*cheadle|cheadle.*bramhall/.test(t))return fixedContracts.find(c=>c.driver==="Joanne Marshall");
 if(/altrincham school/.test(t))return fixedContracts.find(c=>c.driver==="Jonathan Clinton");
 if(/macclesfield|wilmslow train station/.test(t))return fixedContracts.find(c=>c.driver==="Andy Ellis");
 return null;
};
export default async function handler(req:any,res:any){
 try{
  if(req.method!=="POST")return res.status(405).json({error:"POST required"});
  const url=process.env.SUPABASE_URL,pub=process.env.SUPABASE_PUBLISHABLE_KEY,internal=process.env.DUTY_CHECKER_DB_KEY;
  if(!url||!pub||!internal)return res.status(503).json({error:"Supabase is not configured"});
  const {importId,testDate:requestedDate}=req.body??{};if(!importId)return res.status(400).json({error:"Upload the Daily Orders CSV first"});
  const db=createClient(url,pub,{global:{headers:{"x-duty-checker-key":internal}}});
  const [{data:imp,error:ie},{data:fleet,error:fe}]=await Promise.all([
   db.from("duty_imports").select("filename,raw_text").eq("id",importId).single(),
   db.from("vehicles").select("registration,capacity,active,depot").eq("active",true).eq("depot","Swans")
  ]);
  if(ie)throw ie;if(fe)throw fe;
  if(!imp?.raw_text)throw new Error("The uploaded source CSV is unavailable. Please upload the Daily Orders file again.");
  const rows=parseCsv(imp.raw_text);
  const availableDates=[...new Set(rows.map(r=>day(r.startdatetime)).filter(Boolean))] as string[];
  const targetDate=String(requestedDate||availableDates[0]||"");
  if(!targetDate)throw new Error("No usable service date was found in STARTDATETIME.");
  if(availableDates.length>1&&!requestedDate)throw new Error("This file contains multiple service dates. Select the date to test.");
  const dated=rows.filter(r=>day(r.startdatetime)===targetDate);
  if(!dated.length)throw new Error(`No jobs dated ${targetDate} were found in this file.`);
  const remaining=dated;
  const candidates=remaining;
  const removed:any[]=[];
  const fixedRows:any[]=[];
  const vehicleMap=new Map<string,number|null>((fleet??[]).map((v:any)=>[String(v.registration).trim(),v.capacity==null?null:Number(v.capacity)]));
  const vehicles=[...vehicleMap.entries()].map(([id,capacity])=>({id,capacity}));
  const floatingJobs=candidates.map((r:any,i:number)=>({
   id:String(r.bookingid||"NO-BOOKING")+"#FLOAT#"+(i+1),
   startTime:clock(r.startdatetime),pickupTime:clock(r.pickupdatetime),
   endTime:clock(r.finishdatetime)||clock(r.backdatetime)||clock(r.leavedatetime)||clock(r.arrivaldatetime),
   origin:r.pickuppoint||null,destination:r.destination||null,
   seats:Number(r.seats)||null,
   currentVehicle:r.vehicleid||null,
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
  const assignments=result.assignments.map((a:any)=>{const d:any=sourceById.get(a.jobId);return {...a,bookingReference:d?.bookingid??d?.clientreference1??a.jobId,origin:d?.pickuppoint??"",destination:d?.destination??"",pickupTime:clock(d?.pickupdatetime)||clock(d?.startdatetime)||"",passengers:Number(d?.seats)||null,originalVehicle:d?.vehicleid||null,originalDriver:d?.drivername||null};});
  const unallocated=result.unallocated.map((x:any)=>{const d:any=sourceById.get(x.jobId);return {...x,bookingReference:d?.bookingid??d?.clientreference1??x.jobId,origin:d?.pickuppoint??"",destination:d?.destination??"",pickupTime:clock(d?.pickupdatetime)||clock(d?.startdatetime)||"",passengers:Number(d?.seats)||null};});
  return res.json({
   mode:"TEST_DAY_PROPOSAL_ONLY",testDate:targetDate,sourceFilename:imp.filename,
   sourceRows:rows.length,datedRows:dated.length,excludedRows:removed.length,fixedContractRows:0,
   candidateJobs:jobs.length,availableVehicles:vehicles.length,circuitLockedRows:0,
   exclusions:removed.map((r:any)=>({booking:r.bookingid,origin:r.pickuppoint,destination:r.destination,company:r.company,reason:"Cleaning or named subcontracted work excluded"})),
   baselineAssignments:dated.map((r:any)=>({booking:r.bookingid,vehicle:r.vehicleid||null,driver:r.drivername||null,passengers:Number(r.seats)||null})),
   unmatchedFixedRows:0,
   protectedContracts:[],
   assignments,
   unallocated,
   note:"Proposal only. No assignments have been written to Coach Manager. Existing vehicle and driver fields are included as the comparison baseline, not treated as fixed allocations.",
   routeMatrix:{locationCount:matrix.locationCount,edgeCount:matrix.edgeCount,calculatedEdges:matrix.calculatedEdges,unresolved:matrix.unresolved},
   ...{totalDeadheadMinutes:result.totalDeadheadMinutes,complete:result.complete,notes:result.notes}
  });
 }catch(e){return res.status(400).json({error:e instanceof Error?e.message:"Test allocation failed"});}
}
