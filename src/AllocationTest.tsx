import {useState} from "react";
import {AlertTriangle,BusFront,Clock,Route} from "lucide-react";

type Result=any;
const fmt=(n:number)=>{const h=Math.floor(n/60),m=n%60;return h?h+"h "+m+"m":m+"m";};
const serviceDates=(csv:string)=>{
 const rows:string[][]=[];let row:string[]=[],cell="",quoted=false;
 for(let i=0;i<csv.length;i++){const ch=csv[i];if(ch==='"'){if(quoted&&csv[i+1]==='"'){cell+='"';i++;}else quoted=!quoted;}else if(ch===","&&!quoted){row.push(cell);cell="";}else if((ch==="\n"||ch==="\r")&&!quoted){if(ch==="\r"&&csv[i+1]==="\n")i++;row.push(cell);cell="";if(row.some(v=>v.trim()))rows.push(row);row=[];}else cell+=ch;}
 if(cell||row.length){row.push(cell);if(row.some(v=>v.trim()))rows.push(row);}
 const headers=(rows.shift()??[]).map(x=>x.trim().toLowerCase());
 const index=headers.indexOf("startdatetime");
 if(index<0)throw new Error("The Daily Orders file does not contain a STARTDATETIME column.");
 const dates=[...new Set(rows.map(r=>{const m=String(r[index]??"").match(/^(\d{1,2}\/\d{1,2}\/\d{4})/);if(!m)return null;const [d,mo,y]=m[1].split("/");return d.padStart(2,"0")+"/"+mo.padStart(2,"0")+"/"+y;}).filter((x):x is string=>Boolean(x)))];
 return dates.sort((a,b)=>{const [ad,am,ay]=a.split("/").map(Number),[bd,bm,by]=b.split("/").map(Number);return new Date(ay,am-1,ad).getTime()-new Date(by,bm-1,bd).getTime();});
};
function ContractPlan({item,sourceDate}:{item:any;sourceDate:string}){
 const p=item.plan,c=item.contract;
 return <section className="two-contract-result">
  <header className="two-contract-title"><div><label>PROTECTED CONTRACT / VEHICLE ONLY</label><h2>{item.name}</h2><p>{item.vehicle} · {item.capacity} seats · {item.candidateCount} candidate jobs checked</p></div><span className="test-chip">PROPOSAL ONLY</span></header>
  <div className="macc-flow">
   <article className="allocation-panel macc-stage">
    <div className="macc-stage-head"><span>01</span><div><label>PROTECTED CONTRACT</label><h2>Morning journey</h2></div></div>
    <div className="macc-contract"><BusFront/><div><b>{item.vehicle}</b><small>{item.name} · {item.capacity} seats</small></div></div>
    <div className="macc-journey"><b>{c.am.startTime}</b><span>{c.am.origin}</span></div>
    <div className="macc-journey"><b>{c.am.endTime}</b><span>{c.am.destination}</span></div>
   </article>
   <article className="allocation-panel macc-stage macc-work">
    <div className="macc-stage-head"><span>02</span><div><label>SUGGESTED FIT IN WORK</label><h2>{p.selected.length?p.selected.length+" suitable job"+(p.selected.length===1?"":"s"):"No suitable work found"}</h2></div></div>
    <div className="macc-gap"><Clock size={16}/><span>Available window</span><b>{c.am.endTime} to {c.pm.startTime}</b></div>
    {p.selected.length?p.selected.map((job:any,i:number)=><div className="macc-job" key={job.id}><div className="macc-job-number">{i+1}</div><div className="macc-job-main"><b>{job.startTime} to {job.endTime}</b><span>{job.origin}</span><span className="macc-destination">to {job.destination}</span><small><Route size={12}/> {job.repositionMinutes} min reposition{job.repositionDistanceKm!=null?" · "+job.repositionDistanceKm.toFixed(1)+" km":""} before pickup{job.passengers!=null?" · "+job.passengers+" passengers":""}</small></div></div>):<p className="allocation-help">No jobs passed the timing, capacity and route checks for this gap.</p>}
    <div className="macc-work-summary"><span>Productive work <b>{fmt(p.productiveMinutes)}</b></span><span>Repositioning <b>{fmt(p.deadheadMinutes)}{p.deadheadDistanceKm!=null?" · "+p.deadheadDistanceKm.toFixed(1)+" km":""}</b></span><span>Return to PM <b>{p.returnMinutes==null?"No route":fmt(p.returnMinutes)+(p.returnDistanceKm!=null?" · "+p.returnDistanceKm.toFixed(1)+" km":"")}</b></span><span>Candidate jobs checked <b>{item.candidateCount}</b></span></div>
   </article>
   <article className="allocation-panel macc-stage">
    <div className="macc-stage-head"><span>03</span><div><label>PROTECTED CONTRACT</label><h2>Afternoon journey</h2></div></div>
    <div className="macc-contract"><BusFront/><div><b>{item.vehicle}</b><small>Must be ready for {item.name}</small></div></div>
    <div className="macc-journey"><b>{c.pm.startTime}</b><span>{c.pm.origin}</span></div>
    <div className="macc-journey"><b>{c.pm.endTime}</b><span>{c.pm.destination}</span></div>
   </article>
  </div>
  <div className="macc-footnote">Service date: {sourceDate} · {item.name} · Proposal only. No Coach Manager changes. Driver allocation and statutory hours checks are not part of this test.</div>
  {(p.notes??[]).filter((n:string)=>n.includes("No route")||n.includes("cannot reach")||n.includes("safety limit")).map((n:string,i:number)=><div className="allocation-warning" key={i}><AlertTriangle size={16}/><p>{n}</p></div>)}
  <details className="macc-rejected"><summary>Jobs not selected ({p.rejected.length})</summary>{p.rejected.slice(0,40).map((x:any)=><div key={x.duty.id}><b>{x.duty.startTime} · {x.duty.origin} to {x.duty.destination}</b><small>{x.reason}</small></div>)}</details>
 </section>;
}
export default function AllocationTest(){
 const [result,setResult]=useState<Result|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [importId,setImportId]=useState(""),[dates,setDates]=useState<string[]>([]),[testDate,setTestDate]=useState(""),[coordinateCsv,setCoordinateCsv]=useState("");
 const upload=async(file:File)=>{
  setBusy(true);setError("");setResult(null);setImportId("");setDates([]);setTestDate("");
  try{const csv=await file.text(),availableDates=serviceDates(csv);if(!availableDates.length)throw new Error("No service dates could be read from STARTDATETIME.");const form=new FormData();form.append("file",file);const imported=await fetch("/api/import",{method:"POST",body:form}),imp=await imported.json();if(!imported.ok||!imp.importId)throw new Error(imp.error||"Daily Orders import failed");setImportId(imp.importId);setDates(availableDates);setTestDate(availableDates[0]);}
  catch(e){setError(e instanceof Error?e.message:"Daily Orders import failed");}finally{setBusy(false);}
 };
 const runPilot=async()=>{
  if(!importId||!testDate)return;setBusy(true);setError("");setResult(null);
  try{const response=await fetch("/api/test-macclesfield-pilot",{method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",body:JSON.stringify({importId,testDate,coordinateCsv})});const data=await response.json();if(!response.ok)throw new Error(data.error||"Two-contract pilot failed");setResult(data);}
  catch(e){setError(e instanceof Error?e.message:"Two-contract pilot failed");}finally{setBusy(false);}
 };
 return <section className="allocation-test macc-pilot">
  <header className="allocation-test-head"><div><label>TWO CONTRACT TEST / TWO VEHICLES ONLY</label><h1>Macclesfield + Altrincham</h1><p>Protect both split contracts, then find suitable additional work for each nominated vehicle.</p></div><span className="test-chip">PROPOSAL ONLY</span></header>
  <article className="allocation-panel">
   <div className="allocation-panel-title"><div><label>RUN THE TWO-VEHICLE PILOT</label><h2>Upload the Daily Orders CSV</h2></div><span className="test-chip">{busy?"RUNNING…":"YT20EPO + YD22 BYH"}</span></div>
   <p className="allocation-help">The test considers Macclesfield College 1 (YT20EPO, 57 seats) and Altrincham Juniors (YD22 BYH, 53 seats). It only considers unallocated work or work already assigned to the relevant vehicle. A job cannot be proposed to both vehicles, work assigned to other vehicles is left alone, and nothing is written back to Coach Manager.</p>
   <label className="upload">Choose Daily Orders CSV<input type="file" accept=".csv,text/csv" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)upload(f);e.currentTarget.value="";}}/></label><label className="upload" style={{marginLeft:12}}>Optional: Choose allocation coordinates CSV<input type="file" accept=".csv,text/csv" disabled={busy} onChange={async e=>{const f=e.target.files?.[0];if(f){setCoordinateCsv(await f.text());setResult(null);}e.currentTarget.value="";}}/></label><p className="allocation-help">{coordinateCsv?"Coordinate report loaded. Booking IDs will be matched to Daily Orders.":"If supplied, the allocation report provides preferred pickup and destination coordinates. Missing coordinates are looked up automatically."}</p>
   {dates.length>0&&<div className="allocation-date-picker" style={{display:"flex",gap:12,alignItems:"center",flexWrap:"wrap",marginTop:16}}><label htmlFor="pilot-service-date">Choose service date</label><select id="pilot-service-date" value={testDate} disabled={busy} onChange={e=>{setTestDate(e.target.value);setResult(null);}}>{dates.map(d=><option key={d} value={d}>{d}</option>)}</select><button type="button" disabled={busy||!importId||!testDate} onClick={runPilot}>{busy?"Running…":"Run both contracts"}</button><span>{dates.length} day{dates.length===1?"":"s"} found in the uploaded file</span></div>}
   {error&&<div className="allocation-warning"><AlertTriangle size={17}/><div><b>Test could not run</b><p>{error}</p></div></div>}
  </article>
  {result&&<><div className="two-contract-summary"><span><b>{result.plans?.length??0}</b> contracts tested</span><span><b>{result.plans?.reduce((n:number,p:any)=>n+p.plan.selected.length,0)??0}</b> proposed jobs</span><span><b>{result.routeMatrix?.calculatedEdges??0}/{result.routeMatrix?.edgeCount??0}</b> route pairs</span><span><b>{result.routeMatrix?.unresolved?.length??0}</b> unresolved locations</span></div>{(result.plans??[]).map((item:any)=><ContractPlan key={item.serviceCode} item={item} sourceDate={result.testDate}/>)}<div className="macc-footnote">Source file: {result.sourceFilename}. Proposal only, no changes have been made to Coach Manager. This pilot does not allocate drivers or assess EU drivers' hours or WTD.</div></>}
 </section>;
}
