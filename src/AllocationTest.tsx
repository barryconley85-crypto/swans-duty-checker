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
export default function AllocationTest(){
 const [result,setResult]=useState<Result|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState("");
 const [importId,setImportId]=useState(""),[dates,setDates]=useState<string[]>([]),[testDate,setTestDate]=useState("");
 const upload=async(file:File)=>{
  setBusy(true);setError("");setResult(null);setImportId("");setDates([]);setTestDate("");
  try{
   const csv=await file.text(),availableDates=serviceDates(csv);
   if(!availableDates.length)throw new Error("No service dates could be read from STARTDATETIME.");
   const form=new FormData();form.append("file",file);
   const imported=await fetch("/api/import",{method:"POST",body:form}),imp=await imported.json();
   if(!imported.ok||!imp.importId)throw new Error(imp.error||"Daily Orders import failed");
   setImportId(imp.importId);setDates(availableDates);setTestDate(availableDates[0]);
  }catch(e){setError(e instanceof Error?e.message:"Daily Orders import failed");}
  finally{setBusy(false);}
 };
 const runPilot=async()=>{
  if(!importId||!testDate)return;
  setBusy(true);setError("");setResult(null);
  try{
   const response=await fetch("/api/test-macclesfield-pilot",{method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",body:JSON.stringify({importId,testDate})});
   const data=await response.json();if(!response.ok)throw new Error(data.error||"Pilot run failed");
   setResult(data);
  }catch(e){setError(e instanceof Error?e.message:"Pilot run failed");}
  finally{setBusy(false);}
 };
 const plan=result?.plan,contract=result?.contract;
 return <section className="allocation-test macc-pilot">
  <header className="allocation-test-head"><div><label>SINGLE CONTRACT TEST / VEHICLE ONLY</label><h1>Macclesfield College 1</h1><p>One vehicle, one split contract, find suitable work in the gap.</p></div><span className="test-chip">PROPOSAL ONLY</span></header>
  <article className="allocation-panel">
   <div className="allocation-panel-title"><div><label>RUN THE PILOT</label><h2>Upload the Daily Orders CSV</h2></div><span className="test-chip">{busy?"RUNNING…":"YT20EPO ONLY"}</span></div>
   <p className="allocation-help">This test only considers YT20EPO and work that is unallocated or already assigned to that vehicle. It will not take work away from another vehicle or write anything back to Coach Manager.</p>
   <label className="upload">Choose Daily Orders CSV<input type="file" accept=".csv,text/csv" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)upload(f);e.currentTarget.value="";}}/></label>
   {dates.length>0&&<div className="allocation-date-picker" style={{display:"flex",gap:12,alignItems:"center",flexWrap:"wrap",marginTop:16}}>
    <label htmlFor="pilot-service-date">Choose service date</label>
    <select id="pilot-service-date" value={testDate} disabled={busy} onChange={e=>{setTestDate(e.target.value);setResult(null);}}>{dates.map(d=><option key={d} value={d}>{d}</option>)}</select>
    <button type="button" disabled={busy||!importId||!testDate} onClick={runPilot}>{busy?"Running…":"Run pilot for this day"}</button>
    <span>{dates.length} day{dates.length===1?"":"s"} found in the uploaded file</span>
   </div>}
   {error&&<div className="allocation-warning"><AlertTriangle size={17}/><div><b>Test could not run</b><p>{error}</p></div></div>}
  </article>
  {result&&contract&&plan&&<>
   <div className="macc-flow">
    <article className="allocation-panel macc-stage">
     <div className="macc-stage-head"><span>01</span><div><label>PROTECTED CONTRACT</label><h2>Morning journey</h2></div></div>
     <div className="macc-contract"><BusFront/><div><b>{contract.vehicle}</b><small>{contract.name} · {contract.capacity} seats</small></div></div>
     <div className="macc-journey"><b>{contract.am.startTime}</b><span>{contract.am.origin}</span></div>
     <div className="macc-journey"><b>{contract.am.endTime}</b><span>{contract.am.destination}</span></div>
    </article>
    <article className="allocation-panel macc-stage macc-work">
     <div className="macc-stage-head"><span>02</span><div><label>SUGGESTED FIT IN WORK</label><h2>{plan.selected.length?plan.selected.length+" suitable job"+(plan.selected.length===1?"":"s"):"No suitable work found"}</h2></div></div>
     <div className="macc-gap"><Clock size={16}/><span>Available window</span><b>08:45 to 16:40</b></div>
     {plan.selected.length?plan.selected.map((job:any,i:number)=><div className="macc-job" key={job.id}>
      <div className="macc-job-number">{i+1}</div><div className="macc-job-main"><b>{job.startTime} to {job.endTime}</b><span>{job.origin}</span><span className="macc-destination">to {job.destination}</span><small><Route size={12}/> {job.repositionMinutes} min reposition before pickup{job.passengers!=null?" · "+job.passengers+" passengers":""}</small></div>
     </div>):<p className="allocation-help">No jobs passed the timing, capacity and route checks for this gap.</p>}
     <div className="macc-work-summary"><span>Productive work <b>{fmt(plan.productiveMinutes)}</b></span><span>Repositioning <b>{fmt(plan.deadheadMinutes)}</b></span><span>Candidate jobs checked <b>{result.candidateCount}</b></span></div>
    </article>
    <article className="allocation-panel macc-stage">
     <div className="macc-stage-head"><span>03</span><div><label>PROTECTED CONTRACT</label><h2>Afternoon journey</h2></div></div>
     <div className="macc-contract"><BusFront/><div><b>{contract.vehicle}</b><small>Must be back for Macclesfield College 1</small></div></div>
     <div className="macc-journey"><b>{contract.pm.startTime}</b><span>{contract.pm.origin}</span></div>
     <div className="macc-journey"><b>{contract.pm.endTime}</b><span>{contract.pm.destination}</span></div>
    </article>
   </div>
   <div className="macc-footnote">Service date: {result.testDate} · {result.sourceFilename} · Proposal only, no Coach Manager changes. Driver allocation and statutory hours checks are not part of this test.</div>
   {(plan.notes??[]).filter((n:string)=>n.includes("No route")||n.includes("cannot reach")||n.includes("safety limit")).map((n:string,i:number)=><div className="allocation-warning" key={i}><AlertTriangle size={16}/><p>{n}</p></div>)}
   <details className="macc-rejected"><summary>Jobs not selected ({plan.rejected.length})</summary>{plan.rejected.slice(0,30).map((x:any)=><div key={x.duty.id}><b>{x.duty.startTime} · {x.duty.origin} to {x.duty.destination}</b><small>{x.reason}</small></div>)}</details>
  </>}
 </section>;
}
