import admin from 'firebase-admin';
import crypto from 'node:crypto';

const GUESTS = ['Granny','Nanna','Pop','AL','Chris','Greg','Pip','William','Dom','Madeline'];
const STARTING_TOKENS = 30;
let db;

function database(){
  if(db) return db;
  if(!process.env.FIREBASE_SERVICE_ACCOUNT_JSON || !process.env.FIREBASE_DATABASE_URL) throw new Error('Firebase server settings are missing in Netlify.');
  const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
  if(!admin.apps.length) admin.initializeApp({credential:admin.credential.cert(serviceAccount),databaseURL:process.env.FIREBASE_DATABASE_URL});
  db=admin.database();
  return db;
}

const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const json = (statusCode, body, extra={}) => ({statusCode,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store',...extra},body:JSON.stringify(body)});
const bodyOf = event => { try{return JSON.parse(event.body||'{}')}catch{return {}} };
const clean = s => String(s??'').trim();

async function issueSession(kind, name=''){
  const token=crypto.randomBytes(32).toString('hex');
  await database().ref(`sessions/${sha(token)}`).set({kind,name,createdAt:Date.now(),expiresAt:Date.now()+1000*60*60*24*30});
  return token;
}

async function session(event, kind){
  const auth=event.headers?.authorization||event.headers?.Authorization||'';
  const token=auth.startsWith('Bearer ')?auth.slice(7):'';
  if(!token) return null;
  const ref=database().ref(`sessions/${sha(token)}`);
  const snap=await ref.get();
  const value=snap.val();
  if(!value || value.expiresAt<Date.now() || (kind && value.kind!==kind)){
    if(value?.expiresAt<Date.now()) await ref.remove();
    return null;
  }
  return {...value,tokenHash:sha(token)};
}

async function ensureGuests(){
  const ref=database().ref('balances');
  const snap=await ref.get();
  if(!snap.exists()){
    const initial={};
    GUESTS.forEach(n=>initial[n]={tokens:STARTING_TOKENS});
    await ref.set(initial);
  }
}

async function getParticipants(){
  const s=await database().ref('party/participants').get();
  return s.val()||[];
}

async function getBalance(name){
  const s=await database().ref(`balances/${name}/tokens`).get();
  return Number(s.val()??STARTING_TOKENS);
}

async function handler(event){
  const path=(event.path||'').replace(/^\/.netlify\/functions\/api/,'/api').replace(/\/$/,'');
  const method=event.httpMethod;
  const input=bodyOf(event);

  if(method==='OPTIONS') return json(200,{ok:true},{'access-control-allow-origin':'*','access-control-allow-headers':'content-type,authorization','access-control-allow-methods':'GET,POST,OPTIONS'});

  await ensureGuests();

  if(path==='/api/party/state' && method==='GET'){
    const state=(await database().ref('party').get()).val()||{};
    const participants=Array.isArray(state.participants)?state.participants:[];
    const names=Array.isArray(state.remaining)?state.remaining:participants.map(p=>p.name);
    return json(200,{participants,remaining:names.map(n=>participants.find(p=>p.name===n)).filter(Boolean),drawn:Array.isArray(state.drawn)?state.drawn:[]});
  }

  if(path==='/api/party/signin' && method==='POST'){
    const name=clean(input.name), number=clean(input.number);
    if(!GUESTS.includes(name)||!/^\d{1,2}$/.test(number)||Number(number)<1||Number(number)>50) return json(400,{error:'Choose a valid guest name and raffle number.'});
    const ref=database().ref('party/participants');
    const result=await ref.transaction(list=>{
      list=Array.isArray(list)?list:[];
      if(list.some(p=>p.name===name||String(p.number)===number)) return;
      list.push({name,number});
      return list;
    });
    if(!result.committed) return json(409,{error:'That name or raffle number has already been used.'});
    await database().ref(`party/remaining`).transaction(v=>Array.isArray(v)?[...v,name]:[name]);
    return json(200,{ok:true,participants:result.snapshot.val()});
  }

  if(path==='/api/guest/login' && method==='POST'){
    const name=clean(input.name), number=clean(input.number);
    if(!GUESTS.includes(name)) return json(400,{error:'Please choose your name.'});
    const participants=await getParticipants();
    if(!participants.some(p=>p.name===name&&String(p.number)===number)) return json(401,{error:'We could not match that name and raffle number. Check your party sign-in.'});
    const token=await issueSession('guest',name);
    return json(200,{token,name,tokens:await getBalance(name)});
  }

  if(path==='/api/guest/logout' && method==='POST'){
    const s=await session(event,'guest');
    if(s) await database().ref(`sessions/${s.tokenHash}`).remove();
    return json(200,{ok:true});
  }

  if(path==='/api/guest/me' && method==='GET'){
    const s=await session(event,'guest');
    if(!s) return json(401,{error:'Please sign in again.'});
    return json(200,{name:s.name,tokens:await getBalance(s.name)});
  }

  if(path==='/api/guest/play' && method==='POST'){
    const s=await session(event,'guest');
    if(!s) return json(401,{error:'Your session has expired. Please sign in again.'});
    const wager=Number(input.wager);
    if(!Number.isInteger(wager)||wager<1||wager>100000) return json(400,{error:'Enter a whole-number wager of at least 1 token.'});
    const win=crypto.randomInt(0,2)===1;
    const ref=database().ref(`balances/${s.name}/tokens`);
    let newBalance;
    const tx=await ref.transaction(current=>{
      const balance=Number(current??STARTING_TOKENS);
      if(balance<wager)return;
      newBalance=win?balance+wager:balance-wager;
      return newBalance;
    });
    if(!tx.committed) return json(400,{error:'You do not have enough tokens for that wager.'});
    await database().ref('casino/history').push({name:s.name,wager,win,balance:newBalance,at:Date.now()});
    return json(200,{win,wager,tokens:newBalance,message:win?`You won! Your wager earned ${wager} tokens.`:`Unlucky! You lost ${wager} tokens.`});
  }

  if(path==='/api/admin/login' && method==='POST'){
    const expected=process.env.ORGANISER_PASSWORD;
    const supplied=clean(input.password);
    if(!expected || supplied.length!==expected.length || !crypto.timingSafeEqual(Buffer.from(supplied),Buffer.from(expected))) return json(401,{error:'Incorrect organiser password.'});
    return json(200,{token:await issueSession('admin')});
  }

  if(path.startsWith('/api/admin/')){
    const s=await session(event,'admin');
    if(!s) return json(401,{error:'Organiser session expired. Please unlock again.'});

    if(path==='/api/admin/balances' && method==='GET'){
      const snap=await database().ref('balances').get(), data=snap.val()||{};
      return json(200,{balances:GUESTS.map(name=>({name,tokens:Number(data[name]?.tokens??STARTING_TOKENS)}))});
    }

    if(path==='/api/admin/adjust' && method==='POST'){
      const name=clean(input.name), amount=Number(input.amount);
      if(!GUESTS.includes(name)||!Number.isInteger(amount)||amount===0||Math.abs(amount)>100000) return json(400,{error:'Choose a guest and enter a non-zero whole number.'});
      const ref=database().ref(`balances/${name}/tokens`);
      let result;
      const tx=await ref.transaction(v=>{
        const n=Number(v??STARTING_TOKENS)+amount;
        if(n<0)return;
        result=n;
        return n;
      });
      if(!tx.committed)return json(400,{error:'That adjustment would make the balance negative.'});
      return json(200,{name,tokens:result});
    }

    if(path==='/api/admin/draw' && method==='POST'){
      const ref=database().ref('party');
      const snap=await ref.get();
      const state=snap.val()||{};
      const participants=Array.isArray(state.participants)?state.participants:[];
      let remaining=Array.isArray(state.remaining)?state.remaining:participants.map(p=>p.name);
      if(!remaining.length)return json(400,{error:'There are no guests left in the draw.'});
      const idx=crypto.randomInt(remaining.length), name=remaining[idx];
      remaining.splice(idx,1);
      const left=remaining.length;
      const prize=left===2?15:left===1?30:left===0?50:0;
      if(prize) await database().ref(`balances/${name}/tokens`).transaction(v=>Number(v??STARTING_TOKENS)+prize);
      const drawn=Array.isArray(state.drawn)?state.drawn:[];
      drawn.push({name,prize,at:Date.now()});
      await ref.update({remaining,drawn});
      return json(200,{name,prize,remaining,drawn,grandPrize:left===0});
    }

    if(path==='/api/admin/reset-draw' && method==='POST'){
      const participants=await getParticipants();
      await database().ref('party').update({remaining:participants.map(p=>p.name),drawn:[]});
      return json(200,{ok:true});
    }

    if(path==='/api/admin/reset-all' && method==='POST'){
      const updates={};
      GUESTS.forEach(n=>updates[n]={tokens:STARTING_TOKENS});
      await database().ref().update({balances:updates,party:{participants:[],remaining:[],drawn:[]},'casino/history':null});
      return json(200,{ok:true});
    }
  }

  return json(404,{error:'Not found.'});
}

export default async (request) => {
  try {
    const url = new URL(request.url);
    const event = {
      path: url.pathname,
      httpMethod: request.method,
      headers: Object.fromEntries(request.headers.entries()),
      body: ['GET', 'HEAD'].includes(request.method) ? null : await request.text()
    };

    const result = await handler(event);

    return new Response(result.body || '', {
      status: result.statusCode || 200,
      headers: result.headers || {
        'content-type': 'application/json; charset=utf-8'
      }
    });
  } catch (error) {
    console.error('API error:', error.message);
    return new Response(
      JSON.stringify({
        error: 'The server could not complete that request. Check your Netlify settings.'
      }),
      {
        status: 500,
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'cache-control': 'no-store'
        }
      }
    );
  }
};
