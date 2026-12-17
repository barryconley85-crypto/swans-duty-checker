import { createClient } from "@supabase/supabase-js";

const fields = ["service_code","contract_name","service_name","service_type","regular_driver","regular_vehicle","vehicle_capacity","start_area","start_location","am_departure_time","am_arrival_time","am_average_minutes","finish_area","finish_location","pm_departure_time","pm_finish_time","pm_average_minutes","operating_days","notes","active","protected","am_route","pm_route","am_route_distance_km","am_route_drive_minutes","am_route_planning_minutes","am_route_calculated_at","pm_route_distance_km","pm_route_drive_minutes","pm_route_planning_minutes","pm_route_calculated_at"];
export default async function handler(req:any,res:any){
  try{
    const url=process.env.SUPABASE_URL,pub=process.env.SUPABASE_PUBLISHABLE_KEY,internal=process.env.DUTY_CHECKER_DB_KEY;
    if(!url||!pub||!internal)return res.status(503).json({error:"Supabase is not configured"});
    const db=createClient(url,pub,{global:{headers:{"x-duty-checker-key":internal}}});
    if(req.method==="GET"){
      const {data,error}=await db.from("master_contracts").select("*").order("contract_name").order("service_code");
      if(error)throw error; return res.json({contracts:data??[]});
    }
    if(req.method==="POST"){
      const body=req.body??{};
      if(!body.service_code||!body.contract_name||!body.service_name)return res.status(400).json({error:"Service code, contract and service name are required."});
      const row:any={}; for(const key of fields) if(body[key]!==undefined) row[key]=body[key];
      for(const key of ["am_average_minutes","pm_average_minutes","vehicle_capacity"]) if(row[key]===""||row[key]===null) row[key]=null; else if(row[key]!==undefined) row[key]=Number(row[key]);
      for(const key of ["am_departure_time","am_arrival_time","pm_departure_time","pm_finish_time"]) if(row[key]==="") row[key]=null;
      const {data,error}=await db.from("master_contracts").upsert(row,{onConflict:"service_code"}).select("*").single();
      if(error)throw error; return res.json({contract:data});
    }
    return res.status(405).json({error:"GET or POST required"});
  }catch(e){return res.status(500).json({error:e instanceof Error?e.message:"Master contracts request failed"});}
}