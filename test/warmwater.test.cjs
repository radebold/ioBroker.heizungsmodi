const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createServer } = require('node:http');
const { DEFAULT_PROGRAM, parseWindows, eventTitles, dayKey, dateStateKey, classifyDay, buildProgram, parseIsgProgram, sameProgram, holidayFromIcs, IsgProgramClient } = require('../build/warmwater.js');

const cfg = DEFAULT_PROGRAM;
const wed = new Date('2026-12-30T12:00:00+01:00');
const thu = new Date('2026-12-31T12:00:00+01:00');
const fri = new Date('2027-01-01T12:00:00+01:00');
const valuesFor = (p,d)=>p.slice(d*3,d*3+3).map(x=>x.value);

function fixture(program) {
    return 'WARMWASSERPROGRAMM\n' + Array.from({length:7},(_,d)=>{
        const slots=program.slice(d*3,d*3+3);
        const vals=slots.filter(x=>x.value!=='128;128').flatMap(x=>x.value.split(';')).join(',');
        return '<script>$( "#slider'+(300+3*d)+'" ).slider({min: 0,max: 96, values: ['+ vals +'], ids: '+JSON.stringify(slots.map(x=>x.name))+', puffer: ['+vals+'], defaultValue: 128});</script>';
    }).join('\n');
}
function ics(events) {
    return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Test//Calendar//EN', ...events.flatMap((e,i)=>['BEGIN:VEVENT','UID:test'+i,'DTSTAMP:20261101T100000Z','DTSTART;VALUE=DATE:'+e.date,'DTEND;VALUE=DATE:'+e.end,'SUMMARY:'+e.title,'END:VEVENT']), 'END:VCALENDAR',''].join('\r\n');
}

test('standard schedule and 15-minute encoding', ()=>{
    const p = buildProgram(wed,'normal',cfg);
    assert.equal(p.length,21);
    for(let d=0;d<4;d++) assert.deepEqual(valuesFor(p,d),['22;30','64;88','128;128']);
    assert.deepEqual(valuesFor(p,4),['22;30','52;88','128;128']);
    assert.deepEqual(valuesFor(p,5),['28;88','128;128','128;128']);
    assert.deepEqual(valuesFor(p,6),valuesFor(p,5));
    assert.deepEqual(parseWindows('07:00-22:00'),['28;88','128;128','128;128']);
});
test('vacation at home overrides only today; next run restores previous weekday', ()=>{
    const p=buildProgram(wed,'vacation-home',cfg);
    assert.deepEqual(valuesFor(p,2),['28;88','128;128','128;128']);
    assert.deepEqual(valuesFor(p,3),['22;30','64;88','128;128']);
    const next=buildProgram(thu,'vacation-home',cfg);
    assert.deepEqual(valuesFor(next,2),['22;30','64;88','128;128']);
    assert.deepEqual(valuesFor(next,3),['28;88','128;128','128;128']);
    assert(sameProgram(buildProgram(thu,'normal',cfg),buildProgram(wed,'normal',cfg)));
});
test('absence overrides vacation and holiday; holiday overrides Friday',()=>{
    assert.equal(classifyDay(['Urlaub','Urlaub abwesend'],true,cfg),'vacation-away');
    assert.equal(classifyDay(['Urlaub abwesend'],true,cfg),'vacation-away');
    assert.equal(classifyDay(['URLAUB'],false,cfg),'vacation-home');
    assert.equal(classifyDay([],true,cfg),'holiday');
    assert.equal(classifyDay([],false,cfg),'normal');
    assert.deepEqual(valuesFor(buildProgram(fri,'holiday',cfg),4),['28;88','128;128','128;128']);
    assert.deepEqual(valuesFor(buildProgram(fri,'vacation-away',cfg),4),['22;30','52;88','128;128']);
});
test('reject invalid and overlapping time ranges',()=>{
    for(const input of ['', '08:07-22:00', '10:00-08:00', '07:00-12:00,11:00-22:00','25:00-26:00','07:00-12:00,12:00-22:00']) assert.throws(()=>parseWindows(input));
});
test('calendar titles and dates',()=>{
    assert.deepEqual(eventTitles('[{"summary":"Urlaub"},{"title":"Termin"}]'),['Urlaub','Termin']);
    assert.deepEqual(eventTitles('[]'),[]);
    assert.throws(()=>eventTitles('not JSON'));
    assert.throws(()=>eventTitles('{}'));
    assert.throws(()=>eventTitles('[{"unrecognized":true}]'));
    assert.equal(dayKey(new Date('2026-12-31T23:15:00Z')),'2027-01-01');
    assert.equal(dayKey(new Date('2027-06-30T22:15:00Z')),'2027-07-01');
    assert.equal(dateStateKey('01.01.2027'),'2027-01-01');
    assert.equal(dateStateKey('2027-01-01'),'2027-01-01');
});
test('public holiday feed matches only allowed names and Berlin dates',()=>{
    const feed=ics([{date:'20270101',end:'20270102',title:'Neujahr'},
        {date:'20270106',end:'20270107',title:'Heilige Drei Könige (Baden-Württemberg)'},
        {date:'20270308',end:'20270309',title:'Internationaler Frauentag'},
        {date:'20271031',end:'20271101',title:'Reformationstag'}]);
    assert.equal(holidayFromIcs(feed,'2027-01-01',cfg.holidayTitles),true);
    assert.equal(holidayFromIcs(feed,'2027-01-02',cfg.holidayTitles),false);
    assert.equal(holidayFromIcs(feed,'2027-01-06',cfg.holidayTitles),true);
    assert.equal(holidayFromIcs(feed,'2027-03-08',cfg.holidayTitles),false);
    assert.equal(holidayFromIcs(feed,'2027-10-31',cfg.holidayTitles),false);
    assert.throws(()=>holidayFromIcs('<html>error</html>','2027-01-01',cfg.holidayTitles));
});
test('ISG values roundtrip and malformed slider rejection',()=>{
    const p=buildProgram(wed,'vacation-home',cfg), html=fixture(p);
    assert.deepEqual(parseIsgProgram(html),p);
    assert.throws(()=>parseIsgProgram(html.replace('values: [22,30,64,88]','values: [22,30,65,88]')));
    assert.throws(()=>parseIsgProgram(html.replace('val298','val297')));
    assert.throws(()=>parseIsgProgram('login'));
});
test('HTTP client uses actual ISG form and verifies read-back', async(t)=>{
    let program=buildProgram(wed,'normal',cfg), writes=0, reads=0;
    const target=buildProgram(wed,'vacation-home',cfg);
    const server=createServer(async(req,res)=>{
        let body=''; for await(const chunk of req) body+=chunk;
        const params=new URLSearchParams(body);
        assert.equal(req.method,'POST');
        assert.equal(req.headers['content-type'],'application/x-www-form-urlencoded');
        assert.equal(params.get('user'),'test-user');
        assert.equal(params.get('pass'),'test-password');
        if(req.url==='/?s=3,1'){
            reads++; res.setHeader('Set-Cookie','session=test; Path=/');
            res.end(fixture(program));
        } else if(req.url==='/save.php'){
            assert.equal(req.headers.cookie,'session=test');
            writes++; program=JSON.parse(params.get('data'));
            res.end(JSON.stringify({success:true}));
        } else {res.statusCode=404;res.end();}
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>{server.closeAllConnections();server.close();});
    const client=new IsgProgramClient('http://127.0.0.1:'+server.address().port,'test-user','test-password');
    assert.deepEqual(await client.read(),program);
    await client.write(target);
    assert.deepEqual(program,target);
    assert.equal(reads,2);
    assert.equal(writes,1);
});
test('adapter dry-run, calendar validation, persistent backup and idempotent writes', async(t)=>{
    const Module=require('node:module');
    class MockAdapter {
        constructor(options) {
            this.config=options.config;
            this.states=new Map();
            this.log={info(){},error(){}};
        }
        on(){}
        async setObjectNotExistsAsync(){}
        async setStateChangedAsync(id,state){this.states.set(id,state);}
        async getStateAsync(id){return this.states.get(id);}
        async getForeignStateAsync(id){
            if(id.endsWith('.date')) return {ack:true,q:0,val:this.badDate?'2000-01-01':dayKey(new Date())};
            return {ack:true,q:0,val:'[{"summary":"Urlaub"}]',ts:Date.now()};
        }
    }
    const originalLoad=Module._load;
    let factory;
    try {
        Module._load=function(id,...args){return id==='@iobroker/adapter-core'?{Adapter:MockAdapter}:originalLoad.call(this,id,...args);};
        factory=require('../build/main.js');
    } finally { Module._load=originalLoad; }
    let program=buildProgram(new Date(),'normal',cfg);
    const original=JSON.stringify(program);
    let writes=0,reads=0;
    const server=createServer(async(req,res)=>{
        let body=''; for await(const chunk of req) body+=chunk;
        if(req.url==='/?s=3,1'){reads++;res.end(fixture(program));}
        else if(req.url==='/save.php'){
            writes++;program=JSON.parse(new URLSearchParams(body).get('data'));res.end('{"success":true}');
        }else{res.statusCode=404;res.end();}
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>{server.closeAllConnections();server.close();});
    const config={wwEnabled:false,wwDryRun:true,dryRun:false,wwCalendarState:'calendar.0.family.1.events',
        wwHolidayEnabled:false,wwAtHome:'09:00-20:00',wwIsgAddress:'http://127.0.0.1:'+server.address().port};
    const adapter=factory({config});
    await adapter.evaluateWarmwater();
    assert.equal(reads,0);
    config.wwEnabled=true;
    await adapter.evaluateWarmwater();
    assert.equal(writes,0);
    assert.equal(reads,1);
    assert.equal(adapter.states.get('warmwater.status').val,'DRY-RUN: would update');
    config.wwDryRun=false;
    config.dryRun=true;
    await adapter.evaluateWarmwater();
    assert.equal(writes,0);
    config.dryRun=false;
    adapter.badDate=true;
    await adapter.evaluateWarmwater();
    assert.equal(writes,0);
    assert.equal(adapter.states.get('warmwater.status').val,'error');
    adapter.badDate=false;
    await adapter.evaluateWarmwater();
    assert.equal(writes,1);
    assert.equal(adapter.states.get('warmwater.originalProgram').val,original);
    assert.equal(adapter.states.get('warmwater.status').val,'updated and verified');
    await adapter.evaluateWarmwater();
    assert.equal(writes,1);
    assert.equal(adapter.states.get('warmwater.status').val,'already set');
});
