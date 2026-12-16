import { useState } from "react";
import { AlertTriangle, Lock, Download, BusFront } from "lucide-react";

type Result = any;
export default function AllocationTest(){
 const [result,setResult]=useState<Result|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState("");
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
  const rows=[["Booking reference","Vehicle","Passengers","Vehicle capacity","Spare seats","Reposition minutes","Status","Review flags","Reason"]];
  for(const a of result.assignments??[])rows.push([a.bookingReference??a.jobId.split("#")[0],a.vehicle,String(a.passengers??a.seats??""),String(a.vehicleCapacity??""),String(a.spareSeats??""),String(a.estimatedDeadheadMinutes),"PROPOSED",(a.reviewFlags??[]).join(" | "),[a.origin,a.destination,a.pickupTime,(a.explanation??[]).join(" | ")].join(" | ")]);
  for(const a of result.protectedContracts??[])rows.push([a.contract,a.vehicle,"","FIXED REGULAR","Protected vehicle commitment, "+a.start+" to "+a.finish]);
  for(const x of result.unallocated??[])rows.push([x.bookingReference??x.jobId,"",String(x.passengers??x.seats??""),"","","","UNALLOCATED",(x.reviewFlags??[]).join(" | "),x.reason]);
  const csv=rows.map(row=>row.map(v=>'"'+String(v??"").replace(/"/g,'""')+'"').join(",")).join("\r\n");
  const url=URL.createObjectURL(new Blob(["\\uFEFF",csv],{type:"text/csv;charset=utf-8"}));
  const a=document.createElement("a");a.href=url;a.download="Swans-"+String(result.testDate??"allocation").replace(/[^0-9A-Za-z-]/g,"-")+"-allocation-proposal.csv";a.click();URL.revokeObjectURL(url);
 };
 return <section className="allocation-test">
  <header className="allocation-test-head"><div><label>OPERATIONS PLANNING / TEST ENVIRONMENT</label><h1>Fleet allocation run</h1><p>{result?.testDate ? `Service date ${result.testDate}` : "Select a Daily Orders file to begin"} · Vehicle-only allocation</p></div><span className="test-chip">PROPOSAL ONLY</span></header>
  <div className="allocation-kpis">
   <div><BusFront/><span>Fleet vehicles</span><b>{result?.availableVehicles ?? "Not loaded"}</b></div>
   <div><Lock/><span>Protected vehicle commitments</span><b>{result ? (result.fixedContractRows??0) : "Not loaded"}</b></div>
  </div>
  <article className="allocation-panel allocation-test-notes">
   <div className="allocation-panel-title"><div><label>RUN THE OPTIMISER</label><h2>Generate the suggested allocation</h2></div><span className="test-chip">{busy?"RUNNING…":"UPLOAD TO RUN"}</span></div>
   <p className="allocation-help">Select the Daily Orders CSV for the service date you want to test. The run uses the active Swans fleet and existing vehicle allocations as a starting point. Driver availability is deliberately not used. Cleaning and named subcontract work are excluded. No assignments are written back to Coach Manager.</p><label className="upload">Choose Daily Orders CSV<input type="file" accept=".csv,text/csv" disabled={busy} onChange={e=>{const f=e.target.files?.[0];if(f)run(f);e.currentTarget.value="";}}/></label>
   {error&&<div className="allocation-warning"><AlertTriangle size={17}/><div><b>Allocation could not run</b><p>{error}</p></div></div>}
   {result&&<>
    <div className="allocation-kpis">
     <div><span>Jobs considered</span><b>{result.candidateJobs}</b></div>
     <div><span>Suggested</span><b>{result.assignments?.length??0}</b></div>
     <div><span>Unallocated</span><b>{result.unallocated?.length??0}</b></div>
     <div><span>Excluded</span><b>{result.excludedRows}</b></div>
    </div>
    <div className="allocation-panel-title"><div><label>PROPOSED OUTPUT</label><h2>Job and allocated vehicle</h2></div><button type="button" onClick={exportCsv}><Download size={15}/> Export CSV</button></div>
    <div className="allocation-preview-table"><table><thead><tr><th>Booking</th><th>Pickup</th><th>Destination</th><th>Time</th><th>Pax</th><th>Vehicle capacity</th><th>Spare seats</th><th>Allocated vehicle</th><th>Reposition</th><th>Review</th></tr></thead><tbody>{(result.assignments??[]).map((a:any)=><tr key={a.jobId}><td>{a.jobId.split("#")[0]}</td><td>{a.origin}</td><td>{a.destination}</td><td>{a.pickupTime||a.startTime}</td><td>{a.passengers??a.seats??"?"}</td><td>{a.vehicleCapacity??"Unknown"}</td><td>{a.spareSeats??"Unknown"}</td><td>{a.vehicle}</td><td>{a.estimatedDeadheadMinutes} min</td><td>{(a.reviewFlags??[]).join(" ")||" "}</td></tr>)}</tbody></table></div>
    {(result.duplicateReview??[]).length>0&&<><h3>Duplicate booking references to verify</h3><div className="allocation-preview-issues">{result.duplicateReview.map((x:any)=><div key={x.bookingReference}><b>{x.bookingReference}</b><span>{x.rowCount} source rows · Vehicles: {(x.vehicles??[]).join(", ")||"not recorded"} · Drivers: {(x.drivers??[]).join(", ")||"not recorded"} · Passenger counts: {(x.passengerCounts??[]).join(", ")||"not recorded"}. Check whether these are genuine multi-vehicle bookings or duplicate export rows. Do not remove automatically.</span></div>)}</div></>}
    {(result.unallocated??[]).length>0&&<><h3>Jobs with no safe suggested allocation</h3><div className="allocation-preview-issues">{result.unallocated.map((x:any)=><div key={x.jobId}><b>{x.jobId}</b><span>{x.reason}</span></div>)}</div></>}
    <p className="allocation-help">{result.note}</p>
    <h3>Master contract pairings</h3><p className="allocation-help">These are read from the live Master Contracts register. Only complete records with a regular vehicle and AM/PM times can be considered for protection. This test currently displays them for review and does not reserve a vehicle until the route and service matching rules are verified.</p><div className="allocation-preview-table"><table><thead><tr><th>Contract / service</th><th>Regular driver</th><th>Regular vehicle</th><th>AM arrival</th><th>PM finish</th><th>Status</th></tr></thead><tbody>{(result.protectedContracts??[]).map((x:any)=><tr key={x.serviceCode}><td>{x.contract} / {x.service} ({x.serviceCode})</td><td>{x.driver||"Not set"}</td><td>{x.vehicle||"Not set"}</td><td>{x.start||"Not set"}</td><td>{x.finish||"Not set"}</td><td>{x.status}</td></tr>)}</tbody></table></div><h3>Older seeded pairings requiring confirmation</h3><p className="allocation-help">These 21 entries came from an earlier test dataset. They are shown for reconciliation only and are not treated as confirmed commitments or used to block vehicles.</p><div className="allocation-preview-issues">{(result.legacyPairingsForReview??[]).map((x:any)=><div key={x.contract+"-"+x.vehicle}><b>{x.contract}</b><span>{x.driver} · {x.vehicle} · {x.start} to {x.finish} · Requires confirmation against the current Master Contracts register.</span></div>)}</div>
    <p className="allocation-help">Master pairings configured: {result.fixedContractRows??0}; incomplete protected records: {result.unmatchedFixedRows??0}. Route coverage: {result.routeMatrix?.calculatedEdges??0}/{result.routeMatrix?.edgeCount??0} route pairs calculated. Unresolved locations: {result.routeMatrix?.unresolved?.length??0}. Treat unresolved jobs as requiring manual review.</p>
   </>}
  </article>
 </section>;
}
