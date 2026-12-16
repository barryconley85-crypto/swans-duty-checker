import {describe,it,expect} from "vitest";
import {allocateVehicles,exclusionReason} from "./vehicleAllocation";
const matrix:Record<string,number>={
 "depot|north":10,"depot|south":12,"north|south":15,"south|north":15,
 "north|north2":8,"south|south2":8
};
const km:Record<string,number>=Object.fromEntries(Object.keys(matrix).map(k=>[k,matrix[k]]));
const vehicle=(id:string,capacity=53,startLocation="depot",status="AVAILABLE")=>({id,capacity,startLocation,status});
const job=(id:string,start:string,end:string,origin:string,destination:string,seats=40)=>({id,startTime:start,pickupTime:start,endTime:end,origin,destination,seats});
describe("vehicle-only allocation",()=>{
 it("does not require driver data and chains a vehicle from its last destination",()=>{
  const r=allocateVehicles({jobs:[job("1","06:00","08:00","north","north2"),job("2","08:30","10:00","north2","north")],vehicles:[vehicle("A")],travelMinutes:matrix,travelDistanceKm:km});
  expect(r.assignments).toHaveLength(2);expect(r.vehiclesUsed).toBe(1);expect(r.assignments[1].from).toBe("north2");
 });
 it("prefers an already-used suitable vehicle before opening another",()=>{
  const r=allocateVehicles({jobs:[job("1","06:00","07:00","north","north2"),job("2","07:30","08:30","north2","north")],vehicles:[vehicle("A"),vehicle("B")],travelMinutes:matrix,travelDistanceKm:km});
  expect(r.vehiclesUsed).toBe(1);
 });
 it("excludes SWANS1 client references and depot cleaning, without treating repeated booking IDs as duplicates",()=>{
  const a={...job("1","06:00","07:00","north","north2"),rawText:Array.from({length:12},(_,i)=>i===10?"SWANS1":"").join(" | ")};
  expect(exclusionReason(a)).toContain("SWANS1");
  expect(exclusionReason({...job("2","06:00","07:00","CLEANING AT SWANS","CLEANING AT SWANS")})).toContain("cleaning");
  const r=allocateVehicles({jobs:[a,job("same-ref-1","07:00","08:00","north","north2"),job("same-ref-2","08:30","09:30","north2","north")],vehicles:[vehicle("A")],travelMinutes:matrix,travelDistanceKm:km});
  expect(r.excluded).toHaveLength(1);expect(r.assignments).toHaveLength(2);
 });
 it("excludes VOR vehicles",()=>{
  const r=allocateVehicles({jobs:[job("1","06:00","07:00","north","north2")],vehicles:[vehicle("VOR1",53,"depot","VOR")],travelMinutes:matrix,travelDistanceKm:km});
  expect(r.assignments).toHaveLength(0);expect(r.unallocated).toHaveLength(1);
 });
 it("does not assign an undersized vehicle",()=>{
  const r=allocateVehicles({jobs:[job("1","06:00","07:00","north","north2",54)],vehicles:[vehicle("A",53)],travelMinutes:matrix,travelDistanceKm:km});
  expect(r.unallocated[0].reason).toContain("sufficient recorded capacity");
 });
});
