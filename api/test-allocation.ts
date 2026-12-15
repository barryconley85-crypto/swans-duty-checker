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
const day=(v:string)=>{const m=String(v??"").match(/^(\d{1,2})\\/(\d{1,2})\\/(\d{4})/);return m?m[1].padStart(2,"0")+"/"+m[2].padStart(2,"0")+"/"+m[3]:null;};
const isExcluded=(r:any)=>{
 const text=[r.pickuppoint,r.destination,r.company,r.vehicletype].join(" ").toLowerCase();
 return /clean(?:ing)?|arcadia|stewarts?\s+(?:travel|coaches|coach|transport)/i.test(text);
};
const isFixed=(r:any)=>{
 const text=[r.pickuppoint,r.destination].join(" ").toLowerCase();
 return /st bedes|ohgs|altrincham|cheadle|bramhall|worsley|city centre shuttle|macclesfield|wilmslow|alderley park/.test(text);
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
  const fixedDrivers=new Set(fixedContracts.map(c=>norm(c.driver)));
  const fixedVehicles=new Set(fixedContracts.map(c=>norm(c.vehicle)));
  const aliases:Record<string,string>={"mattholian":"Matthew Holian","matthewholian":"Matthew Holian","jonclinton":"Jonathan Clinton","johnmacdonald":"John Macdonald","steverichardson":"Stephen Richardson","chrisdronsfield":"Christopher Dronsfield","premyslawshamwedkowski":"Przemyslaw Wedkowski","mufcillingworth":"John Illingworth"};
  const drivers=[...new Set(testAvailability.filter(x=>x.status==="AVAILABLE").map(x=>aliases[norm(x.driver)]??x.driver).filter(x=>!fixedDrivers.has(norm(x))))];
  const vehicles=(fleet??[]).filter(v=>!fixedVehicles.has(norm(v.registration))).map(v=>({id:String(v.registration),capacity:v.capacity==null?null:Number(v.capacity)}));
  const jobs=candidates.map((r:any,i:number)=>({
   id:String(r.bookingid||"NO-BOOKING")+"#"+(i+1),
   startTime:clock(r.startdatetime),pickupTime:clock(r.pickupdatetime),
   endTime:clock(r.finishdatetime)||clock(r.leavedatetime)||clock(r.backdatetime),
   origin:r.pickuppoint||null,destination:r.destination||null,
   seats:Number(r.seats)||null
  }));
  const locations=[depot,...jobs.flatMap(j=>[j.origin,j.destination]).filter((v:any)=>typeof v==="string"&&v.trim())];
  const matrix=await routeMatrix(locations,{});
  const result=autoAllocate({depot,drivers,vehicles,travelMinutes:matrix.travelMinutes,maxDriverShiftMinutes:900,beamWidth:80,
   jobs});
  const detailById=new Map(jobs.map((j:any,i:number)=>[j.id,{...j,company:candidates[i].company,clientReference:candidates[i].clientreference1,vehicleType:candidates[i].vehicletype}]));
  const dutyById=new Map(jobs.map((d:any)=>[String(d.id),d]));
  const assignments=result.assignments.map((a:any)=>{const d:any=dutyById.get(a.jobId);return {...a,bookingReference:d?.booking_id??d?.client_reference1??a.jobId,origin:d?.origin??"",destination:d?.destination??"",pickupTime:d?.pickup_time??d?.start_time??"",passengers:d?.seats??null};});
  const unallocated=result.unallocated.map((x:any)=>{const d:any=dutyById.get(x.jobId);return {...x,bookingReference:d?.booking_id??d?.client_reference1??x.jobId,origin:d?.origin??"",destination:d?.destination??"",pickupTime:d?.pickup_time??d?.start_time??"",passengers:d?.seats??null};});
  return res.json({
   mode:"TEST_DAY_PROPOSAL_ONLY",testDate:"2026-11-09",sourceFilename:imp.filename,
   sourceRows:rows.length,datedRows:dated.length,excludedRows:removed.length,fixedContractRows:fixedRows.length,
   candidateJobs:jobs.length,availableDrivers:drivers.length,availableVehicles:vehicles.length,
   exclusions:removed.map((r:any)=>({booking:r.bookingid,origin:r.pickuppoint,destination:r.destination,company:r.company,reason:"Cleaning or named subcontracted work excluded"})),
   fixedRows:fixedRows.map((r:any)=>({booking:r.bookingid,origin:r.pickuppoint,destination:r.destination,company:r.company,reason:"Recognised regular contract route, held out of floating allocation"})),
   protectedContracts:fixedContracts,
   assignments:result.assignments.map((a:any)=>({...a,...(detailById.get(a.jobId)??{})})),
   unallocated:result.unallocated.map((x:any)=>({...x,...(detailById.get(x.jobId)??{})})),
   note:"Proposal only. No assignments have been written to Coach Manager. Review route and capacity assumptions before use.",
   routeMatrix:{locationCount:matrix.locationCount,edgeCount:matrix.edgeCount,calculatedEdges:matrix.calculatedEdges,unresolved:matrix.unresolved},
   ...{totalDeadheadMinutes:result.totalDeadheadMinutes,changedDriverCount:result.changedDriverCount,changedVehicleCount:result.changedVehicleCount,complete:result.complete,notes:result.notes}
  });
 }catch(e){return res.status(400).json({error:e instanceof Error?e.message:"Test allocation failed"});}
}
