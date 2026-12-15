import { createClient } from "@supabase/supabase-js";
import { autoAllocate } from "../src/lib/autoAllocation.js";
import { testAvailability, fixedContracts } from "../src/lib/allocationTestData.js";
import { routeMatrix } from "./routes.js";

const depot = "Swans Travel, Broadgate, Chadderton, OL9 9XA";
const norm = (v: unknown) => String(v ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const excluded = (d: any) => {
  const text = [d.origin,d.destination,d.company,d.client_reference1,d.client_reference2].map(x=>String(x??"")).join(" ").toLowerCase();
  return /cleaning|vehicle cleaning|arcadia library|arcadia leisure|stewart'?s travel|stewarts travel/.test(text);
};
const protectedRoute = (d: any) => {
  const text = [d.origin,d.destination].map(x=>String(x??"")).join(" ").toLowerCase();
  return /st bedes|ohgs|altrincham|cheadle|bramhall|worsley|city centre shuttle|macclesfield|wilmslow|alderley park/.test(text);
};
export default async function handler(req:any,res:any) {
 try {
  if(req.method!=="POST") return res.status(405).json({error:"POST required"});
  const url=process.env.SUPABASE_URL,pub=process.env.SUPABASE_PUBLISHABLE_KEY,internal=process.env.DUTY_CHECKER_DB_KEY;
  if(!url||!pub||!internal) return res.status(503).json({error:"Supabase is not configured"});
  const {importId}=req.body??{};
  if(!importId) return res.status(400).json({error:"Import the Daily Orders CSV first"});
  const db=createClient(url,pub,{global:{headers:{"x-duty-checker-key":internal}}});
  const [{data:rows,error:de},{data:fleet,error:fe}]=await Promise.all([
   db.from("duties").select("*").eq("import_id",importId).order("sort_order"),
   db.from("vehicles").select("registration,capacity,active,depot").eq("active",true).eq("depot","Swans")
  ]);
  if(de) throw de; if(fe) throw fe;
  const all=rows??[];
  const removed=all.filter(excluded);
  const contractRows=all.filter(d=>!excluded(d)&&protectedRoute(d));
  const jobs=all.filter(d=>!excluded(d)&&!protectedRoute(d));
  const fixedDrivers=new Set(fixedContracts.map(c=>norm(c.driver)));
  const fixedVehicles=new Set(fixedContracts.map(c=>norm(c.vehicle)));
  const aliases:Record<string,string>={"matthewholian":"Matthew Holian","jonclinton":"Jonathan Clinton","johnmacdonald":"John Macdonald","steverichardson":"Stephen Richardson","chrisdronsfield":"Christopher Dronsfield","premyslawshamwedkowski":"Przemyslaw Wedkowski","mufcillingworth":"John Illingworth"};
  const drivers=[...new Set(testAvailability.filter(x=>x.status==="AVAILABLE").map(x=>aliases[norm(x.driver)]??x.driver).filter(x=>!fixedDrivers.has(norm(x))))];
  const vehicles=(fleet??[]).filter(v=>!fixedVehicles.has(norm(v.registration))).map(v=>({id:String(v.registration),capacity:v.capacity==null?null:Number(v.capacity)}));
  const locations=[depot,...jobs.flatMap((d:any)=>[d.origin,d.destination]).filter((x:any)=>typeof x==="string"&&x.trim())];
  const matrix=await routeMatrix(locations,{});
  const result=autoAllocate({
   depot,drivers,vehicles,travelMinutes:matrix.travelMinutes,maxDriverShiftMinutes:900,beamWidth:60,
   jobs:jobs.map((d:any)=>({id:String(d.booking_id??d.id),startTime:d.start_time,pickupTime:d.pickup_time,endTime:d.finish_time??d.return_arrival_time??d.leave_time,origin:d.origin,destination:d.destination,seats:d.seats==null?null:Number(d.seats)}))
  });
  return res.json({
   mode:"TEST_DAY_PROPOSAL_ONLY",testDate:"2026-11-09",
   sourceRows:all.length,excludedRows:removed.length,protectedContractRows:contractRows.length,
   candidateJobs:jobs.length,availableDrivers:drivers.length,availableVehicles:vehicles.length,
   exclusions:removed.map((d:any)=>({jobId:d.booking_id??d.id,origin:d.origin,destination:d.destination,reason:"Cleaning or named subcontracted service excluded"})),
   protectedContracts:fixedContracts,
   protectedRowsNote:"Recognised recurring contract rows are held out of the floating-work pool. Their fixed pairings are listed separately and must be checked against the daily run sheet.",
   note:"Proposal only. This test allocation does not write assignments back to Coach Manager. It is not a statutory drivers' hours/WTD approval.",
   routeMatrix:{locationCount:matrix.locationCount,edgeCount:matrix.edgeCount,calculatedEdges:matrix.calculatedEdges,unresolved:matrix.unresolved},
   ...result
  });
 } catch(e) { return res.status(400).json({error:e instanceof Error?e.message:"Test allocation failed"}); }
}
