import {createClient} from "@supabase/supabase-js";
import {groupDuties} from "../src/lib/dutySequence.js";
import {sumCompleteRouteChain,calculateTimedStopArrival,isNonJourneyPlaceholderRow,restoreEstimatedSourceTimes} from "../src/lib/routeChain.js";
const depot="Swans Travel, Broadgate, Chadderton, OL9 9XA";
const depotPostcode="OL9 9XA";
type Point=[number,number];
async function fetchTimeout(input:RequestInfo|URL,init:RequestInit={},timeoutMs=12000){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{return await fetch(input,{...init,signal:controller.signal});}
  finally{clearTimeout(timer);}
}
type Edge={key:string,from:Point,to:Point};
const mins=(v:string|null)=>{const m=v?.match(/^(\d{2}):(\d{2})$/);return m?Number(m[1])*60+Number(m[2]):null};
const span=(a:number,b:number)=>b>=a?b-a:b+1440-a;
const add=(v:string,n:number)=>{const base=mins(v);if(base===null)throw Error("Cannot calculate from missing time");const x=((base+n)%1440+1440)%1440;return String(Math.floor(x/60)).padStart(2,"0")+":"+String(x%60).padStart(2,"0")};
const pointKey=(p:Point)=>p.map(v=>v.toFixed(6)).join(",");
const edgeKey=(a:Point,b:Point)=>pointKey(a)+"|"+pointKey(b);
const postcodeOf=(q:string)=>q.match(/\b([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b/i)?.[1]?.replace(/\s+/g," ").toUpperCase()??null;
const isOperationalLabel=(q:string)=>/^(WORSLEY ROUTE(?: - MGS)?|ALTRINCHAM SHUTTLE BUS|ROUTE [12] - |ST BEDES (?:AM|PM)|OHGS - |COACH \d|4 X PICK UPS|CLEANING(?: AT SWANS)?|STANDBY\b|WORK DAY|HOLIDAY|SICK|REST DAY)/i.test(String(q).trim());
const isDepotOperationalLabel=(q:string)=>/^(CLEANING(?: AT SWANS)?|MOT VEHICLE CLEAN|LOLA LIFT TEST AT SWANS TRAVEL)$/i.test(String(q).trim());
const knownLocationPostcodes:Record<string,string>={
  "Manchester Grammar School":"M13 0XT",
  "The Manchester Grammar School":"M13 0XT",
  "Route 2 - The Manchester Grammar School":"M13 0XT",
  "Hulme Grammar School":"OL8 4BX",
  "Oldham Hulme Grammar School":"OL8 4BX",
  "OHLDAM / HULME GRAMMAR":"OL8 4BX",
  "Radbroke Hall WA16 9EU":"WA16 9EU",
  "Radbroke Hall":"WA16 9EU",
  "Barclays Radbroke":"WA16 9EU",
  "Barclays Technology Centre Radbroke":"WA16 9EU",
  "Macclesfield College":"SK11 8LF",
  "Rochdale AFC":"OL11 5DR",
  "Huddersfield Town AFC":"HD1 6PX",
  "Savio House, Ingersley Road, Bollington,":"SK10 5RW",
  "ST BEDES AM HALE":"M16 8HX",
  "ST BEDES AM 1":"M16 8HX",
  "ST BEDES AM 2":"M16 8HX",
  "ST BEDES AM 3":"M16 8HX",
  "ST BEDES AM 4":"M16 8HX",
  "ST BEDES AM 5":"M16 8HX",
  "ST BEDES AM 6":"M16 8HX",
  "ST BEDES AM 7":"M16 8HX",
  "ST BEDES PM 1":"M16 8HX",
  "ST BEDES PM 2":"M16 8HX",
  "ST BEDES PM 3":"M16 8HX",
  "ST BEDES PM 4":"M16 8HX",
  "ST BEDES PM 5":"M16 8HX",
  "ST BEDES PM 6":"M16 8HX",
  "ST BEDES PM 7":"M16 8HX",
  "ST BEDES AM":"M16 8HX",
  "ST BEDES PM":"M16 8HX",
  "Altrincham School Bus.":"WA14 1EN",
  "Altrincham School Bus":"WA14 1EN",
  "Altrincham PM":"WA14 1EN",
  "Macclesfield Train Station":"SK11 6JP",
  "Liverpool Lime Street station":"L1 1JD",
  "Travel Master":"M31 4RA",
  "Travelmaster":"M31 4RA",
  "Manchester Airport":"M90 1QX",
  "UNDER 19's Carrington Training Complex":"M31 4BH",
  "Macclesfield College MON-WED PM":"SK11 8LF",
  "Delta Hotels by Marriott Liverpool City":"L1 1RH",
  "Bradley Green Community Primary School":"SK14 4NA",
  "Deva Roman Centre, Chester":"CH1 1NL",
  "Altrincham Interchange Bus Stop":"WA14 1EN",
  "Altrincham Inter via Knutsford Bus St":"WA14 1EN",
  "DRIVER** Arcadia Library/Leisure,M19 3PH":"M19 3PH",
  "DRIVER** Arcadia Librar/Leisure,M19 3PH":"M19 3PH",
  "The Municipal Hotel, Dale Street, L2 2DH":"L2 2DH",
  "Altrincham Interchange Bus Stop -70 SEAT":"WA14 1EN",
  "Vehicle to Travel Master":"M31 4RA",
  "Vehicle to Travel Master for inspection":"M31 4RA",
  "COACH 1 Wilmslow Train Station":"SK9 1BU",
  "COACH 2 Wilmslow Train Station":"SK9 1BU",
  "Wilmslow Train Station -As per timetable":"SK9 1BU",
  "Wilmslow Train Station - As per timetable":"SK9 1BU",
  "Wilmslow Train Station-As per timetable":"SK9 1BU",
  "COACH 1 Alderley Park":"SK10 4TG",
  "COACH 2 Alderley Park":"SK10 4TG",
  "Alderley Park - As per timetable":"SK10 4TG",
  "Altrincham Shuttle Bus":"WA14 1EN",
  "McDonalds Entrance to Stockport Rail Station":"SK3 9HZ",
  "TGI Fridays Prestwich J17 - M60 4TH":"M25 3BD",

};
const knownLocationPoints:Record<string,Point>={
  "McDonalds Entrance to Stockport Rail Station":[-2.163013,53.405538],
  "M62 - Junction 24 Ainley Top":[-1.82789413,53.67126725],
  "Altrincham Shuttle Bus":[-2.347158,53.387668],
  "Altrincham Interchange Bus Stop -70 SEAT":[-2.347158,53.387668],
  "Altrincham Inter via Knutsford Bus St":[-2.347158,53.387668],
};
for(let i=1;i<=7;i++)knownLocationPostcodes[`St Bedes College ${i}`]="M16 8HX";
function inferServiceKey(d:any,masterServices:Record<string,string>){const u=(String(d.origin??"")+" | "+String(d.destination??"")).toUpperCase();if(u.includes("ROUTE 2 - CHEADLE/BRAMHALL")||u.includes("ROUTE 2 - THE MANCHESTER GRAMMAR"))return "MGS_CHEADLE_BRAMHALL";if(u.includes("CITY CENTRE SHUTTLE"))return "MGS_CITY_CENTRE";if(u.includes("WORSLEY ROUTE"))return "MGS_WORSLEY";if(u.includes("ALTRINCHAM SCHOOL BUS"))return "MGS_ALTRINCHAM_JUNIORS";if(u.includes("ALTRINCHAM DOUBLE PM"))return "MGS_ALTRINCHAM_SENIORS";if(u.includes("OHGS - R1&2 ROCHDALE"))return "OHGS_R1_R2_ROCHDALE";if(u.includes("OHGS - R3 - DUKINFIELD"))return "OHGS_R3_DUKINFIELD";if(u.includes("OHGS - R4 - SADDLEWORTH"))return "OHGS_R4_SADDLEWORTH";if(u.includes("ST BEDES")){if(u.includes("WORSLEY")||/ST BEDES (?:AM|PM) 1\b/.test(u))return "ST_BEDES_SB1_WORSLEY";if(u.includes("MIDDLETON")||/ST BEDES (?:AM|PM) 2\b/.test(u))return "ST_BEDES_SB2_MIDDLETON";if(u.includes("MOTTRAM/HYDE")||/ST BEDES (?:AM|PM) 3\b/.test(u))return "ST_BEDES_SB3_MOTTRAM_HYDE";if(u.includes("STOCKPORT")||/ST BEDES (?:AM|PM) 4\b/.test(u))return "ST_BEDES_SB4_STOCKPORT";if(u.includes("ALDERLEY EDGE")||/ST BEDES (?:AM|PM) 5\b/.test(u))return "ST_BEDES_SB5_ALDERLEY_EDGE";if(u.includes("HALE")||/ST BEDES (?:AM|PM) 6\b/.test(u))return "ST_BEDES_SB6_HALE";if(u.includes("TIMPERLEY")||/ST BEDES (?:AM|PM) 7\b/.test(u))return "ST_BEDES_SB7_TIMPERLEY";}return masterServices[d.origin]??masterServices[d.destination]??null;}
async function geocodePostcodes(postcodes:string[]){
  const out=new Map<string,Point>();
  const requestBatch=async(batch:string[])=>{
    try{
      const r=await fetchTimeout("https://api.postcodes.io/postcodes",{method:"POST",headers:{"Content-Type":"application/json","User-Agent":"Swans-Duty-Checker/1.0"},body:JSON.stringify({postcodes:batch})},10000);
      if(!r.ok)return false;
      const j:any=await r.json();
      for(const item of j.result??[]){
        const p=item.result;
        if(p?.longitude!=null&&p?.latitude!=null)out.set(item.query.replace(/\s+/g," ").toUpperCase(),[Number(p.longitude),Number(p.latitude)]);
      }
      return true;
    }catch{return false;}
  };
  for(let i=0;i<postcodes.length;i+=100){
    const batch=postcodes.slice(i,i+100);
    const ok=await requestBatch(batch);
    const missing=batch.filter(pc=>!out.has(pc.replace(/\s+/g," ").toUpperCase()));
    // A transient bulk lookup failure must not turn a whole group of valid postcodes into false route warnings.
    if(!ok||missing.length){
      for(let j=0;j<missing.length;j+=10)await requestBatch(missing.slice(j,j+10));
    }
  }
  return out;
}
export async function geocodeMany(locations:string[],key?:string,master:Record<string,string>={}){
  const result=new Map<string,Point>();
  const locationMaster={...knownLocationPostcodes,...master};
  const normaliseLocation=(q:string)=>q.trim().toLocaleLowerCase().replace(/[.,]/g,"").replace(/\s+/g," ");
  const normalisedMaster=new Map(Object.entries(locationMaster).map(([k,v])=>[normaliseLocation(k),v]));
  const normalisedPointMaster=new Map(Object.entries(knownLocationPoints).map(([k,v])=>[normaliseLocation(k),v]));
  const postcodeMap=await geocodePostcodes([...new Set([...locations.map(postcodeOf).filter(Boolean) as string[],...Object.values(locationMaster)])]);
  for(const q of locations){
    const knownPoint=knownLocationPoints[q]??normalisedPointMaster.get(normaliseLocation(q));
    if(knownPoint){result.set(q,knownPoint);continue;}
    if(isDepotOperationalLabel(q)){const p=postcodeMap.get(depotPostcode);if(p)result.set(q,p);continue;}
    // A Coach Manager service label can still contain a genuine postcode. Use that postcode first.
    // Otherwise operational labels remain intentionally unresolved.
    const normalised=q.trim().replace(/\s+/g," ").replace(/[.,]+$/,"");
    const pc=locationMaster[q]??locationMaster[normalised]??normalisedMaster.get(normaliseLocation(q))??postcodeOf(q)??null;
    if(pc){const key=String(pc).replace(/\s+/g," ").trim().toUpperCase();const p=postcodeMap.get(key)??postcodeMap.get(String(pc));if(p)result.set(q,p);}
  }
  if(!result.has(depot)){
    const p=postcodeMap.get(depotPostcode);if(p)result.set(depot,p);
  }
  // For genuine physical locations without a postcode, use one bounded Photon lookup.
  // Do not fall through to multiple external geocoders: an unresolved point must be
  // surfaced as a route warning rather than holding the entire duty batch open.
  const remaining=locations.filter(q=>!result.has(q)&&!isOperationalLabel(q));
  for(let i=0;i<remaining.length;i+=6){
    const batch=remaining.slice(i,i+6);
    const vals=await Promise.all(batch.map(async q=>{
      try{
        const clean=postcodeOf(q)??q.replace(/\b(AM|PM|RUN\d+)\b/gi,"").replace(/[*]/g,"").trim();
        const photon=new URL("https://photon.komoot.io/api/");
        photon.searchParams.set("q",clean);photon.searchParams.set("limit","1");photon.searchParams.set("countrycode","GB");
        const pr=await fetchTimeout(photon,{headers:{"User-Agent":"Swans-Duty-Checker/1.0"}},4000);
        if(pr.ok){const pj:any=await pr.json();const pc=pj.features?.[0]?.geometry?.coordinates;if(pc)return [q,[Number(pc[0]),Number(pc[1])] as Point] as const;}
      }catch{}
      return null;
    }));
    for(const v of vals)if(v)result.set(v[0],v[1]);
  }
  return result;
}
async function matrixBatch(edges:Edge[]){
  const points:Point[]=[];const index=new Map<string,number>();
  const idx=(p:Point)=>{const k=pointKey(p);const old=index.get(k);if(old!==undefined)return old;const i=points.length;points.push(p);index.set(k,i);return i};
  const pairs=edges.map(e=>({from:idx(e.from),to:idx(e.to),key:e.key}));
  const sources=[...new Set(pairs.map(p=>p.from))],destinations=[...new Set(pairs.map(p=>p.to))];
  const orsKey=process.env.OPENROUTESERVICE_API_KEY;
  if(orsKey){
    const r=await fetchTimeout("https://api.openrouteservice.org/v2/matrix/driving-car",{method:"POST",headers:{"Content-Type":"application/json","Authorization":orsKey,"User-Agent":"Swans-Duty-Checker/1.0"},body:JSON.stringify({locations:points,sources,destinations,metrics:["duration"],units:"m"})},12000);
    if(r.ok){const j:any=await r.json();const out=new Map<string,number>();for(const p of pairs){const seconds=j.durations?.[p.from]?.[destinations.indexOf(p.to)];if(seconds!=null)out.set(p.key,Math.ceil(Number(seconds)/60));}if(out.size===pairs.length)return out;}
  }
  const u=new URL("https://router.project-osrm.org/table/v1/driving/"+points.map(p=>p.join(",")).join(";"));
  u.searchParams.set("sources",sources.join(";"));u.searchParams.set("destinations",destinations.join(";"));u.searchParams.set("annotations","duration");
  const r=await fetchTimeout(u,{headers:{"User-Agent":"Swans-Duty-Checker/1.0"}},12000);
  if(!r.ok)throw Error("Routing matrix failed "+r.status);
  const j:any=await r.json();if(j.code!=="Ok")throw Error("Routing matrix returned "+(j.code??"unknown error"));const destIndex=new Map(destinations.map((v,i)=>[v,i]));const out=new Map<string,number>();
  for(const p of pairs){const seconds=j.durations?.[sources.indexOf(p.from)]?.[destIndex.get(p.to)!];if(seconds!=null)out.set(p.key,Math.ceil(Number(seconds)/60));}
  return out;
}
/** Build a complete travel-time matrix for a bounded set of known physical locations.
 * Uses one matrix request first; the existing batched/retry route path is the fallback.
 */
async function matrixDistanceBatch(edges:Edge[]){
  const points:Point[]=[];const index=new Map<string,number>();
  const idx=(p:Point)=>{const k=pointKey(p),old=index.get(k);if(old!==undefined)return old;const i=points.length;points.push(p);index.set(k,i);return i};
  const pairs=edges.map(e=>({from:idx(e.from),to:idx(e.to),key:e.key}));
  const sources=[...new Set(pairs.map(p=>p.from))],destinations=[...new Set(pairs.map(p=>p.to))];
  const orsKey=process.env.OPENROUTESERVICE_API_KEY;
  if(orsKey){
    try{
      const r=await fetchTimeout("https://api.openrouteservice.org/v2/matrix/driving-car",{method:"POST",headers:{"Content-Type":"application/json","Authorization":orsKey,"User-Agent":"Swans-Duty-Checker/1.0"},body:JSON.stringify({locations:points,sources,destinations,metrics:["distance"],units:"km"})},12000);
      if(r.ok){const j:any=await r.json(),out=new Map<string,number>();for(const p of pairs){const d=j.distances?.[p.from]?.[destinations.indexOf(p.to)];if(d!=null)out.set(p.key,Number(d));}if(out.size===pairs.length)return out;}
    }catch{}
  }
  const out=new Map<string,number>();
  const batches:Edge[][]=[];for(let i=0;i<edges.length;i+=20)batches.push(edges.slice(i,i+20));
  for(let i=0;i<batches.length;i+=2){
    const results=await Promise.all(batches.slice(i,i+2).map(async batch=>{
      try{
        const ps:Point[]=[];const ix=new Map<string,number>();const get=(p:Point)=>{const k=pointKey(p),v=ix.get(k);if(v!==undefined)return v;const n=ps.length;ps.push(p);ix.set(k,n);return n};
        const pairs=batch.map(e=>({from:get(e.from),to:get(e.to),key:e.key}));
        const sources=[...new Set(pairs.map(p=>p.from))],destinations=[...new Set(pairs.map(p=>p.to))];
        const u=new URL("https://router.project-osrm.org/table/v1/driving/"+ps.map(p=>p.join(",")).join(";"));
        u.searchParams.set("sources",sources.join(";"));u.searchParams.set("destinations",destinations.join(";"));u.searchParams.set("annotations","distance");
        const response=await fetchTimeout(u,{headers:{"User-Agent":"Swans-Duty-Checker/1.0"}},12000);if(!response.ok)return [];
        const j:any=await response.json();if(j.code!=="Ok")return [];
        const destIndex=new Map(destinations.map((v,i)=>[v,i]));
        return pairs.flatMap(p=>{const d=j.distances?.[sources.indexOf(p.from)]?.[destIndex.get(p.to)!];return d==null?[]:[[p.key,Number(d)/1000] as const]});
      }catch{return []}
    }));
    for(const batchResult of results)for(const [k,v] of batchResult)out.set(k,v);
  }
  return out;
}
export async function routeMatrix(locations:string[], master:Record<string,string>={}, pointOverrides:Record<string,Point>={}){
  const unique=[...new Set(locations.map(x=>String(x??"").trim()).filter(Boolean))];
  const points=await geocodeMany(unique.filter(x=>!pointOverrides[x]),process.env.OPENROUTESERVICE_API_KEY,master);
  for(const [label,point] of Object.entries(pointOverrides))if(unique.includes(label))points.set(label,point);
  const edges:Edge[]=[];
  for(const from of unique){
    const a=points.get(from);if(!a)continue;
    for(const to of unique){
      const b=points.get(to);if(!b)continue;
      edges.push({key:edgeKey(a,b),from:a,to:b});
    }
  }
  let matrix=new Map<string,number>(),distanceMatrix=new Map<string,number>();
  if(edges.length){
    try{matrix=await matrixBatch(edges)}catch{matrix=new Map<string,number>()}
    if(matrix.size<edges.length){
      const missing=edges.filter(e=>!matrix.has(e.key));
      if(missing.length){
        const retry=await routeEdges(missing);
        for(const [key,value] of retry)matrix.set(key,value);
      }
    }
    distanceMatrix=await matrixDistanceBatch(edges);
  }
  const result:Record<string,number>={},distanceResult:Record<string,number>={};
  for(const from of unique)for(const to of unique){
    const a=points.get(from),b=points.get(to);if(!a||!b)continue;
    const value=matrix.get(edgeKey(a,b));
    const k=from.trim().toLocaleLowerCase("en-GB")+"|"+to.trim().toLocaleLowerCase("en-GB");
    if(value!==undefined)result[k]=value;
    const distance=distanceMatrix.get(edgeKey(a,b));if(distance!==undefined)distanceResult[k]=distance;
  }
  return {travelMinutes:result,travelDistanceKm:distanceResult,unresolved:unique.filter(x=>!points.has(x)),locationCount:unique.length,edgeCount:edges.length,calculatedEdges:Object.keys(result).length};
}

export async function routeEdges(edges:Edge[]){
  const out=new Map<string,number>(),batches:Edge[][]=[];
  for(let i=0;i<edges.length;i+=20)batches.push(edges.slice(i,i+20));
  for(let i=0;i<batches.length;i+=2){
    const results=await Promise.all(batches.slice(i,i+2).map(async batch=>{
      try{return await matrixBatch(batch)}catch{return new Map<string,number>()}
    }));
    for(const m of results)for(const [k,v] of m)out.set(k,v);
    // Matrix services can return a successful response with missing/unroutable
    // cells. Retry every missing edge individually so one bad matrix cell does
    // not turn an otherwise routable duty into a false route warning.
    const missing=batches.slice(i,i+2).flat().filter(e=>!out.has(e.key));
    if(missing.length){
      const vals=await Promise.all(missing.map(async e=>{
        try{
          const u="https://router.project-osrm.org/route/v1/driving/"+e.from.join(",")+";"+e.to.join(",")+"?overview=false&steps=false";
          const r=await fetchTimeout(u,{headers:{"User-Agent":"Swans-Duty-Checker/1.0"}},12000);
          if(!r.ok)return null;
          const j:any=await r.json();
          const d=j.routes?.[0]?.duration;
          if(d==null)return null;
          return [e.key,Math.ceil(Number(d)/60)] as const;
        }catch{return null;}
      }));
      for(const v of vals)if(v)out.set(v[0],v[1]);
    }
  }
  return out;
}
export default async function handler(req:any,res:any){
  try{
    if(req.method!=="POST")return res.status(405).json({error:"POST required"});
    const url=process.env.SUPABASE_URL,pub=process.env.SUPABASE_PUBLISHABLE_KEY,internal=process.env.DUTY_CHECKER_DB_KEY;
    if(!url||!pub||!internal)return res.status(503).json({error:"Supabase is not configured"});
    const {importId}=req.body??{};if(!importId)return res.status(400).json({error:"importId required"});
    const db=createClient(url,pub,{global:{headers:{"x-duty-checker-key":internal}}});
    const {data:routeMaster,error:routeMasterError}=await db.from("contract_route_master").select("alias,postcode,service_key").eq("active",true);
    if(routeMasterError)throw routeMasterError;
    const masterPostcodes:Record<string,string>={};
    const masterServices:Record<string,string>={};
    for(const row of routeMaster??[]){
      if(row.alias&&row.postcode)masterPostcodes[row.alias]=row.postcode;
      if(row.alias&&row.service_key)masterServices[row.alias]=row.service_key;
    }
    // Master Contracts is the authoritative service-key register. The legacy
    // route table continues to supply aliases and postcodes where configured.
    const {data:contractMaster,error:contractMasterError}=await db.from("master_contracts").select("service_code,service_name,service_key,active").eq("active",true);
    if(contractMasterError)throw contractMasterError;
    for(const contract of contractMaster??[]){
      if(contract.service_code&&contract.service_key)masterServices[contract.service_code]=contract.service_key;
      if(contract.service_name&&contract.service_key)masterServices[contract.service_name]=contract.service_key;
    }
    const {data,error}=await db.from("duties").select("*").eq("import_id",importId).order("sort_order");if(error)throw error;
    const allRows=data??[],offset=Math.max(0,Number(req.body?.offset??0)),limit=Math.min(40,Math.max(1,Number(req.body?.limit??40)));
    const selectedRows=allRows.slice(offset,offset+limit);
    if(!selectedRows.length)return res.json({importId,processed:0,nextOffset:null,reconstructed:0,warnings:0,connectionsChecked:0,connectionFailures:0,routingProvider:"Postcodes.io + Photon/Nominatim + OSRM matrix"});
    const workRows=allRows.slice(Math.max(0,offset-1),Math.min(allRows.length,offset+limit+1));
    const locations=[...new Set(workRows.flatMap(d=>[d.origin,d.destination,...(Array.isArray(d.route_stops)?d.route_stops.map((s:any)=>s.location):[])].filter(Boolean)).concat([depot]))] as string[];
    const points=await geocodeMany(locations,process.env.OPENROUTESERVICE_API_KEY,masterPostcodes);
    const groups=groupDuties(allRows,true);
    const firstDutyIds=new Set<string>();
    for(const rows of groups.values())if(rows[0]?.id)firstDutyIds.add(rows[0].id);
    const edgeMap=new Map<string,Edge>(),dutyEdges=new Map<string,{first?:string,outbound:string,ret:string,backReturn?:string,backFinish?:string,chain?:string[]}>(),sourceTimingErrors=new Map<string,string|null>();
    for(const d of selectedRows){
      // Clear derived connection results before every route run so changed contract mappings cannot leave stale PASS/FAIL data behind.
      const restoredSourceTimes=restoreEstimatedSourceTimes(d);
      await db.from("duties").update({
        ...restoredSourceTimes,
        route_status:"NOT_CHECKED",route_error:null,
        outbound_route_minutes:null,return_route_minutes:null,depot_return_route_minutes:null,
        first_position_route_minutes:null,first_position_available_minutes:null,first_position_status:null,first_position_error:null,
        calculated_return_position_time:null,calculated_next_arrival_time:null,calculated_position_travel_minutes:null,calculated_position_available_minutes:null,
        connection_status:"NOT_CHECKED",connection_error:null,connection_minutes:null,connection_available_minutes:null
      }).eq("id",d.id);
      if(isNonJourneyPlaceholderRow(d.origin,d.destination)){
        sourceTimingErrors.set(d.id,null);
        await db.from("duties").update({route_status:"WARN",route_error:"Non-journey placeholder row; no physical route is specified. Routing is skipped and the row remains visible for review."}).eq("id",d.id);
        continue;
      }
      // Coach Manager arrival/ETA fields are deliberately ignored; calculate arrival from departure + road routing.
      const sourceTimingError=null;
      sourceTimingErrors.set(d.id,sourceTimingError);
      const a=d.origin?points.get(d.origin):null,b=d.destination?points.get(d.destination):null;if(!a||!b){const missing=[!a?(d.origin||"pickup/origin not supplied"):null,!b?(d.destination||"destination not supplied"):null].filter(Boolean).join(" / ");const serviceLabel=[d.origin,d.destination].some((v:string|null)=>Boolean(v&&isOperationalLabel(v)));await db.from("duties").update({route_status:"WARN",route_error:`Physical route point unresolved: ${missing}. ${serviceLabel?"A service label cannot be used as a physical address.":"Supply a physical address or valid postcode for each missing point."}`}).eq("id",d.id);continue;}
      const first=edgeKey(points.get(depot)!,a),ret=edgeKey(b,points.get(depot)!);edgeMap.set(first,{key:first,from:points.get(depot)!,to:a});edgeMap.set(ret,{key:ret,from:b,to:points.get(depot)!});
      const stops=Array.isArray(d.route_stops)&&d.route_stops.length>=2?d.route_stops.map((s:any)=>String(s.location||"")).filter(Boolean):[String(d.origin),String(d.destination)];
      const missingStop=stops.find((stop:string)=>!points.has(stop));
      if(missingStop){await db.from("duties").update({route_status:"WARN",route_error:`Physical route stop unresolved: ${missingStop}. Add a valid postcode or specific physical address; the route will not be calculated using only part of the itinerary.`}).eq("id",d.id);continue;}
      const chain:string[]=[];for(let s=0;s<stops.length-1;s++){const from=points.get(stops[s]),to=points.get(stops[s+1]);if(!from||!to)continue;const k=edgeKey(from,to);chain.push(k);edgeMap.set(k,{key:k,from,to});}
      if(stops.length>=2&&chain.length!==stops.length-1){await db.from("duties").update({route_status:"WARN",route_error:"The full route itinerary could not be built; one or more route legs are missing. No partial route time has been accepted."}).eq("id",d.id);continue;}
      const outbound=chain[0]??edgeKey(a,b);if(!edgeMap.has(outbound))edgeMap.set(outbound,{key:outbound,from:a,to:b});
      let backReturn:string|undefined,backFinish:string|undefined;if(d.back){backReturn=edgeKey(b,a);backFinish=edgeKey(a,points.get(depot)!);edgeMap.set(backReturn,{key:backReturn,from:b,to:a});edgeMap.set(backFinish,{key:backFinish,from:a,to:points.get(depot)!});}dutyEdges.set(d.id,{first,outbound,ret,backReturn,backFinish,chain});
    }
    let routeTimes=await routeEdges([...edgeMap.values()]);
    let reconstructed=0,warnings=0,connectionsChecked=0,connectionFailures=0;
    const updates:any[]=[];
    for(const d of selectedRows){
      const e=dutyEdges.get(d.id);if(!e)continue;
      try{
        const first=routeTimes.get(e.first!),chain=e.chain??[],chainMinutes=chain.length?sumCompleteRouteChain(chain,routeTimes):null,outbound=chainMinutes??routeTimes.get(e.outbound),ret=routeTimes.get(e.ret),backFinish=e.backFinish?routeTimes.get(e.backFinish):null;
        const arrivalWasMissing=true,finishWasMissing=!d.finish_time,startWasMissing=!d.start_time;
        let arrival:string|null=null,returnArrival:string|null=null,calculatedReturnPosition=d.calculated_return_position_time,finish=d.finish_time,start=d.start_time;
        // Always derive passenger arrival from pickup/departure and the calculated route; never trust the report ETA.
        if(outbound==null)throw Error("No outbound route could be calculated");const stops=Array.isArray(d.route_stops)?d.route_stops:[];if(stops.length>=2){const timedStops=stops.slice(0,-1);if(timedStops.some((stop:any)=>mins(stop.time)===null))throw Error("Cannot reconstruct arrival safely: one or more intermediate pickup times are missing. Supply the timetable times rather than assuming there is no waiting.");arrival=calculateTimedStopArrival(stops.map((stop:any)=>({location:String(stop.location||""),time:stop.time?String(stop.time):null})),String(d.destination),(from:string,to:string)=>{const fp=points.get(from),tp=points.get(to);return fp&&tp?routeTimes.get(edgeKey(fp,tp))??null:null;});reconstructed++;}else if(d.pickup_time){arrival=add(d.pickup_time,outbound);reconstructed++;}else throw Error("Missing time to reconstruct passenger arrival");
        if(d.back){const returnLeave=d.leave_time;const backRoute=e.backReturn?routeTimes.get(e.backReturn):null;if(!returnLeave)throw Error("Return journey is indicated but LEAVEDATETIME has no usable departure time; return position cannot be calculated.");if(backRoute==null)throw Error("No return passenger route could be calculated");calculatedReturnPosition=add(returnLeave,backRoute);returnArrival=calculatedReturnPosition;reconstructed++;}
        if(!finish){if(d.return_to_depot===false){finish=d.leave_time??arrival;reconstructed++;}else if(d.back){if(!calculatedReturnPosition)throw Error("Missing calculated return position time");if(backFinish==null)throw Error("No depot return route could be calculated after the return passenger journey");finish=add(calculatedReturnPosition,backFinish);reconstructed++;}else if(d.single_journey===true){if(ret==null)throw Error("No depot return route could be calculated after the single passenger journey");if(!arrival)throw Error("Missing passenger arrival time for single-journey depot return");finish=add(arrival,ret);reconstructed++;}else{if(ret==null)throw Error("No return route could be calculated");if(!d.leave_time)throw Error("Missing Leave time for depot return");finish=add(d.leave_time,ret);reconstructed++;}}
        if(!start&&first!=null&&d.pickup_time&&firstDutyIds.has(d.id)){start=add(d.pickup_time,-(first+30));reconstructed++;}
        d.arrival_time=arrival;d.return_arrival_time=returnArrival;d.finish_time=finish;d.start_time=start;
        const isFirstDuty=firstDutyIds.has(d.id); const pickupForFirst=mins(d.pickup_time); const firstStart=mins(d.start_time); const firstAvailable=isFirstDuty&&firstStart!==null&&pickupForFirst!==null&&first!=null&&pickupForFirst>=firstStart+30?pickupForFirst-(firstStart+30):null; const firstFeasible=!isFirstDuty||(first!=null&&firstAvailable!=null&&first<=firstAvailable); updates.push({id:d.id,arrival_time:arrival,return_leave_time:d.back?(d.leave_time??null):null,return_arrival_time:returnArrival,calculated_return_position_time:calculatedReturnPosition,finish_time:finish,start_time:start,start_estimated:Boolean(startWasMissing&&start),arrival_estimated:arrivalWasMissing,finish_estimated:finishWasMissing,return_arrival_estimated:Boolean(d.back&&returnArrival),route_status:firstFeasible?"CALCULATED":"WARN",route_error:!firstFeasible?`First position impossible: depot → ${d.origin} needs about ${first??0} min but only ${firstAvailable??0} min is available after the 30-minute vehicle check period.`:(sourceTimingErrors.get(d.id)??null),first_position_route_minutes:isFirstDuty?(first??null):null,first_position_available_minutes:isFirstDuty?firstAvailable:null,first_position_status:isFirstDuty?(firstFeasible?"PASS":"FAIL"):null,first_position_error:isFirstDuty?(firstFeasible?null:`Depot → ${d.origin} requires about ${first??0} min; available from ${add(d.start_time!,30)} to ${d.pickup_time} is ${firstAvailable??0} min.`):null,outbound_route_minutes:outbound??null,return_route_minutes:(d.back?(e.backReturn?routeTimes.get(e.backReturn):null):ret)??null,depot_return_route_minutes:backFinish??null,contract_service_key:inferServiceKey(d,masterServices)});
      }catch(err){warnings++;updates.push({id:d.id,route_status:"WARN",route_error:err instanceof Error?err.message:"Route failed"})}
    }
    for(let i=0;i<updates.length;i+=15)await Promise.all(updates.slice(i,i+15).map(u=>db.from("duties").update(u).eq("id",u.id)));
    // Connection feasibility is deliberately handled separately from the core
    // duty routing pass. This keeps one slow school-to-school movement from
    // blocking the physical route calculations for the whole batch.
    return res.json({importId,processed:selectedRows.length,nextOffset:offset+selectedRows.length<allRows.length?offset+selectedRows.length:null,reconstructed,warnings,connectionsChecked:0,connectionFailures:0,routingProvider:"Postcodes.io + Photon + OSRM"});
  }catch(e){return res.status(400).json({error:e instanceof Error?e.message:"Route reconstruction failed"})}
}