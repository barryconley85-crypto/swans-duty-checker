import {createClient} from "@supabase/supabase-js";
import {routeMatrix} from "./routes.js";
import {buildSingleContractPilot, type PilotDuty} from "../src/lib/singleContractPilot.js";

const VEHICLE="YT20EPO";
const CAPACITY=57;
const COLLEGE="Macclesfield College";
const STOCKPORT="McDonalds Entrance to Stockport Rail Station";
const AM={startTime:"07:00",endTime:"08:45",origin:STOCKPORT,destination:COLLEGE};
const PM={startTime:"16:40",endTime:"17:45",origin:COLLEGE,destination:STOCKPORT};
const parseCsv=(text:string)=>{
 const rows:string[][]=[];let row:string[]=[],cell="",quoted=false;
 for(let i=0;i<text.length;i++){const ch=text[i];if(ch==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(ch===","&&!quoted){row.push(cell);cell="";}else if((ch==="\n"||ch==="\r")&&!quoted){if(ch==="\r"&&text[i+1]==="\n")i++;row.push(cell);cell="";if(row.some(v=>v.trim()))rows.push(row);row=[];}else cell+=ch;}
 if(cell||row.length){row.push(cell);if(row.some(v=>v.trim()))rows.push(row);}
 const headers=(rows.shift()??[]).map(x=>x.trim().toLowerCase());
 return rows.map(vals=>Object.fromEntries(headers.map((h,i)=>[h,(vals[i]??"").trim()])));
};
const clock=(v:string)=>{const m=String(v??"").match(/(?:^|\s)(\d{1,2}):(\d{2})(?:$|\s)/);return m?String(Number(m[1])).padStart(2,"0")+":"+m[2]:null;};
const day=(v:string)=>{const m=String(v??"").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);return m?m[1].padStart(2,"0")+"/"+m[2].padStart(2,"0")+"/"+m[3]:null;};
const reg=(v:string)=>String(v??"").toUpperCase().trim().replace(/[ ]+(TM|CH)$/,"").replace(/[^A-Z0-9]/g,"");
const excluded=(r:any)=>/cleaning|stewarts/i.test([r.pickuppoint,r.destination,r.clientreference1,r.clientreference2,r.company].filter(Boolean).join(" "));
export default async function handler(req:any,res:any){
 try{
  if(req.method!=="POST")return res.status(405).json({error:"POST required"});
  const {importId,testDate}=req.body??{};if(!importId)return res.status(400).json({error:"Upload the Daily Orders CSV first"});
  const url=process.env.SUPABASE_URL,pub=process.env.SUPABASE_PUBLISHABLE_KEY,internal=process.env.DUTY_CHECKER_DB_KEY;
  if(!url||!pub||!internal)return res.status(503).json({error:"Supabase is not configured"});
  const db=createClient(url,pub,{global:{headers:{"x-duty-checker-key":internal}}});
  const {data:imp,error}=await db.from("duty_imports").select("filename,raw_text").eq("id",importId).single();if(error)throw error;
  if(!imp?.raw_text)throw new Error("The uploaded Daily Orders CSV is unavailable.");
  const rows=parseCsv(imp.raw_text),dates=[...new Set(rows.map(r=>day(r.startdatetime)).filter(Boolean))] as string[];
  const date=String(testDate||dates[0]||"");if(!date)throw new Error("No service date found in STARTDATETIME.");
  if(dates.length>1&&!testDate)throw new Error("This CSV contains multiple dates. Select one service date.");
  const source=rows.filter(r=>day(r.startdatetime)===date&&!excluded(r));
  const jobs:PilotDuty[]=[];
  for(let i=0;i<source.length;i++){
   const r=source[i],vehicle=reg(r.vehicleid||"");
   // Keep existing YT20EPO work and unallocated work. Do not take work away from another coach.
   if(vehicle&&vehicle!==reg(VEHICLE))continue;
   const start=clock(r.pickupdatetime)||clock(r.startdatetime),end=clock(r.finishdatetime)||clock(r.backdatetime)||clock(r.leavedatetime)||clock(r.arrivaldatetime);
   if(!start||!end)continue;
   const startM=Number(start.slice(0,2))*60+Number(start.slice(3)),endM=Number(end.slice(0,2))*60+Number(end.slice(3));
   if(startM<525||endM>1000||endM<=startM)continue;
   const origin=String(r.pickuppoint||"").trim(),destination=String(r.destination||"").trim();
   if(!origin||!destination)continue;
   jobs.push({id:String(r.bookingid||"ROW-"+(i+1))+"-"+(i+1),startTime:start,endTime:end,origin,destination,passengers:Number(r.seats)||null,currentVehicle:r.vehicleid||null});
  }
  const locations=[...new Set([AM.destination,PM.origin,...jobs.flatMap(j=>[j.origin,j.destination])])];
  const matrix=await routeMatrix(locations,{});
  const plan=buildSingleContractPilot({contract:{vehicle:VEHICLE,capacity:CAPACITY,am:AM,pm:PM},availableJobs:jobs,travelMinutes:matrix.travelMinutes});
  return res.json({mode:"MACCLESFIELD_SINGLE_VEHICLE_PILOT",testDate:date,sourceFilename:imp.filename,contract:{name:"Macclesfield College 1",vehicle:VEHICLE,capacity:CAPACITY,am:AM,pm:PM},candidateCount:jobs.length,plan,routeMatrix:{calculatedEdges:matrix.calculatedEdges,edgeCount:matrix.edgeCount,unresolved:matrix.unresolved}});
 }catch(e){return res.status(400).json({error:e instanceof Error?e.message:"Macclesfield pilot failed"});}
}
