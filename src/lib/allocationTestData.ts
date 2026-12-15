export type TestAvailability = { driver: string; status: "AVAILABLE" | "UNAVAILABLE"; sourceMark: string; note?: string };
export type FixedContract = { driver: string; vehicle: string; contract: string; start: string; finish: string; protected: true };
export const TEST_DATE = "2026-11-09";

// Seeded from the 9 November availability image. The colours/marks are the source of truth.
// Blank/red entries remain unavailable, not assumed available.
export const testAvailability: TestAvailability[] = [
  ["Matt Holian","1"],["Jon Clinton","4"],["Craig Hobin","1"],["Jason Metcalfe","1"],["Colin Chapman","1"],
  ["Martyn Richardson","1"],["Graham Christian","H"],["Ashley Masterson","H"],["Premyslaw (SHAM) Wedkowski","3"],
  ["Thomas Sayce","3"],["Kyle Wareing","1"],["Lisa Chadwick","1"],["Colin Baker","N/A"],["Craig Edmondson","4"],
  ["MUFC Illingworth","6"],["Andy Ellis","1"],["Steve Richardson","1"],["Stanley Fairhurst","H"],["Steve King","1"],
  ["John MacDonald","1"],["Neil Reeds","1"],["Jason Taylor","1"],["Carl Nuttall","N/A"],["Luke Smith","4"],
  ["Lee Simpson","2"],["Pat Nottage","1"],["Anthony Hutton","2"],["Neil Hatherall","2"],["David Moliner","H"],
  ["Adrian Tataru","H"],["Jamie Brown","3"],["Reece Page","1"],["Hamza Jahangir","H"],["Graeme Bardsley","1"],
  ["Anthony Scott","1"],["Chris Dronsfield","6"],["Mason Day","N/A"],["Stephen Clegg","1"],["Thanh Nguyen","N/A"],
  ["Dean Webster","N/A"],["John Seraj","1"],["Marc Greer",""]
].map(([driver, mark]) => ({driver, sourceMark:mark, status: mark && mark !== "H" && mark !== "N/A" ? "AVAILABLE" : "UNAVAILABLE"} as TestAvailability));

export const fixedContracts: FixedContract[] = [
  {driver:"Anthony Hufton",vehicle:"YX66WMT",contract:"Worsley Route / MGS",start:"05:50",finish:"19:30",protected:true},
  {driver:"Jonathan Clinton",vehicle:"YT71GJO",contract:"Altrincham School",start:"06:00",finish:"09:15",protected:true},
  {driver:"Joanne Marshall",vehicle:"YT71GJU",contract:"Route 2 Cheadle/Bramhall",start:"06:00",finish:"17:45",protected:true},
  {driver:"John Illingworth",vehicle:"YX74OHO",contract:"Route 2 Cheadle/Bramhall",start:"06:00",finish:"17:45",protected:true},
  {driver:"Colin Chapman",vehicle:"LF71DKY",contract:"Altrincham School / Shuttle",start:"06:00",finish:"19:15",protected:true},
  {driver:"Lee Simpson",vehicle:"LF71DKX",contract:"City Centre Shuttle",start:"06:30",finish:"19:15",protected:true},
  {driver:"Neil Reeds",vehicle:"YD72FFM",contract:"St Bedes AM/PM Alderley Edge",start:"05:55",finish:"18:00",protected:true},
  {driver:"Alan Fielding",vehicle:"YT72GOA",contract:"OHGS R1&2 Rochdale",start:"05:55",finish:"18:00",protected:true},
  {driver:"Steve King",vehicle:"YX67UOD",contract:"OHGS R4 Saddleworth",start:"05:58",finish:"17:45",protected:true},
  {driver:"John Macdonald",vehicle:"YN26VMX",contract:"OHGS R3 Dukinfield/Mottram",start:"06:00",finish:"18:15",protected:true},
  {driver:"Martyn Richardson",vehicle:"X17SWA",contract:"St Bedes AM/PM Mottram/Hyde",start:"06:00",finish:"18:15",protected:true},
  {driver:"Jason Taylor",vehicle:"YT73HZZ",contract:"St Bedes AM/PM Stockport",start:"06:00",finish:"18:15",protected:true},
  {driver:"Andy Ellis",vehicle:"YD24EVB",contract:"Macclesfield/Wilmslow Train Station",start:"06:00",finish:"19:30",protected:true},
  {driver:"Ashley Masterson",vehicle:"YT20EPP",contract:"St Bedes AM/PM Timperley",start:"06:10",finish:"17:45",protected:true},
  {driver:"Thomas Sayce",vehicle:"YD22BYG",contract:"Altrincham / School Interchange",start:"06:10",finish:"18:45",protected:true},
  {driver:"Stephen Richardson",vehicle:"YH67XSE",contract:"St Bedes AM/PM Middleton",start:"06:15",finish:"18:15",protected:true},
  {driver:"Anthony Scott",vehicle:"YT24JFX",contract:"St Bedes AM/PM Worsley",start:"06:15",finish:"18:00",protected:true},
  {driver:"Luke Smith",vehicle:"X17SWA",contract:"St Bedes / private contract",start:"06:15",finish:"18:45",protected:true},
  {driver:"Matthew Holian",vehicle:"YX74OHN",contract:"Altrincham Interchange",start:"06:15",finish:"17:45",protected:true},
  {driver:"Pat Nottage",vehicle:"YD24EVG",contract:"Alderley Park / Wilmslow",start:"06:15",finish:"19:15",protected:true},
  {driver:"Jason Metcalfe",vehicle:"SK18YSL",contract:"Alderley Park shuttle",start:"06:05",finish:"19:30",protected:true}
];

// The screenshots show recurring runs and fixed vehicle pairings. These are seeded as protected
// duty blocks for the first test, pending import of the complete 9 November Coach Manager export.
