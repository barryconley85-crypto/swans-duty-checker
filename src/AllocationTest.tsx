import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Lock, Play, Download } from "lucide-react";
import { fixedContracts, testAvailability, TEST_DATE } from "./lib/allocationTestData";

type Result = any;
export default function AllocationTest(){
 const [result,setResult]=useState<Result|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
 const available=useMemo(()=>testAvailability.filter(x=>x.status==="AVAILABLE"),[]);
 const unavailable=useMemo(()=>testAvailability.filter(x=>x.status==="UNAVAILABLE"),[]);
 const run=async(file?:File)=>{
  setBusy(true);setError("");setResult(null);
  try{
   let importId:string;
   if(file){
    const form=new FormData();form.append("file",file);
    const imported=await fetch("/api/import",{method:"POST",body:form});
    const importedData=await imported.json();if(!imported.ok||!importedData.importId)throw new Error(importedData.error||"Daily Orders import failed");
    importId=importedData.importId;
   } else {
    const dr=await fetch("/api/duties?ts="+Date.now(),{cache:"no-store"});
    const data=await dr.json();
    if(!dr.ok||!data.importId)throw new Error("Choose the Daily Orders CSV to run this test.");
    importId=data.importId;
   }
   const r=await fetch("/api/test-allocation",{method:"POST",headers:{"Content-Type":"application/json"},cache:"no-store",body:JSON.stringify({importId})});
   const j=await r.json();if(!r.ok)throw new Error(j.error||"Allocation run failed");
   setResult(j);
  }catch(e){setError(e instanceof Error?e.message:"Allocation run failed")}finally{setBusy(false)}
 };
 const exportCsv=()=>{
  if(!result)return;
  const rows=[["Booking reference","Driver","Vehicle","Reposition minutes","Status","Reason"]];
  for(const a of result.assignments??[])rows.push([a.jobId.split("#")[0],a.driver,a.vehicle,String(a.estimatedDeadheadMinutes),"PROPOSED",[a.origin,a.destination,a.pickupTime,a.seats,(a.explanation??[]).join(" | ")].join(" | ")]);\n  for(const a of result.protectedContracts??[])rows.push([a.contract,a.driver,a.vehicle,"","FIXED REGULAR","Protected pairing, "+a.start+" to "+a.finish]);
  for(const x of result.unallocated??[])rows.push([x.jobId,"","","","UNALLOCATED",x.reason]);
  const csv=rows.map(row=>row.map(v=>'"'+String(v??"").replace(/"/g,'""')+'"').join(",")).join("\r\n");
  const url=URL.createObjectURL(new Blob(["\\uFEFF",csv],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a");a.href=url;a.download="Swans-9-Nov-2026-allocation-proposal.csv";a.click();URL.revokeObjectURL(url);
 };
 return <section className="allocation-test">
  <header className="allocation-test-head"><div><label>OPERATIONS PLANNING / TEST ENVIRONMENT</label><h1>Fleet allocation run</h1><p>Monday 9 November 2026 · Suggested drivers and vehicles</p></div><span className="test-chip">PROPOSAL ONLY</span></header>
  <div className="allocation-kpis">
   <div><CheckCircle2/><span>Available drivers</span><b>{available.length}</b></div>
   <div><AlertTriangle/><span>Unavailable</span><b>{unavailable.length}</b></div>
   <div><Lock/><span>Protected pairings</span><b>{fixedContracts.length}</b></div>
  </div>
  <article className="allocation-panel allocation-test-notes">
   <div className="allocation-panel-title"><div><label>RUN THE OPTIMISER</label><h2>Generate the suggested allocation</h2></div><span className="test-chip">{busy?"RUNNING…":"UPLOAD TO RUN"}</span></div>
   <p className="allocation-help">Select the Daily Orders CSV for Monday 9 November 2026. The run uses the saved availability, protected regular pairings and active Swans fleet. Cleaning and named Arcadia/Stewarts subcontract work are excluded. No assignments are written back to Coach Manager.</p><label className="upload">Choose Daily Orders CSV<input type="file" accept=".csv,text/csv" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)run(f);e.currentTarget.value="";}}/></label>
   {error&&<div className="allocation-warning"><AlertTriangle size={17}/><div><b>Allocation could not run</b><p>{error}</p></div></div>}
   {result&&<>
    <div className="allocation-kpis">
     <div><span>Jobs considered</span><b>{result.candidateJobs}</b></div>
     <div><span>Suggested</span><b>{result.assignments?.length??0}</b></div>
     <div><span>Unallocated</span><b>{result.unallocated?.length??0}</b></div>
     <div><span>Excluded</span><b>{result.excludedRows}</b></div>
    </div>
    <div className="allocation-panel-title"><div><label>PROPOSED OUTPUT</label><h2>Job, driver and vehicle</h2></div><button type="button" onClick={exportCsv}><Download size={15}/> Export CSV</button></div>
    <div className="allocation-preview-table"><table><thead><tr><th>Booking</th><th>Pickup</th><th>Destination</th><th>Time</th><th>Pax</th><th>Suggested driver</th><th>Vehicle</th><th>Reposition</th></tr></thead><tbody>{(result.assignments??[]).map((a:any)=><tr key={a.jobId}><td>{a.jobId.split("#")[0]}</td><td>{a.origin}</td><td>{a.destination}</td><td>{a.pickupTime||a.startTime}</td><td>{a.seats??"?"}</td><td>{a.driver}</td><td>{a.vehicle}</td><td>{a.estimatedDeadheadMinutes} min</td></tr>)}</tbody></table></div>
    {(result.unallocated??[]).length>0&&<><h3>Jobs with no safe suggested allocation</h3><div className="allocation-preview-issues">{result.unallocated.map((x:any)=><div key={x.jobId}><b>{x.jobId}</b><span>{x.reason}</span></div>)}</div></>}
    <p className="allocation-help">{result.note}</p>
    <h3>Protected regular pairings</h3><div className="allocation-preview-table"><table><thead><tr><th>Contract</th><th>Driver</th><th>Vehicle</th><th>Time</th></tr></thead><tbody>{(result.protectedContracts??[]).map((x:any)=><tr key={x.contract}><td>{x.contract}</td><td>{x.driver}</td><td>{x.vehicle}</td><td>{x.start} to {x.finish}</td></tr>)}</tbody></table></div><p className="allocation-help">Regular pairings are reserved and excluded from the floating driver and vehicle pool.</p>
    <p className="allocation-help">Route coverage: {result.routeMatrix?.calculatedEdges??0}/{result.routeMatrix?.edgeCount??0} route pairs calculated. Unresolved locations: {result.routeMatrix?.unresolved?.length??0}. Treat unresolved jobs as requiring manual review.</p>
   </>}
  </article>
 </section>;
}
