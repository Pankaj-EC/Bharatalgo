import { getNseTradingSession } from './nseTradingSessions';

export type HistoricalExpiryCycle = 'WEEKLY'|'MONTHLY'|'QUARTERLY'|'HALF_YEARLY';
export type HistoricalIndexExpiry = {
  expiryDate: string;
  source: string;
  /** Calendar rules identify a likely date, not a contract-master record. */
  evidenceLevel: 'exchange-calendar-inference';
};

const NSE_INDEXES = new Set(['NIFTY','BANKNIFTY','FINNIFTY','MIDCPNIFTY']);
const LAST_WEEKLY_EXPIRY: Readonly<Record<string,string>> = {
  BANKNIFTY:'2024-11-13', FINNIFTY:'2024-11-19', MIDCPNIFTY:'2024-11-18',
};

/**
 * Infer the expiry selected by Dhan's near/next rolling
 * expiry code from the published NSE index-option calendar. This deliberately
 * covers only NSE products and dates for which the session calendar is verified.
 * The returned source is persisted with each rolling candle. Calendar evidence
 * does not prove that Dhan returned this exact contract; no Security ID is
 * invented because Dhan's rolling response does not return one.
 *
 * Primary rule sources: FAOP/56128, FAOP/57538, FAOP/57540, FAOP/60011,
 * FAOP/64506, FAOP/65336 (NIFTY unchanged for Jan 2025), FAOP/66938,
 * FAOP/67338 (Monday change deferred), FAOP/68589, FAOP/68747.
 */
export function resolveNseIndexOptionExpiry(
  sessionDate: string, symbolInput: string, cycle: HistoricalExpiryCycle, expiryStep: 0|1 = 0,
): HistoricalIndexExpiry | null {
  const symbol=symbolInput.trim().toUpperCase();
  if(!NSE_INDEXES.has(symbol)||!/^\d{4}-\d{2}-\d{2}$/.test(sessionDate)||!Number.isSafeInteger(expiryStep)||(expiryStep!==0&&expiryStep!==1))return null;
  const session=getNseTradingSession(sessionDate);
  if(!session.calendarVerified||sessionDate<'2021-01-01'||session.kind==='holiday'||session.kind==='weekend')return null;
  const candidates=cycle==='WEEKLY'?weeklyExpiries(sessionDate,symbol)
    :cycle==='MONTHLY'?monthlyExpiries(sessionDate,symbol)
      :cycle==='QUARTERLY'?longDatedExpiries(sessionDate,symbol,'QUARTERLY')
        :cycle==='HALF_YEARLY'?longDatedExpiries(sessionDate,symbol,'HALF_YEARLY'):[];
  const expiryDate=candidates[expiryStep];
  if(!expiryDate)return null;
  const source=`NSE_CALENDAR_INFERENCE_V1:${symbol}:${cycle}:${expiryStep}:${expiryDate}`;
  return {expiryDate,source,evidenceLevel:'exchange-calendar-inference'};
}

function monthlyExpiries(sessionDate:string,symbol:string):string[]{
  const result:string[]=[];
  const start=monthStart(sessionDate);
  for(let index=0;index<4;index++){
    const month=addMonths(start,index);
    const weekday=monthlyWeekday(symbol,month);
    if(weekday===null)continue;
    const scheduled=lastWeekdayOfMonth(month,weekday);
    const adjusted=previousNseSession(scheduled);
    if(adjusted&&adjusted>=sessionDate)result.push(adjusted);
  }
  return [...new Set(result)].sort();
}

function longDatedExpiries(sessionDate:string,symbol:string,family:'QUARTERLY'|'HALF_YEARLY'):string[]{
  if(family==='HALF_YEARLY'&&symbol!=='NIFTY')return [];
  if(family==='QUARTERLY'&&!['NIFTY','BANKNIFTY'].includes(symbol))return [];
  const months=family==='QUARTERLY'?[2,5,8,11]:[5,11];
  const result:string[]=[];
  const [startYear,startMonth]=sessionDate.slice(0,7).split('-').map(Number);
  for(let step=0;step<30;step++){
    const monthStartDate=new Date(Date.UTC(startYear,startMonth-1+step,1)).toISOString().slice(0,10);
    const monthNumber=Number(monthStartDate.slice(5,7))-1;
    if(!months.includes(monthNumber))continue;
    const weekday=monthlyWeekday(symbol,monthStartDate);
    if(weekday===null)continue;
    const expiry=previousNseSession(lastWeekdayOfMonth(monthStartDate,weekday));
    if(expiry&&expiry>=sessionDate)result.push(expiry);
  }
  return [...new Set(result)].sort();
}

function weeklyExpiries(sessionDate:string,symbol:string):string[]{
  const result=new Set<string>();
  const monthly=new Set(monthlyExpiries(sessionDate,symbol));
  const end=addDays(sessionDate,55);
  for(let cursor=sessionDate;cursor<=end;cursor=addDays(cursor,1)){
    const weekday=weeklyWeekday(symbol,cursor);
    if(weekday===null||utcWeekday(cursor)!==weekday)continue;
    const finalExpiry=LAST_WEEKLY_EXPIRY[symbol];
    if(finalExpiry&&cursor>finalExpiry)continue;
    const adjusted=previousNseSession(cursor);
    if(adjusted&&adjusted>=sessionDate&&!monthly.has(adjusted))result.add(adjusted);
  }
  return [...result].sort();
}

function monthlyWeekday(symbol:string,month:string):number|null{
  if(symbol==='NIFTY')return month<'2025-09'?4:2; // Thursday, then Tuesday (FAOP/68747).
  if(symbol==='BANKNIFTY'){
    if(month>='2025-09')return 2;
    if(month>='2025-01')return 4;
    if(month>='2024-03')return 3;
    return 4;
  }
  if(symbol==='FINNIFTY'){
    if(month>='2025-09')return 2;
    if(month>='2025-01')return 4;
    return 2;
  }
  if(symbol==='MIDCPNIFTY'){
    if(month>='2025-09')return 2;
    if(month>='2025-01')return 4;
    if(month>='2023-08')return 1;
    // The April 2023 monthly expiry fell on Tuesday the 25th, before the
    // EOD rule change. Newly generated contracts from April 26 used Wednesday.
    if(month.slice(0,7)>'2023-04')return 3;
    return 2;
  }
  return null;
}

function weeklyWeekday(symbol:string,date:string):number|null{
  if(symbol==='NIFTY')return date<'2025-09-01'?4:2;
  if(symbol==='BANKNIFTY'){
    if(date>'2024-11-13')return null;
    return date<'2023-09-06'?4:3;
  }
  if(symbol==='FINNIFTY')return date<='2024-11-19'?2:null;
  if(symbol==='MIDCPNIFTY'){
    if(date>'2024-11-18')return null;
    if(date<'2023-04-26')return 2;
    if(date<='2023-08-16')return 3;
    return 1;
  }
  return null;
}

function previousNseSession(date:string):string|null{
  for(let attempt=0;attempt<8;attempt++){
    const session=getNseTradingSession(date);
    if(!session.calendarVerified)return null;
    if(session.kind==='regular'||session.kind==='special')return date;
    date=addDays(date,-1);
  }
  return null;
}

function lastWeekdayOfMonth(month:string,weekday:number):string{
  const nextMonth=addMonths(month,1);
  let date=addDays(nextMonth,-1);
  while(utcWeekday(date)!==weekday)date=addDays(date,-1);
  return date;
}

function utcWeekday(date:string):number{return new Date(`${date}T00:00:00Z`).getUTCDay();}
function monthStart(date:string):string{return `${date.slice(0,7)}-01`;}
function addDays(date:string,days:number):string{
  return new Date(Date.parse(`${date}T00:00:00Z`)+days*86_400_000).toISOString().slice(0,10);
}
function addMonths(month:string,amount:number):string{
  const [year,monthNumber]=month.slice(0,7).split('-').map(Number);
  return new Date(Date.UTC(year,monthNumber-1+amount,1)).toISOString().slice(0,10);
}
