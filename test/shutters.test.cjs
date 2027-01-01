const {test}=require('node:test');const assert=require('node:assert/strict');
const {requestedTimes,makePlan,readFields,validateJournal,fieldKeys,GROUPS}=require('../build/shutters.js');
const {berlinMidnight,shiftDay}=require('../build/warmwater.js');
const date='2027-01-04',instance='shuttercontrol.0';
const all=(title,d=date,end=shiftDay(d,1))=>({title,start:berlinMidnight(d),end:berlinMidnight(end),allDay:true});
const rules=[{enabled:true,titles:'Kind A krank;Kind B krank',weekdaysOnly:true,children:'10:00'},{enabled:true,titles:'Erwachsener A krank;Erwachsener B krank',weekdaysOnly:true,sleep:'10:00'},{enabled:true,titles:'Ausschlafen',living:'12:00',sleep:'12:00',children:'12:00'}];
const cfg={shuttersRules:rules,shuttersNewYear:true};
function baseline(){const x={};for(const g of GROUPS){for(const k of fieldKeys(g))x[k]=k.startsWith('WE')||k.endsWith('Max')?'10:00':'07:30';}return readFields(x);}
test('exact title, independent groups, case insensitive, multi-day, weekday',()=>{
 assert.deepEqual(requestedTimes([all('KIND A krank','2027-01-03','2027-01-06'),all('Erwachsener B krank')],date,cfg,'',{}),{Children:'10:00',Sleep:'10:00'});
 assert.deepEqual(requestedTimes([all('Kind A krank gewesen')],date,cfg,'',{}),{});
 assert.deepEqual(requestedTimes([all('Kind A krank','2027-01-02')],'2027-01-02',cfg,'',{}),{});
});
test('New Year without calendar and latest manual/calendar time',()=>{
 assert.deepEqual(requestedTimes([],'2027-01-01',cfg,'',{}),{Living:'12:00',Sleep:'12:00',Children:'12:00'});
 assert.deepEqual(requestedTimes([all('Ausschlafen')],date,cfg,date,{Sleep:'13:00',Living:'11:00'}),{Living:'12:00',Sleep:'13:00',Children:'12:00'});
 assert.throws(()=>requestedTimes([],date,cfg,date,{Sleep:'17:00'}));
});
test('no afternoon-only calendar exception',()=>{
 const later={title:'Kind A krank',start:Date.parse('2027-01-04T12:00:00+01:00'),end:Date.parse('2027-01-04T15:00:00+01:00'),allDay:false};
 assert.deepEqual(requestedTimes([later],date,cfg,'',{}),{});
});
test('patch only affected opening times and restore original next day',()=>{
 const b=baseline();const p=makePlan(instance,date,360,b,{Children:'10:00',Sleep:'12:00'});
 assert.deepEqual(p.patch,{W_shutterUpSleepMin:'12:00',W_shutterUpSleepMax:'12:00',WE_shutterUpSleepMin:'12:00',WE_shutterUpSleepMax:'12:00',W_shutterUpChildrenMin:'10:00'});
 const restored=makePlan(instance,shiftDay(date,1),60,p.effective,{},p.final);
 assert.deepEqual(restored.effective,b);assert.equal(restored.final,undefined);
});
test('never shorten later baseline or an already applied same-day delay',()=>{
 const b=baseline();b.W_shutterUpSleepMin='11:00';b.W_shutterUpSleepMax='13:00';
 const first=makePlan(instance,date,360,b,{Sleep:'10:00'});assert.equal(first.effective.W_shutterUpSleepMin,'11:00');assert.equal(first.effective.W_shutterUpSleepMax,'13:00');
 const second=makePlan(instance,date,360,b,{Sleep:'12:00'});const retained=makePlan(instance,date,420,second.effective,{},second.final);assert.deepEqual(retained.patch,{});assert.equal(retained.effective.W_shutterUpSleepMin,'12:00');
});
test('no late exception; conflict protection; write-ahead backup recovery',()=>{
 const b=baseline();const late=makePlan(instance,date,500,b,{Sleep:'12:00'});assert.deepEqual(late.patch,{});assert.deepEqual(late.skipped,['Sleep']);
 const p=makePlan(instance,date,360,b,{Sleep:'12:00'});const read=validateJournal(JSON.stringify(p.next),instance);assert.deepEqual(makePlan(instance,date,360,b,{Sleep:'12:00'},read).patch,p.patch);
 const conflict={...p.effective,W_shutterUpSleepMin:'11:30'};assert.throws(()=>makePlan(instance,date,360,conflict,{},p.final),/externally/);
 assert.throws(()=>validateJournal(JSON.stringify(p.next),'shuttercontrol.1'));
 assert.deepEqual(makePlan(instance,date,360,p.effective,{},p.final,false,false,true).effective,b);
});

test('adapter dry-run, active alarm guard, idempotent application and next-day restoration',async()=>{
 const Module=require('node:module');const originalLoad=Module._load;
 let factory;
 try {
  Module._load=function(name,...args){if(name==='@iobroker/adapter-core')return {Adapter:class {constructor(){this.log={warn(){},info(){},debug(){},error(){}};}on(){}}};return originalLoad.call(this,name,...args)};
  factory=require('../build/main.js');
 } finally {Module._load=originalLoad;}
 const RealDate=Date;let now=Date.parse('2027-01-01T04:00:00+01:00');
 global.Date=class extends RealDate{constructor(...a){super(...(a.length?a:[now]));}static now(){return now;}};
 try {
  const a=factory();const config={...require('../io-package.json').native,shuttersEnabled:true,dryRun:false,shuttersDryRun:true};a.config=config;a.readFamilyEvents=async()=>[];
  const states={};const sc={alarmFrost:'frost',satIsWeek:false,...baseline()};let writes=0;let frost=false;
  a.setObjectNotExistsAsync=async()=>{};a.setStateChangedAsync=async(id,state)=>{states[id]=state.val};a.getStateAsync=async(id)=>({val:states[id]});
  a.getForeignObjectAsync=async()=>({type:'instance',common:{enabled:true,version:'3.0.2'},native:{...sc},protectedNative:[],encryptedNative:[]});
  a.getForeignStateAsync=async(id)=>({val:id==='frost'?frost:true,ack:true,q:0});
  a.extendForeignObjectAsync=async(id,patch)=>{assert.equal(id,'system.adapter.shuttercontrol.0');assert(states['shutters.backup']);assert.deepEqual(Object.keys(patch),['native']);writes++;Object.assign(sc,patch.native)};
  await a.evaluateShutters();assert.equal(writes,0);assert.match(states['shutters.status'],/DRY-RUN: 12/);
  config.shuttersDryRun=false;frost=true;await a.evaluateShutters();assert.equal(writes,0);assert.match(states['shutters.lastError'],/alarm active/);
  frost=false;await a.evaluateShutters();assert.equal(writes,1);assert.equal(sc.WE_shutterUpLivingMin,'12:00');assert(states['shutters.backup']);
  await a.evaluateShutters();assert.equal(writes,1);
  now=RealDate.parse('2027-01-02T00:15:00+01:00');await a.evaluateShutters();assert.equal(writes,2);assert.equal(sc.WE_shutterUpLivingMin,'10:00');assert.equal(states['shutters.backup'],'');
 }finally{global.Date=RealDate;}
});
