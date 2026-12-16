import {createClient} from "@supabase/supabase-js";
import {allocateVehicles} from "../src/lib/vehicleAllocation.js";
import {routeMatrix} from "./routes.js";
const DEPOTS:Record<string,string>={
  Swans:"Swans Travel, Broadgate, Chadderton, OL9 9XA",
  Travelmaster:"Travelmaster, Manchester Road, Carrington, M31 4RA",
  "Alderley Park":"Alderley Park, Macclesfield, SK10 4TG"
};
export default async function handler(req:any,res:any){
  try{
    if(req.method!=="POST")return res.status(405).json({error:"POST required"});
    const url=process.env.SUPABASE_URL,pub=process.env.SUPABASE_PUBLISHABLE_KEY,internal=process.env.DUTY_CHECKER_DB_KEY;
    if(!url||!pub||!internal)return res.status(503).json({error:"Supabase is not configured"});
    const {importId}=req.body??{};if(!importId)return res.status(400).json({error:"importId required"});
    const db=createClient(url,pub,{global:{headers:{"x-duty-checker-key":internal}}});
    const [{data:rows,error:rowsError},{data:vehicles,error:vehiclesError},{data:master,error:masterError}]=await Promise.all([
      db.from("duties").select("id,sort_order,start_time,pickup_time,finish_time,arrival_time,leave_time,origin,destination,seats,raw_text,calculated_return_position_time,return_arrival_time,single_journey,return_to_depot").eq("import_id",importId).order("sort_order"),
      db.from("vehicles").select("id,registration,capacity,active,depot,operator,availability_status,availability_note").eq("active",true).eq("operator","Swans Tvl"),
      db.from("contract_route_master").select("alias,postcode").eq("active",true)
    ]);
    if(rowsError)throw rowsError;if(vehiclesError)throw vehiclesError;if(masterError)throw masterError;
    if(!rows?.length)return res.status(400).json({error:"No imported duties were found for this report."});
    const masterPostcodes:Record<string,string>={};for(const x of master??[])if(x.alias&&x.postcode)masterPostcodes[x.alias]=x.postcode;
    const vehiclePool=(vehicles??[]).filter((v:any)=>v.depot&&DEPOTS[String(v.depot)]&&v.availability_status!=="VOR"&&v.availability_status!=="UNAVAILABLE"&&v.availability_status!=="RESTRICTED")
      .map((v:any)=>({id:String(v.registration??v.id),capacity:v.capacity==null?null:Number(v.capacity),startLocation:DEPOTS[String(v.depot)],status:String(v.availability_status??"AVAILABLE")}));
    const missingDepot=(vehicles??[]).filter((v:any)=>!v.depot).map((v:any)=>String(v.registration??v.id));
    const excludedVOR=(vehicles??[]).filter((v:any)=>v.availability_status==="VOR").map((v:any)=>String(v.registration??v.id));
    const unavailable=(vehicles??[]).filter((v:any)=>v.availability_status==="UNAVAILABLE").map((v:any)=>String(v.registration??v.id));\n    const restricted=(vehicles??[]).filter((v:any)=>v.availability_status==="RESTRICTED").map((v:any)=>String(v.registration??v.id));
    const jobs=(rows??[]).map((d:any)=>({
      id:String(d.id),startTime:d.start_time,pickupTime:d.pickup_time,
      endTime:d.finish_time??d.calculated_return_position_time??d.return_arrival_time??(d.single_journey===true?d.arrival_time:null),
      origin:d.origin,destination:d.destination,seats:d.seats==null?null:Number(d.seats),rawText:d.raw_text
    }));
    const locations=[...new Set([...vehiclePool.map((v:any)=>v.startLocation),...jobs.flatMap((j:any)=>[j.origin,j.destination]).filter((x:any)=>typeof x==="string"&&x.trim())])];
    const matrix=await routeMatrix(locations,masterPostcodes);
    const result=allocateVehicles({jobs,vehicles:vehiclePool,travelMinutes:matrix.travelMinutes,travelDistanceKm:matrix.travelDistanceKm});
    return res.json({importId,mode:"VEHICLE_ONLY_PREVIEW",note:"Vehicle-only proposal. No driver records are read and no imported duty assignments are changed.",routeMatrix:{locationCount:matrix.locationCount,edgeCount:matrix.edgeCount,calculatedEdges:matrix.calculatedEdges,calculatedDistanceEdges:matrix.calculatedDistanceEdges,unresolved:matrix.unresolved,provider:matrix.routingProvider},resourcePool:{eligibleVehicles:vehiclePool.length,excludedMissingDepot:missingDepot,excludedVOR,excludedUnavailable:unavailable,excludedRestricted:restricted},...result});
  }catch(error){return res.status(400).json({error:error instanceof Error?error.message:"Vehicle allocation failed"});}
}
