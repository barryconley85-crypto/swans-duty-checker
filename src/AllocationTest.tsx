import { useMemo, useState } from "react";
import { AlertTriangle, CheckCircle2, Lock, RefreshCw, Users, BusFront, CalendarDays } from "lucide-react";
import { fixedContracts, testAvailability, TEST_DATE } from "./lib/allocationTestData";

const time = (v:string) => { const [h,m]=v.split(":").map(Number); return h*60+m; };
const fmt = (v:number) => String(Math.floor(v/60)%24).padStart(2,"0")+":"+String(v%60).padStart(2,"0");
export default function AllocationTest(){
 const [filter,setFilter]=useState<"ALL"|"AVAILABLE"|"UNAVAILABLE">("ALL");
 const [notes,setNotes]=useState<Record<string,string>>({});
 const available=useMemo(()=>testAvailability.filter(x=>x.status==="AVAILABLE"),[]);
 const unavailable=useMemo(()=>testAvailability.filter(x=>x.status==="UNAVAILABLE"),[]);
 const conflicts=fixedContracts.filter(c=>!available.some(d=>d.driver.toLowerCase()===c.driver.toLowerCase()));
 const rows=filter==="ALL"?testAvailability:filter==="AVAILABLE"?available:unavailable;
 return <section className="allocation-test">
  <header className="allocation-test-head"><div><label>OPERATIONS PLANNING / TEST ENVIRONMENT</label><h1>Fleet allocation optimiser</h1><p>Monday 9 November 2026 · Availability and recurring contract rules</p></div><span className="test-chip">TEST DATA ONLY</span></header>
  <div className="allocation-kpis">
   <div><Users/><span>Drivers listed</span><b>{testAvailability.length}</b></div>
   <div><CheckCircle2/><span>Available</span><b>{available.length}</b></div>
   <div><AlertTriangle/><span>Unavailable</span><b>{unavailable.length}</b></div>
   <div><Lock/><span>Protected duties</span><b>{fixedContracts.length}</b></div>
  </div>
  <div className="allocation-test-grid">
   <article className="allocation-panel"><div className="allocation-panel-title"><div><label>DRIVER AVAILABILITY</label><h2>9 November availability sheet</h2></div><div className="availability-legend"><i className="yes"/> Available <i className="no"/> Unavailable</div></div>
    <div className="availability-tabs">{(["ALL","AVAILABLE","UNAVAILABLE"] as const).map(x=><button className={filter===x?"selected":""} onClick={()=>setFilter(x)} key={x}>{x==="ALL"?"All drivers":x==="AVAILABLE"?"Available":"Unavailable"} <b>{x==="ALL"?testAvailability.length:x==="AVAILABLE"?available.length:unavailable.length}</b></button>)}</div>
    <div className="availability-list">{rows.map(d=><div className="availability-row" key={d.driver}><span>{d.driver}</span><span className={d.status==="AVAILABLE"?"status-available":"status-unavailable"}>{d.status==="AVAILABLE"?"AVAILABLE":"UNAVAILABLE"}</span><b>{d.sourceMark||"Blank"}</b></div>)}</div>
   </article>
   <article className="allocation-panel"><div className="allocation-panel-title"><div><label>FIXED SCHOOL & CONTRACT WORK</label><h2>Protected driver / vehicle pairings</h2></div><Lock size={18}/></div>
    <p className="allocation-help">These assignments are held in place for the test. The optimiser should not move a regular contract driver onto other work. Existing vehicle pairings are retained wherever possible.</p>
    <div className="contract-list">{fixedContracts.map(c=>{const ok=available.some(d=>d.driver.toLowerCase()===c.driver.toLowerCase());return <div className="contract-row" key={c.driver+c.contract}><div><b>{c.contract}</b><small>{c.start} to {c.finish}</small><small>{c.driver} · {c.vehicle}</small></div><span className={ok?"contract-ok":"contract-conflict"}>{ok?"Available":"Availability conflict"}</span></div>})}</div>
   </article>
  </div>
  <article className="allocation-panel allocation-test-notes"><div className="allocation-panel-title"><div><label>TEST CONTROL</label><h2>Review before running a full allocation</h2></div><button onClick={()=>setNotes({})}><RefreshCw size={14}/> Clear notes</button></div>
   {conflicts.length>0&&<div className="allocation-warning"><AlertTriangle size={17}/><div><b>{conflicts.length} protected contract drivers marked unavailable</b><p>{conflicts.map(x=>x.driver).join(", ")}. These are not automatically reassigned. Check the original roster or flag a cover requirement.</p></div></div>}
   <p className="allocation-help">This initial screen is seeded from the availability and contract screenshots you supplied. It does not yet claim a complete allocation because the full Coach Manager job export for 9 November has not been uploaded. The next input is that day's complete export, then the optimiser can allocate only the genuinely unassigned work.</p>
   <label className="note-label">Planner notes</label><textarea value={notes.general??""} onChange={e=>setNotes(v=>({...v,general:e.target.value}))} placeholder="Record changes or exceptions for this test..."/>
   <div className="allocation-test-footer"><span>Test date: {new Date(TEST_DATE+"T12:00:00").toLocaleDateString("en-GB",{weekday:"long",day:"numeric",month:"long",year:"numeric"})}</span><b>Proposal only, no dispatch updates</b></div>
  </article>
 </section>;
}
