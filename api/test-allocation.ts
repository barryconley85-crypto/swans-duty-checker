import { createClient } from "@supabase/supabase-js";
import { autoAllocate } from "../src/lib/autoAllocation.js";
import { testAvailability, fixedContracts } from "../src/lib/allocationTestData.js";
import { routeMatrix } from "./routes.js";

const depot = "Swans Travel, Broadgate, Chadderton, OL9 9XA";
const norm = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const parseCsv = (text:string) => {
 const rows:string[][]=[]; let row:string[]=[], cell="", quoted=false;
 for(let i=0;i<text.length;i++){const ch=text[i];if(ch==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(ch===","&&!quoted){row.push(cell);cell="";}else if((ch==="\n"||ch==="\r")&&!quoted){if(ch==="\r"&&text[i+1]==="\n")i++;row.push(cell);cell="";if(row.some(v=>v.trim()))rows.push(row);row=[];}else cell+=ch;}
 if(cell||row.length){row.push(cell);if(row.some(v=>v.trim()))rows.push(row);}
 const headers=(rows.shift()??[]).map(x=>x.trim().toLowerCase());
 return rows.map(vals=>Object.fromEntries(headers.map((h,i)=>[h,(vals[i]??"").trim()])));
};
const clock=(v:string)=>{const m=String(v??"").match(/(?:^|\s)(\d{1,2}):(\d{2})(?:$|\s)/);return m?String(Number(m[1])).padStart(2,"0")+":"+m[2]:null;};
const day=(v:string)=>{const m=String(v??"").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);return m?m[1].padStart(2,"0")+"/"+m[2].padStart(2,"0")+"/"+m[3]:null;};
const isExcluded=(r:any)=>{
 const text=[r.pickuppoint,r.destination,r.company,r.vehicletype].join(" ").toLowerCase();
 return /clean(?:ing)?|arcadia|stewarts?\s+(?:travel|coaches|coach|transport)/i.test(text);
};
const isFixed=(r:any)=>{
 const text=[r.pickuppoint,r.destination].join(" ").toLowerCase();
 return /st bedes|ohgs|altrincham|cheadle|bramhall|worsley|city centre shuttle|macclesfield|wilmslow|alderley park/.test(text);
};
const fixedContractForRow=(r:any)=>{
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
  const {importId}=req.body??{};if(!importId)return res.status(400).json({error:"Upload the 9 November Daily Orders CSV first"});
  const db=createClient(url,pub,{global:{headers:{"x-duty-checker-key":internal}}});
  const [{data:imp,error:ie},{data:fleet,error:fe}]=await Promise.all([
   db.from("duty_imports").select("filename,raw_text").eq("id",importId).single(),
   db.from("vehicles").select("registration,capacity,active,depot").eq("active",true).eq("depot","Swans")
  ]);
  if(ie)throw ie;if(fe)throw fe;
  if(!imp?.raw_text)throw new Error("The uploaded source CSV is unavailable. Please upload the Daily Orders file again.");
  const rows=parseCsv(imp.raw_text);
  const dated=rows.filter(r=>day(r.startdatetime)==="09/11/2026");
  if(!dated.length)throw new Error("No jobs dated 09/11/2026 were found in this file. Check that the correct Daily Orders CSV was uploaded.");
  const removed=dated.filter(isExcluded), remaining=dated.filter(r=>!isExcluded(r));
  const fixedRows=remaining.filter(isFixed), candidates=remaining.filter(r=>!isFixed(r));
  const aliases:Record<string,string>={"mattholian":"Matthew Holian","matthewholian":"Matthew Holian","jonclinton":"Jonathan Clinton","johnmacdonald":"John Macdonald","steverichardson":"Stephen Richardson","chrisdronsfield":"Christopher Dronsfield","premyslawshamwedkowski":"Przemyslaw Wedkowski","mufcillingworth":"John Illingworth"};
  const availableDrivers=[...new Set(testAvailability.filter(x=>x.status==="AVAILABLE").map(x=>aliases[norm(x.driver)]??x.driver))];
  // Fixed regular drivers remain in the resource model for their protected AM/PM duties,
  // even when the daily availability sheet marks them unavailable for additional work.
  const fixedDrivers=[...new Set(fixedContracts.map(c=>c.driver))];
  const drivers=[...new Set([...availableDrivers,...fixedDrivers])];
  const vehicleMap=new Map<string,number|null>((fleet??[]).map((v:any)=>[String(v.registration).trim(),v.capacity==null?null:Number(v.capacity)]));
  for(const c of fixedContracts) if(!vehicleMap.has(c.vehicle)) vehicleMap.set(c.vehicle,null);
  const vehicles=[...vehicleMap.entries()].map(([id,capacity])=>({id,capacity}));
  const floatingJobs=candidates.map((r:any,i:number)=>({
   id:String(r.bookingid||"NO-BOOKING")+"#FLOAT#"+(i+1),
   startTime:clock(r.startdatetime),pickupTime:clock(r.pickupdatetime),
   endTime:clock(r.finishdatetime)||clock(r.backdatetime)||clock(r.leavedatetime)||clock(r.arrivaldatetime),
   origin:r.pickuppoint||null,destination:r.destination||null,
   seats:Number(r.seats)||null
  }));
  const protectedJobs=fixedRows.map((r:any,i:number)=>({row:r,contract:fixedContractForRow(r),index:i})).filter((x:any)=>x.contract).map((x:any)=>({
   id:String(x.row.bookingid||"NO-BOOKING")+"#FIXED#"+(x.index+1),
   startTime:clock(x.row.startdatetime),pickupTime:clock(x.row.pickupdatetime),
   endTime:clock(x.row.finishdatetime)||clock(x.row.backdatetime)||clock(x.row.leavedatetime)||clock(x.row.arrivaldatetime),
   origin:x.row.pickuppoint||null,destination:x.row.destination||null,seats:Number(x.row.seats)||null,
   currentDriver:x.contract.driver,currentVehicle:x.contract.vehicle,protected:true
  }));
  const unmatchedFixedRows=fixedRows.filter((r:any)=>!fixedContractForRow(r));
  const jobs=[...floatingJobs,...protectedJobs];
  const locations=[depot,...jobs.flatMap(j=>[j.origin,j.destination]).filter((v:any)=>typeof v==="string"&&v.trim())];
  const matrix=await routeMatrix(locations,{});
  const result=autoAllocate({depot,drivers,availableDrivers,vehicles,travelMinutes:matrix.travelMinutes,maxDriverShiftMinutes:900,beamWidth:120,
   jobs});
  const sourceById=new Map<string,any>(); floatingJobs.forEach((j:any,i:number)=>sourceById.set(j.id,candidates[i])); protectedJobs.forEach((j:any)=>sourceById.set(j.id,fixedRows.find((r:any)=>String(r.bookingid||"NO-BOOKING")+"#FIXED#"+(fixedRows.indexOf(r)+1)===j.id)));
  const assignments=result.assignments.map((a:any)=>{const d:any=sourceById.get(a.jobId);return {...a,bookingReference:d?.bookingid??d?.clientreference1??a.jobId,origin:d?.pickuppoint??"",destination:d?.destination??"",pickupTime:clock(d?.pickupdatetime)||clock(d?.startdatetime)||"",passengers:Number(d?.seats)||null};});
  const unallocated=result.unallocated.map((x:any)=>{const d:any=sourceById.get(x.jobId);return {...x,bookingReference:d?.bookingid??d?.clientreference1??x.jobId,origin:d?.pickuppoint??"",destination:d?.destination??"",pickupTime:clock(d?.pickupdatetime)||clock(d?.startdatetime)||"",passengers:Number(d?.seats)||null};});
  return res.json({
   mode:"TEST_DAY_PROPOSAL_ONLY",testDate:"2026-11-09",sourceFilename:imp.filename,
   sourceRows:rows.length,datedRows:dated.length,excludedRows:removed.length,fixedContractRows:fixedRows.length,
   candidateJobs:jobs.length,availableDrivers:drivers.length,availableVehicles:vehicles.length,
   exclusions:removed.map((r:any)=>({booking:r.bookingid,origin:r.pickuppoint,destination:r.destination,company:r.company,reason:"Cleaning or named subcontracted work excluded"})),
   fixedRows:fixedRows.map((r:any)=>({booking:r.bookingid,origin:r.pickuppoint,destination:r.destination,company:r.company,matchedDriver:fixedContractForRow(r)?.driver??null,matchedVehicle:fixedContractForRow(r)?.vehicle??null,reason:fixedContractForRow(r)?"Protected fixed commitment, reserved only for this actual journey window":"Regular-route row needs manual pairing confirmation"})),
   unmatchedFixedRows:unmatchedFixedRows.length,
   protectedContracts:protectedJobs.map((j:any)=>({contract:j.id,driver:j.currentDriver,vehicle:j.currentVehicle,start:j.pickupTime,finish:j.endTime,protected:true})),
   assignments,
   unallocated,
   note:"Proposal only. No assignments have been written to Coach Manager. Review route and capacity assumptions before use.",
   routeMatrix:{locationCount:matrix.locationCount,edgeCount:matrix.edgeCount,calculatedEdges:matrix.calculatedEdges,unresolved:matrix.unresolved},
   ...{totalDeadheadMinutes:result.totalDeadheadMinutes,changedDriverCount:result.changedDriverCount,changedVehicleCount:result.changedVehicleCount,complete:result.complete,notes:result.notes}
  });
 }catch(e){return res.status(400).json({error:e instanceof Error?e.message:"Test allocation failed"});}
}
