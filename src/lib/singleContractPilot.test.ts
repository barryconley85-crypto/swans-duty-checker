import {describe,it,expect} from "vitest";
import {buildSingleContractPilot,type PilotDuty,type PilotContract} from "./singleContractPilot.js";
const contract:PilotContract={vehicle:"TEST",capacity:53,am:{startTime:"07:00",endTime:"08:30",origin:"Depot",destination:"School"},pm:{startTime:"15:40",endTime:"17:15",origin:"School",destination:"Depot"}};
const job=(id:string,startTime:string,endTime:string,origin:string,destination:string):PilotDuty=>({id,startTime,endTime,origin,destination,passengers:30});
const key=(a:string,b:string)=>a.toLowerCase()+"|"+b.toLowerCase();
describe("buildSingleContractPilot route-aware optimisation",()=>{
 it("prefers a productive local sequence over a similarly productive distant job",()=>{
  const jobs=[job("distant","09:00","15:00","Far pickup","Far destination"),job("local-1","08:45","11:30","Near pickup","Near destination"),job("local-2","11:45","15:00","Near destination","Near pickup")];
  const times:Record<string,number>={};
  const distances:Record<string,number>={};
  const set=(a:string,b:string,m:number,km:number)=>{times[key(a,b)]=m;distances[key(a,b)]=km;};
  set("School","Far pickup",40,35);set("Far destination","School",40,35);
  set("School","Near pickup",5,3);set("Near destination","Near destination",0,0);set("Near pickup","School",5,3);
  set("Near destination","School",5,3);set("Far destination","Near pickup",60,50);set("Near destination","Far pickup",60,50);
  const result=buildSingleContractPilot({contract,availableJobs:jobs,travelMinutes:times,travelDistanceKm:distances});
  expect(result.selected.map(x=>x.id)).toEqual(["local-1","local-2"]);
  expect(result.deadheadDistanceKm).toBe(6);
 });
 it("rejects work that cannot return to the protected PM start",()=>{
  const jobs=[job("late","14:30","15:20","Near pickup","Far destination")];
  const times:Record<string,number>={[key("School","Near pickup")]:5,[key("Far destination","School")]:30};
  const result=buildSingleContractPilot({contract,availableJobs:jobs,travelMinutes:times});
  expect(result.selected).toHaveLength(0);
  expect(result.rejected).toHaveLength(1);
 });
 it("does not select work above vehicle capacity",()=>{
  const jobs=[{...job("oversize","09:00","10:00","Near pickup","Near destination"),passengers:54}];
  const result=buildSingleContractPilot({contract,availableJobs:jobs,travelMinutes:{[key("School","School")]:0}});
  expect(result.selected).toHaveLength(0);
  expect(result.rejected[0].reason).toContain("53");
 });
});
