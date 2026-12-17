import {createClient} from "@supabase/supabase-js";
import {geocodeMany,routeEdges} from "./routes.js";
import {buildSingleContractPilot,type PilotDuty,type PilotContract} from "../src/lib/singleContractPilot.js";

type Point=[number,number];
type Stop={name?:string;address?:string;latitude?:number|null;longitude?:number|null;dwellMinutes?:number};
type Master=Record<string,any>;
const parseCsv=(text:string)=>{
 const rows:string[][]=[];let row:string[]=[],cell="",quoted=false;
 for(let i=0;i<text.length;i++){const ch=text[i];if(ch==='"'){if(quoted&&text[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(ch===","&&!quoted){row.push(cell);cell="";}else if((ch==="\n"||ch==="\r")&&!quoted){if(ch==="\r"&&text[i+1]==="\n")i++;row.push(cell);cell="";if(row.some(v=>v.trim()))rows.push(row);row=[];}else cell+=ch;}
 if(cell||row.length){row.push(cell);if(row.some(v=>v.trim()))rows.push(row);}
 const headers=(rows.shift()??[]).map(x=>x.trim().toLowerCase().replace(/[\s_-]+/g,""));
 return rows.map(vals=>Object.fromEntries(headers.map((h,i)=>[h,(vals[i]??"").trim()])));
};
const clock=(v:string)=>{const m=String(v??"").match(/(?:^|\s)(\d{1,2}):(\d{2})(?:$|\s)/);return m?String(Number(m[1])).padStart(2,"0")+":"+m[2]:null;};
const day=(v:string)=>{const m=String(v??"").match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);return m?m[1].padStart(2,"0")+"/"+m[2].padStart(2,"0")+"/"+m[3]:null;};
const reg=(v:string)=>String(v??"").toUpperCase().trim().replace(/[ ]+(TM|CH)$/,"").replace(/[^A-Z0-9]/g,"");
const excluded=(r:any)=>/cleaning|stewarts/i.test([r.pickuppoint,r.destination,r.clientreference1,r.clientreference2,r.company].filter(Boolean).join(" "));
const num=(v:any)=>{if(v==null||v==="")return null;const m=String(v).match(/\\d+/);return m?Number(m[0]):null;};
const validPoint=(lat:any,lon:any):lat is number=>Number.isFinite(Number(lat))&&Number.isFinite(Number(lon))&&Number(lat)>=-90&&Number(lat)<=90&&Number(lon)>=-180&&Number(lon)<=180;
const coordPair=(r:any,latKeys:string[],lonKeys:string[]):Point|null=>{
 const lat=latKeys.map(k=>r[k]).find(v=>v!==undefined&&v!==""),lon=lonKeys.map(k=>r[k]).find(v=>v!==undefined&&v!=="");
 return validPoint(lat,lon)?[Number(lon),Number(lat)]:null;
};
const stopLabel=(s:Stop)=>String(s.address||s.name||"").trim();
const pointKey=(p:Point)=>p.map(v=>v.toFixed(6)).join(",");
const edgeKey=(a:Point,b:Point)=>pointKey(a)+"|"+pointKey(b);
const weekday=(date:string)=>{const [d,m,y]=date.split("/").map(Number);return ["SUN","MON","TUE","WED","THU","FRI","SAT"][new Date(y,m-1,d).getDay()];};

function makeContract(row:Master){
 const vehicle=String(row.regular_vehicle||"").trim(),capacity=Number(row.vehicle_capacity)||0;
 if(!vehicle||!capacity)throw new Error(`${row.service_name}: regular vehicle and seating capacity are required.`);
 const am:Stop[]=Array.isArray(row.am_route)?row.am_route:[];
 const pm:Stop[]=Array.isArray(row.pm_route)?row.pm_route:[];
 if(am.length<2||pm.length<2)throw new Error(`${row.service_name}: complete AM and PM routes are required.`);
 const amEnd=clock(row.am_arrival_time),pmStart=clock(row.pm_departure_time),pmEnd=clock(row.pm_finish_time);
 if(!amEnd||!pmStart||!pmEnd||Number(amEnd.slice(0,2))*60+Number(amEnd.slice(3))>=Number(pmStart.slice(0,2))*60+Number(pmStart.slice(3)))throw new Error(`${row.service_name}: check AM arrival, PM departure and PM finish times.`);
 const amOrigin=stopLabel(am[0]),amDestination=stopLabel(am[am.length-1]);
 const pmOrigin=stopLabel(pm[0]),pmDestination=stopLabel(pm[pm.length-1]);
 if(!amOrigin||!amDestination||!pmOrigin||!pmDestination)throw new Error(`${row.service_name}: route start and finish locations are missing.`);
 return {
  config:{vehicle,capacity,am:{startTime:clock(row.am_departure_time)||"07:00",endTime:amEnd,origin:amOrigin,destination:amDestination},pm:{startTime:pmStart,endTime:pmEnd,origin:pmOrigin,destination:pmDestination}} as PilotContract,
  coordinatePoints:[...am,...pm].filter(s=>validPoint(s.latitude,s.longitude)).map(s=>[stopLabel(s),[Number(s.longitude),Number(s.latitude)] as Point] as const)
 };
}
export default async function handler(req:any,res:any){
 try{
  if(req.method!=="POST")return res.status(405).json({error:"POST required"});
  const {importId,testDate}=req.body??{};if(!importId)return res.status(400).json({error:"Upload the Daily Orders CSV first"});
  const url=process.env.SUPABASE_URL,pub=process.env.SUPABASE_PUBLISHABLE_KEY,internal=process.env.DUTY_CHECKER_DB_KEY;
  if(!url||!pub||!internal)return res.status(503).json({error:"Supabase is not configured"});
  const db=createClient(url,pub,{global:{headers:{"x-duty-checker-key":internal}}});
  const [{data:imp,error:impError},{data:masters,error:masterError}]=await Promise.all([
   db.from("duty_imports").select("filename,raw_text").eq("id",importId).single(),
   db.from("master_contracts").select("*").eq("active",true).eq("protected",true).in("service_code",["MACC-COL-1","MGS-ALT-JUN"])
  ]);
  if(impError)throw impError;if(masterError)throw masterError;
  if(!imp?.raw_text)throw new Error("The uploaded Daily Orders CSV is unavailable.");
  const rows=parseCsv(imp.raw_text),dates=[...new Set(rows.map(r=>day(r.startdatetime)).filter(Boolean))] as string[];
  const date=String(testDate||dates[0]||"");if(!date)throw new Error("No service date found in STARTDATETIME.");
  if(dates.length>1&&!testDate)throw new Error("This CSV contains multiple dates. Select one service date.");
  const dayKey=weekday(date);
  const masterRows=(masters??[]).filter((m:Master)=>(m.operating_days??[]).includes(dayKey));
  const byCode=new Map(masterRows.map((m:Master)=>[m.service_code,m]));
  const alt=byCode.get("MGS-ALT-JUN");
  if(!alt)throw new Error("Altrincham Juniors is not active, protected and scheduled to operate on this date in Master Contracts.");
  const altMade=makeContract(alt);
  // Preserve the proven Macclesfield pilot boundaries and route while adding the second vehicle.
  const maccRow=byCode.get("MACC-COL-1");
  if(!maccRow)throw new Error("Macclesfield College 1 is not active, protected and scheduled to operate on this date in Master Contracts.");
  const maccVehicle=String(maccRow.regular_vehicle||"YT20EPO").trim();
  const macc: PilotContract={vehicle:maccVehicle,capacity:Number(maccRow.vehicle_capacity)||57,am:{startTime:"07:00",endTime:"08:45",origin:"McDonalds Entrance to Stockport Rail Station",destination:"Macclesfield College"},pm:{startTime:"16:40",endTime:"17:45",origin:"Macclesfield College",destination:"McDonalds Entrance to Stockport Rail Station"}};
  const contracts=[
   {code:"MACC-COL-1",name:"Macclesfield College 1",config:macc,coordinatePoints:[] as Array<readonly [string,Point]>},
   {code:"MGS-ALT-JUN",name:String(alt.service_name),config:altMade.config,coordinatePoints:altMade.coordinatePoints}
  ];
  const source=rows.filter(r=>day(r.startdatetime)===date&&!excluded(r));
  const candidates:PilotDuty[]=[];const coordByLabel=new Map<string,Point>();
  const pickupLat=["pickuplatitude","originlatitude","pickuplat","originlat","startlatitude"];
  const pickupLon=["pickuplongitude","originlongitude","pickuplon","originlon","startlongitude"];
  const destLat=["destinationlatitude","dropofflatitude","droplatitude","destinationlat","dropofflat","destlat","droplat","endlatitude"];
  const destLon=["destinationlongitude","dropofflongitude","droplongitude","destinationlon","dropofflon","destlon","droplon","endlongitude"];
  for(let i=0;i<source.length;i++){
   const r=source[i],start=clock(r.pickupdatetime)||clock(r.startdatetime),end=clock(r.finishdatetime)||clock(r.backdatetime)||clock(r.leavedatetime)||clock(r.arrivaldatetime);
   if(!start||!end)continue;
   const origin=String(r.pickuppoint||"").trim(),destination=String(r.destination||"").trim();if(!origin||!destination)continue;
   const p1=coordPair(r,pickupLat,pickupLon),p2=coordPair(r,destLat,destLon);
   if(p1)coordByLabel.set(origin,p1);if(p2)coordByLabel.set(destination,p2);
   candidates.push({id:String(r.bookingid||"ROW-"+(i+1))+"-"+(i+1),startTime:start,endTime:end,origin,destination,passengers:num(r.seats),currentVehicle:r.vehicleid||null});
  }
  for(const c of contracts)for(const [label,point] of c.coordinatePoints)coordByLabel.set(label,point);
  const locations=[...new Set(contracts.flatMap(c=>[c.config.am.destination,c.config.pm.origin]).concat(candidates.flatMap(j=>[j.origin,j.destination])))];
  const unresolved=locations.filter(x=>!coordByLabel.has(x));
  const geocoded=await geocodeMany(unresolved);
  const points=new Map<string,Point>();
  for(const label of locations){const p=coordByLabel.get(label)||geocoded.get(label);if(p)points.set(label,p);}
  const origins=[...new Set(contracts.flatMap(c=>[c.config.am.destination]).concat(candidates.map(j=>j.destination)))];
  const destinations=[...new Set(contracts.flatMap(c=>[c.config.pm.origin]).concat(candidates.map(j=>j.origin)))];
  const edges=new Map<string,{key:string;from:Point;to:Point}>();
  for(const from of origins)for(const to of destinations){const a=points.get(from),b=points.get(to);if(a&&b){const key=edgeKey(a,b);edges.set(key,{key,from:a,to:b});}}
  const routed=await routeEdges([...edges.values()]);
  const travelMinutes:Record<string,number>={};
  for(const from of locations)for(const to of locations){const a=points.get(from),b=points.get(to);if(!a||!b)continue;const v=routed.get(edgeKey(a,b));if(v!==undefined)travelMinutes[from.toLocaleLowerCase("en-GB")+"|"+to.toLocaleLowerCase("en-GB")]=v;}
  const plans:any[]=[];const claimedUnallocated=new Set<string>();
  for(const c of contracts){
   const ownReg=reg(c.config.vehicle);
   const available=candidates.filter(j=>{
    const assigned=reg(String(j.currentVehicle||""));
    if(assigned&&assigned!==ownReg)return false;
    if(!assigned&&claimedUnallocated.has(j.id))return false;
    return true;
   });
   const plan=buildSingleContractPilot({contract:c.config,availableJobs:available,travelMinutes});
   for(const j of plan.selected){const original=available.find(x=>x.id===j.id);if(original&&!reg(String(original.currentVehicle||"")))claimedUnallocated.add(j.id);}
   plans.push({serviceCode:c.code,name:c.name,vehicle:c.config.vehicle,capacity:c.config.capacity,contract:c.config,candidateCount:available.length,plan});
  }
  return res.json({mode:"TWO_CONTRACT_TWO_VEHICLE_PILOT",testDate:date,sourceFilename:imp.filename,proposalOnly:true,plans,routeMatrix:{calculatedEdges:routed.size,edgeCount:edges.size,unresolved:locations.filter(x=>!points.has(x)),coordinateLocations:coordByLabel.size}});
 }catch(e){return res.status(400).json({error:e instanceof Error?e.message:"Two-contract pilot failed"});}
}
