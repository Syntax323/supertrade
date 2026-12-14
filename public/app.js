/* Platform adapter: window.platform is set by the Electron preload (desktop) or src/platform/web.js (browser) before this file loads. */
const PLAT=window.platform||{};
const KEYS0={id:'',secret:''};
const TRADE='https://paper-api.alpaca.markets/v2',DATA='https://data.alpaca.markets/v2';
const $=s=>document.querySelector(s);
/* ---------- Accounts: ledgers (no trading), paper trading, live trading ---------- */
const ACCT_TYPES=[['ledger','Ledgers','no trading built in'],['paper','Paper trading','Alpaca paper accounts'],['live','Live trading','real money']];
const ledKeys=id=>id==='main'?{l:'sm.led',c:'sm.cash0'}:{l:'sm.led.'+id,c:'sm.cash0.'+id};
const slotKeys=id=>(PLAT.keys&&PLAT.keys.getSlot?PLAT.keys.getSlot(id):store.get('sm.alpaca.'+id,null))||null;
const saveLedger=()=>{const k=ledKeys(S.acctId);store.set(k.l,S.led);store.set(k.c,S.cash0)};
const store=PLAT.store||{get(k,d){try{const v=localStorage.getItem(k);return v?JSON.parse(v):d}catch(e){return d}},set(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}};
const S={keys:(PLAT.keys?PLAT.keys.get():store.get('sm.alpaca',KEYS0))||KEYS0,acct:null,pos:[],orders:[],series:{},assets:null,sel:null,range:'6M',view:[],hover:-1,mode:'ledger',led:store.get('sm.led',[]),cash0:store.get('sm.cash0',100000),acctId:'main',acctKeys:null,accts:[],ctype:store.get('sm.ctype','line')};
const RANGES={'1D':1,'5D':5,'1M':30,'3M':91,'6M':182,'1Y':365,'5Y':1826,'Max':1e5};
const usd=n=>n==null||isNaN(n)?'—':n.toLocaleString('en-US',{style:'currency',currency:'USD'});
const pc=n=>n==null||isNaN(n)?'—':(n>0?'+':'')+n.toFixed(2)+'%';
const sg=n=>n==null||isNaN(n)?'—':(n>0?'+':n<0?'−':'')+usd(Math.abs(n));
const cls=n=>n>0?'up':n<0?'dn':'mu';
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const status=m=>$('#status').textContent=m||'';

/* ---------- Alpaca ---------- */
const REQS=[];
async function req(base,path,opt={}){REQS.push(Date.now());
  // account-specific calls use the active paper account's own keys; everything else (prices, assets, calendar) uses the main keys
  const K=base===TRADE&&S.acctKeys&&/^\/(account|positions|orders)/.test(path)?S.acctKeys:S.keys;
  let r;
  try{
    r=await fetch(base+path,{method:opt.method||'GET',
      headers:{'APCA-API-KEY-ID':K.id,'APCA-API-SECRET-KEY':K.secret,...(opt.body?{'Content-Type':'application/json'}:{})},
      body:opt.body?JSON.stringify(opt.body):undefined});
  }catch(e){throw new Error('Couldn’t reach Alpaca. Check your connection.')}
  if(r.status===204)return null;
  const j=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(j.message||'Alpaca error '+r.status);
  return j;
}
async function refresh(){
  if(S.mode==='ledger')return refreshLedger();
  try{
    const [a,p,o]=await Promise.all([req(TRADE,'/account'),req(TRADE,'/positions'),req(TRADE,'/orders?status=all&limit=100&direction=desc')]);
    if(S.mode!=='alpaca')return;S.acct=a;S.pos=p;S.orders=o;updatePV();
    render();if(S.view.length)draw();
  }catch(e){status(e.message)}
}

/* ---------- Rendering ---------- */
function render(){
  const a=S.acct;
  if(a){
    const eq=+a.equity,ce=a.close_equity!=null?+a.close_equity:eq,d=ce-(+a.last_equity),dp=+a.last_equity?d/+a.last_equity*100:0,xd=eq-ce;
    $('#pv').innerHTML=usd(eq)+(Math.abs(xd)>=.005?' <small class="mu" style="font-size:12px" title="Portfolio value at the regular-session close">Close '+usd(ce)+'</small>':'');
    $('#pd').innerHTML=`<span class="${cls(d)}">${pc(dp)}</span><small class="${cls(d)}">${sg(d)}</small>`+(Math.abs(xd)>=.005?`<small class="${cls(xd)}" style="margin-left:10px" title="Move since the regular-session close">${S.mkt&&S.mkt.s==='pre'?'Pre-market':'After hours'} ${pc(ce?xd/ce*100:0)}</small>`:'');
  }
  const P=S.pos,sum=k=>P.reduce((t,p)=>t+(+p[k]||0),0);
  const mv=sum('market_value'),cost=sum('cost_basis'),pl=sum('unrealized_pl'),dayPl=sum('unrealized_intraday_pl');
  const card=(l,v,s,k)=>`<div class="panel card"><div class="l">${l}</div><div class="v num ${k||''}">${v}</div><div class="s num ${k||'mu'}">${s||''}</div></div>`;
  $('#cards').innerHTML=
    card('Positions value',usd(mv),P.length+' position'+(P.length===1?'':'s'))+
    card('Cost basis',usd(cost))+
    card('Unrealized P/L',sg(pl),pc(cost?pl/Math.abs(cost)*100:0),cls(pl))+
    card('Today’s P/L',sg(dayPl),'on positions',cls(dayPl))+
    card('Cash',a?usd(+a.cash):'—','',a&&+a.cash<0?'dn':'');
  const tot=P.reduce((t,p)=>t+Math.abs(+p.market_value),0);
  const head='<thead><tr>'+COLS.map(([t,k])=>'<th data-k="'+k+'" title="Sort by '+t+'">'+t+(S.psort.k===k?(S.psort.dir>0?' ▲':' ▼'):'')+'</th>').join('')+'</tr></thead>';
  const body=[...P].sort(cmpP).map(p=>{
    const ch=+p.change_today*100,tp=+p.unrealized_pl,tpp=+p.unrealized_plpc*100,dp=+p.unrealized_intraday_pl;
    return `<tr class="row" data-sym="${esc(p.symbol)}"><td><b>${esc(p.symbol)}</b>${+p.qty<0?' <small class="dn">short</small>':''} <a class="colink" data-co="${esc(p.symbol)}" title="Company: financials, analysis and news">ⓘ</a></td><td class="num">${+(+p.qty).toFixed(4)}</td>
    <td class="num">${usd(+p.avg_entry_price)}</td><td class="num">${usd(+p.current_price)}${p.ext_pct!=null?`<div class="mu" style="font-size:11px;white-space:nowrap">Close ${usd(+p.close_price)} · <span class="${cls(p.ext_pct)}">${pc(p.ext_pct)}</span></div>`:''}</td>
    <td class="num ${cls(ch)}">${pc(ch)}</td><td class="num ${cls(dp)}">${sg(dp)}</td>
    <td class="num">${usd(+p.market_value)}</td><td class="num ${cls(tp)}">${sg(tp)}</td><td class="num ${cls(tpp)}">${pc(tpp)}</td>
    <td class="num">${tot?(Math.abs(+p.market_value)/tot*100).toFixed(1)+'%':'—'}</td></tr>`}).join('');
  $('#pos').innerHTML=P.length?head+'<tbody>'+body+'</tbody>':'<tbody><tr><td class="empty">'+(S.mode==='ledger'?'No positions yet. Add your trades below.':'No open positions. Press T or use the Trade button to place an order.')+'</td></tr></tbody>';
  const open=['new','accepted','partially_filled','pending_new','pending_cancel','pending_replace','held'];
  $('#ords').innerHTML=S.orders.length?'<thead><tr><th>'+(S.mode==='ledger'?'Date':'Submitted')+'</th><th>Symbol</th><th>Side</th><th>Shares</th><th>Type</th><th>Status</th><th>Fill price</th><th>Total</th><th></th></tr></thead><tbody>'+
    S.orders.filter(txMatch).map(o=>{const fq=+o.filled_qty,fp=+o.filled_avg_price;
      return `<tr><td>${o.ledger?o.date:new Date(o.submitted_at).toLocaleString([], {dateStyle:'medium',timeStyle:'short'})}</td><td><b>${esc(o.symbol)}</b></td>
      <td class="${o.side==='buy'||o.side==='cover'||o.side==='deposit'||o.side==='dividend'?'up':o.side==='split'?'mu':'dn'}">${o.side}</td><td class="num">${o.ev?o.qtyTxt:+(+(o.qty||fq)).toFixed(4)}</td><td>${o.type}${o.limit_price?' @ '+usd(+o.limit_price):''}</td>
      <td class="${o.status==='filled'?'':'mu'}">${o.status.replace(/_/g,' ')}</td><td class="num">${fq?usd(fp):'—'}</td><td class="num">${o.ev?o.totTxt:fq?usd(fq*fp):'—'}</td>
      <td>${o.ledger?`<button class="x" data-del="${o.id}" title="Delete trade" aria-label="Delete trade">✕</button>`:open.includes(o.status)?`<button class="x" data-cancel="${o.id}" title="Cancel order" aria-label="Cancel order">✕</button>`:''}</td></tr>`}).join('')+'</tbody>':
    '<tbody><tr><td class="empty">No transactions yet.</td></tr></tbody>';
  renderSide();drawPie();renderHeat();txInfo();
}
$('#refresh').onclick=refresh;
$('#pos').onclick=e=>{
  const co=e.target.closest('[data-co]');if(co){openCompany(co.dataset.co);return}
  const th=e.target.closest('th[data-k]');
  if(th){const k=th.dataset.k;S.psort=S.psort.k===k?{k,dir:-S.psort.dir}:{k,dir:k==='symbol'?1:-1};store.set('sm.psort',S.psort);render();return}
  const r=e.target.closest('tr.row');if(r){showTab('charts');pick(r.dataset.sym)}
};
$('#ords').onclick=async e=>{
  const del=e.target.dataset.del;
  if(del){
    const rest=S.led.filter(t=>t.id!=del),bad=sellCheck(rest);
    if(bad){status('Can’t delete that: it would leave '+bad+' with a sale, short or cover that doesn’t match its position.');return}
    S.led=rest;saveLedger();refresh();return;
  }
  const id=e.target.dataset.cancel;if(!id)return;
  try{await req(TRADE,'/orders/'+id,{method:'DELETE'});await refresh()}catch(err){status(err.message)}
};

/* ---------- Orders ---------- */
const form=$('#orderform');
form.type.onchange=()=>{form.limit.disabled=form.type.value!=='Limit';form.limit.required=!form.limit.disabled};
form.onsubmit=async e=>{
  e.preventDefault();const f=form,err=$('#orderr');err.textContent='';err.className='';
  const sym=f.symbol.value.trim().toUpperCase(),qty=+f.qty.value,lim=+f.limit.value;
  if(S.mode==='ledger'){
    const fail=m=>{err.className='dn';err.textContent=m};
    const kind=f.side.value,amt=+f.amount.value;
    if(kind==='Deposit'||kind==='Withdrawal'||kind==='Dividend'){
      if(!(amt>0))return fail('Enter an amount above 0.');
      const t={id:Date.now(),date:f.date.value,ts:f.date.value+' 12:00:00',symbol:'',ex:'',side:kind==='Withdrawal'?'withdraw':kind.toLowerCase(),amount:amt};
      if(kind==='Dividend'){
        let a;try{a=await req(TRADE,'/assets/'+encodeURIComponent(sym))}catch(ex){return fail(ex.message)}
        t.symbol=sym;t.ex=EXMAP[a.exchange]||a.exchange||'';
      }
      S.led.push(t);saveLedger();
      err.className='up';err.textContent=kind+' added.';f.amount.value='';if(kind==='Dividend')f.symbol.value='';
      refresh();return;
    }
    if(!(qty>0))return fail('Enter a share count above 0.');
    let ast;try{ast=await req(TRADE,'/assets/'+encodeURIComponent(sym))}catch(ex){return fail(ex.message)}
    const t={id:Date.now(),date:f.date.value,symbol:sym,side:f.side.value.toLowerCase(),shares:qty,price:+f.price.value,fee:+f.fee.value||0,ts:f.date.value+' 12:00:00',ex:EXMAP[ast.exchange]||ast.exchange||''};
    const bad=sellCheck([...S.led,t]);
    if(bad)return fail('That doesn’t match your position ('+bad+'). Sell needs shares you own, Cover needs an open short, and Short can’t be added while you hold shares long.');
    S.led.push(t);saveLedger();
    err.className='up';err.textContent='Trade added.';
    f.symbol.value=f.qty.value=f.price.value='';f.fee.value=0;
    refresh();return;
  }
  const o={symbol:sym,qty:String(qty),side:f.side.value.toLowerCase(),type:f.type.value.toLowerCase(),time_in_force:f.tif.value};
  if(o.type==='limit')o.limit_price=String(lim);
  const sum=`${f.side.value} ${qty} ${sym} (${o.type}${o.type==='limit'?' @ '+usd(lim):''}, ${f.tif.value.toUpperCase()}) on the paper account?`;
  if(!confirm(sum))return;
  try{
    await req(TRADE,'/orders',{method:'POST',body:o});
    err.className='up';err.textContent='Order submitted.';f.reset();form.limit.disabled=true;
    setTimeout(refresh,800);
  }catch(ex){err.className='dn';err.textContent=ex.message}
};

/* ---------- Tabs and layouts ---------- */
const TABS=['holdings','charts','heatmap','news','screener','cal'],PAGES=[...TABS,'docs','learn'];
const KIND={
  holdings:{n:'Holdings',d:'Positions, value and transactions',i:'<path d="M3 7.5h14V16H3zM7 7.5V5.5h6v2M3 11h14"/>'},
  charts:{n:'Charts',d:'Live charts and drawing tools',i:'<path d="M6 3v3M6 14v3M4 6h4v8H4zM14 3v5M14 12v5M12 8h4v4h-4z"/>'},
  heatmap:{n:'Heatmap',d:'Your holdings or the market by size and move',i:'<rect x="3" y="3" width="8" height="8"/><rect x="11" y="3" width="6" height="5"/><rect x="11" y="8" width="6" height="9"/><rect x="3" y="11" width="8" height="6"/>'},
  news:{n:'News',d:'Headlines for the market or your symbols',i:'<rect x="4" y="3.5" width="12" height="13"/><path d="M7 7h6M7 10h6M7 13h3"/>'},
  screener:{n:'Screener',d:'Filter stocks by move, price, sector, size',i:'<path d="M3 4h14l-5.5 6.5V16l-3-1.5v-4z"/>'},
  cal:{n:'Calendar',d:'Earnings, dividends, splits and IPOs',i:'<rect x="3.5" y="4.5" width="13" height="12" rx="1.5"/><path d="M3.5 8.5h13M7 3v3M13 3v3"/>'},
  docs:{n:'Docs',d:'How every part of the app works',i:'<path d="M5 3h7l3 3v11H5zM12 3v3h3M7.5 10h5M7.5 13h5"/>'},
  learn:{n:'Learn',d:'Plain-language guide to investing terms',i:'<path d="M2.5 7.5L10 4l7.5 3.5L10 11zM5.5 9.5v3.5c0 1 2 2 4.5 2s4.5-1 4.5-2V9.5"/>'},
  co:{n:'Company',d:'Financials, analysis and news for one company',i:'<path d="M4 17V6l6-3 6 3v11M8 17v-4h4v4M7.5 8.5h1M11.5 8.5h1M7.5 11h1M11.5 11h1"/>'},
  new:{n:'New tab',d:'',i:'<path d="M10 4v12M4 10h12"/>'}
};
const kico=k=>'<svg class="ico" viewBox="0 0 20 20" aria-hidden="true">'+KIND[k].i+'</svg>';
const LAYK='sm.layouts';
const newTid=()=>'t'+Math.random().toString(36).slice(2,9);
const layDefault=()=>({id:'default',name:'Default',tabs:TABS.map(kind=>({kind})),active:0,split:{on:false,tab2:'charts'}});
function layLoad(){
  let L=store.get(LAYK,null);
  if(!L||!Array.isArray(L.list)||!L.list.length){
    const d=layDefault(),sp=store.get('sm.split',{});
    d.split={on:!!sp.on,tab2:TABS.includes(sp.tab2)?sp.tab2:'charts'};
    L={cur:'default',list:[d]};
  }
  if(!L.list.some(x=>x.id===L.cur))L.cur=L.list[0].id;
  if(!store.get('sm.migCal',false)){
    const d=L.list.find(x=>x.id==='default');
    if(d&&!d.tabs.some(t=>t.kind==='cal')){const i=d.tabs.findIndex(t=>t.kind==='screener');d.tabs.splice(i<0?d.tabs.length:i+1,0,{kind:'cal'})}
    store.set('sm.migCal',true);store.set(LAYK,L);
  }
  return L;
}
S.lay=layLoad();S.tabs=[];S.tid='';S.split=false;S.tab2='charts';S.nwq='';
function curTab(){return S.tabs.find(t=>t.id===S.tid)||S.tabs[0]}
function layFixSplit(){
  const ak=curTab().kind,ks=[...new Set(S.tabs.map(t=>t.kind))].filter(k=>k!==ak);
  if(!ks.length){S.split=false;return}
  if(!ks.includes(S.tab2))S.tab2=ks[0];
}
function layApplyRec(rec){
  let tabs=(rec.tabs||[]).filter(t=>t&&KIND[t.kind]).map(t=>({id:newTid(),kind:t.kind,sym:t.sym}));
  if(!tabs.length)tabs=[{id:newTid(),kind:'new'}];
  S.tabs=tabs;S.tid=tabs[Math.min(Math.max(+rec.active||0,0),tabs.length-1)].id;
  const sp=rec.split||{};S.split=!!sp.on;S.tab2=sp.tab2||'charts';
  S.tab=curTab().kind;layFixSplit();
}
{const m=/tab=([a-z]+)/.exec(location.hash);
 if(m&&TABS.includes(m[1])){S.popup=true;layApplyRec({tabs:[{kind:m[1]}],active:0,split:{on:false}})}
 else layApplyRec(S.lay.list.find(x=>x.id===S.lay.cur))}
function saveLay(){
  if(S.popup)return;
  const r=S.lay.list.find(x=>x.id===S.lay.cur);if(!r)return;
  r.tabs=S.tabs.map(t=>t.sym?{kind:t.kind,sym:t.sym}:{kind:t.kind});
  r.active=Math.max(0,S.tabs.findIndex(t=>t.id===S.tid));
  r.split={on:!!S.split,tab2:S.tab2};
  store.set(LAYK,S.lay);
}
const saveSplit=saveLay;
function tabLabel(t){
  if(t.kind==='charts'){
    const live=t.id===S.tid||(S.split&&S.tab2==='charts'&&t===S.tabs.find(x=>x.kind==='charts')),sym=live?S.sel:t.sym;
    if(live&&S.multi)return 'Charts · multi';
    const q=S.tq;
    if(live&&sym&&q&&q.sym===sym&&q.px!=null&&isFinite(q.pct))return '<b>'+esc(sym)+'</b> <span class="tp num '+cls(q.pct)+'">'+(q.pct>=0?'▲':'▼')+' '+q.px.toFixed(2)+' '+pc(q.pct)+'</span>';
    return sym?'<b>'+esc(sym)+'</b>':'Charts';
  }
  if(t.kind==='co')return t.sym?'<b>'+esc(t.sym)+'</b> <span class="mu">Company</span>':'Company';
  return esc(KIND[t.kind].n);
}
function renderTabs(){
  const right=S.split?S.tab2:null;
  $('#tabstrip').style.setProperty('--n',S.tabs.length);
  $('#tabstrip').innerHTML=S.tabs.map(t=>'<div class="tab'+(t.id===S.tid?' on':'')+(t.kind===right&&t.id!==S.tid&&S.tabs.find(x=>x.kind===right)===t?' on2':'')+'" role="tab" draggable="true" data-id="'+t.id+'" aria-selected="'+(t.id===S.tid)+'" title="'+esc(KIND[t.kind].n+(t.sym?': '+t.sym:''))+'"><span class="tt">'+tabLabel(t)+'</span><button class="tx" aria-label="Close tab" title="Close tab">✕</button></div>').join('');
}
let tabT=0;
function updTabTitles(){
  if(tabT)return;
  tabT=setTimeout(()=>{tabT=0;S.tabs.forEach(t=>{if(t.kind!=='charts')return;const e=document.querySelector('.tab[data-id="'+t.id+'"] .tt');if(e)e.innerHTML=tabLabel(t)})},400);
}
function layoutTabs(){
  const ct=curTab();S.tab=ct.kind;layFixSplit();
  const right=S.split?S.tab2:null;
  document.querySelectorAll('.pane').forEach(t=>{const id=t.id.slice(2);t.classList.toggle('on',id===S.tab||id===right);t.style.order=id===right?3:1});
  $('main').classList.toggle('split',!!S.split);
  $('#splitbtn').classList.toggle('active',!!S.split);
  const sel=$('#splitsel');sel.hidden=!S.split;
  if(S.split){sel.innerHTML=[...new Set(S.tabs.map(t=>t.kind))].filter(k=>k!==S.tab).map(k=>'<option value="'+k+'">'+KIND[k].n+'</option>').join('');sel.value=S.tab2}
  renderTabs();
  if(S.tab==='new'||right==='new')renderNew();
  if(S.tab==='co'||right==='co')coShow();
  requestAnimationFrame(()=>{draw();drawPV();drawPie();renderHeat();drawMulti();newsOn();scOn()});
  if(S.tab==='cal'||right==='cal')calShow();
  frameOn();
  if(ct.kind==='charts'&&ct.sym&&ct.sym!==S.sel&&typeof pick==='function')pick(ct.sym);
}
function activateTab(id){
  const t=S.tabs.find(x=>x.id===id);if(!t)return;
  if(S.split&&S.tab2===t.kind&&t.kind!==curTab().kind)S.tab2=curTab().kind;
  S.tid=id;saveLay();layoutTabs();
}
function closeTab(id){
  const i=S.tabs.findIndex(t=>t.id===id);if(i<0)return;
  const was=id===S.tid;
  S.tabs.splice(i,1);
  if(!S.tabs.length)S.tabs.push({id:newTid(),kind:'new'});
  if(was)S.tid=S.tabs[Math.min(i,S.tabs.length-1)].id;
  saveLay();layoutTabs();
}
function newTab(){const t={id:newTid(),kind:'new'};S.tabs.push(t);S.tid=t.id;saveLay();layoutTabs()}
function showTab(kind,explicit){
  let t=S.tabs.find(x=>x.kind===kind);
  if(!t){t={id:newTid(),kind};S.tabs.push(t)}
  if(S.split&&S.tab2===kind){if(!explicit){layoutTabs();return}S.tab2=curTab().kind}
  S.tid=t.id;saveLay();layoutTabs();
}
function newTabTarget(){
  const c=curTab();if(c.kind==='new')return c;
  if(S.split&&S.tab2==='new')return S.tabs.find(t=>t.kind==='new')||null;
  return null;
}
function openFromNew(kind){
  const tg=newTabTarget();
  if(!tg){showTab(kind,true);return}
  tg.kind=kind;delete tg.sym;
  if(kind==='charts'&&S.sel)tg.sym=S.sel;
  saveLay();layoutTabs();
}
function openCompany(sym){
  sym=String(sym||'').trim().toUpperCase();
  if(!/^[A-Z][A-Z.\-]{0,9}$/.test(sym)){status('Enter a symbol, e.g. NVDA.');return}
  const ex=S.tabs.find(t=>t.kind==='co'&&t.sym===sym);
  if(ex){activateTab(ex.id);return}
  const tg=newTabTarget();
  if(tg){tg.kind='co';tg.sym=sym}
  else{const t={id:newTid(),kind:'co',sym};S.tabs.push(t);S.tid=t.id}
  saveLay();layoutTabs();
}
{
  const strip=$('#tabstrip');let dragId=null;
  strip.addEventListener('click',e=>{
    const tb=e.target.closest('.tab');if(!tb)return;
    if(e.target.closest('.tx')){closeTab(tb.dataset.id);return}
    activateTab(tb.dataset.id);
  });
  strip.addEventListener('auxclick',e=>{if(e.button!==1)return;const tb=e.target.closest('.tab');if(tb){e.preventDefault();closeTab(tb.dataset.id)}});
  strip.addEventListener('dragstart',e=>{const tb=e.target.closest('.tab');if(!tb)return;dragId=tb.dataset.id;tb.classList.add('dragging');try{e.dataTransfer.setData('text/plain',dragId);e.dataTransfer.effectAllowed='move'}catch(_){}});
  strip.addEventListener('dragover',e=>{if(!dragId)return;e.preventDefault();const tb=e.target.closest('.tab');strip.querySelectorAll('.dragover').forEach(x=>x.classList.remove('dragover'));if(tb&&tb.dataset.id!==dragId)tb.classList.add('dragover')});
  strip.addEventListener('drop',e=>{
    if(!dragId)return;e.preventDefault();
    const tb=e.target.closest('.tab'),from=S.tabs.findIndex(t=>t.id===dragId);
    if(tb&&from>=0){const to=S.tabs.findIndex(t=>t.id===tb.dataset.id);if(to>=0&&to!==from){const [m]=S.tabs.splice(from,1);S.tabs.splice(to,0,m);saveLay()}}
    dragId=null;renderTabs();
  });
  strip.addEventListener('dragend',()=>{dragId=null;renderTabs()});
  $('#tabnew').onclick=newTab;
}
$('#splitbtn').onclick=()=>{
  if(S.split)S.split=false;
  else{
    const ak=curTab().kind;
    if(!S.tabs.some(t=>t.kind!==ak))S.tabs.push({id:newTid(),kind:'new'});
    S.split=true;layFixSplit();
  }
  saveLay();layoutTabs();
};
$('#splitsel').onchange=e=>{S.tab2=e.target.value;saveLay();layoutTabs()};

/* layouts: saved sets of tabs you can switch between. Changes are saved into the current layout as you go. */
function askName(title,init){
  return new Promise(res=>{
    const d=$('#namedlg'),inp=$('#nameinp');let done=false;
    $('#nametitle').textContent=title;inp.value=init||'';
    const fin=v=>{if(done)return;done=true;try{d.close()}catch(_){}res(v)};
    $('#nameform').onsubmit=e=>{e.preventDefault();fin(inp.value.trim()||null)};
    $('#namecancel').onclick=()=>fin(null);
    d.onclose=()=>fin(null);
    d.showModal();inp.focus();inp.select();
  });
}
const layRec=id=>S.lay.list.find(x=>x.id===id);
function layApply(id){
  const r=layRec(id);if(!r)return;
  saveLay();S.lay.cur=id;layApplyRec(r);store.set(LAYK,S.lay);layoutTabs();
}
async function layCreate(){
  const n=await askName('New layout name','Layout '+(S.lay.list.length+1));if(!n)return;
  const r={id:newTid(),name:n,tabs:[{kind:'new'}],active:0,split:{on:false,tab2:'charts'}};
  saveLay();S.lay.list.push(r);S.lay.cur=r.id;layApplyRec(r);store.set(LAYK,S.lay);layoutTabs();
}
async function laySaveAs(){
  const n=await askName('Save current tabs as a new layout','Layout '+(S.lay.list.length+1));if(!n)return;
  const r={id:newTid(),name:n,tabs:[],active:0,split:{on:false,tab2:'charts'}};
  S.lay.list.push(r);S.lay.cur=r.id;saveLay();layoutTabs();
}
async function layRename(id){
  const r=layRec(id||S.lay.cur);if(!r)return;
  const n=await askName('Rename layout',r.name);if(!n)return;
  r.name=n;store.set(LAYK,S.lay);layoutTabs();
}
function layDelete(id){
  id=id||S.lay.cur;
  if(S.lay.list.length<2){status('Keep at least one layout.');return}
  const i=S.lay.list.findIndex(x=>x.id===id);if(i<0)return;
  S.lay.list.splice(i,1);
  if(S.lay.cur===id){S.lay.cur=S.lay.list[Math.max(0,i-1)].id;layApplyRec(layRec(S.lay.cur))}
  store.set(LAYK,S.lay);layoutTabs();
}
function layDup(id){
  const r=layRec(id);if(!r)return;
  saveLay();
  const c=JSON.parse(JSON.stringify(r));c.id=newTid();c.name=r.name+' copy';
  S.lay.list.splice(S.lay.list.indexOf(r)+1,0,c);store.set(LAYK,S.lay);layoutTabs();
}
function layRestoreDefault(){
  const d=layDefault(),i=S.lay.list.findIndex(x=>x.id==='default');
  if(i>=0)S.lay.list[i]=d;else S.lay.list.unshift(d);
  S.lay.cur='default';layApplyRec(d);store.set(LAYK,S.lay);layoutTabs();
}
function closeLay(){const m=$('#laymenu');if(!m.hidden){m.hidden=true;$('#laybtn').setAttribute('aria-expanded','false')}}
function popLay(anchor,html){
  const m=$('#laymenu');m.innerHTML=html;m.hidden=false;
  const r=anchor.getBoundingClientRect();
  m.style.top=(r.bottom+4)+'px';m.style.left=Math.max(6,Math.min(r.left,innerWidth-m.offsetWidth-6))+'px';
}
function layMenuHtml(){
  return '<div class="lm-h">LAYOUTS</div>'+S.lay.list.map(l=>'<button class="lm-it" role="menuitem" data-a="apply" data-id="'+l.id+'"><span class="ck">'+(l.id===S.lay.cur?'✓':'')+'</span>'+esc(l.name)+'<small>'+l.tabs.length+' tab'+(l.tabs.length===1?'':'s')+'</small></button>').join('')+
  '<div class="lm-sep"></div><button class="lm-it" role="menuitem" data-a="saveas"><span class="ck"></span>Save as new layout…</button><button class="lm-it" role="menuitem" data-a="rename"><span class="ck"></span>Rename this layout…</button><button class="lm-it" role="menuitem" data-a="del"><span class="ck"></span>Delete this layout</button><div class="lm-sep"></div><button class="lm-it" role="menuitem" data-a="restore"><span class="ck"></span>Restore the default layout</button>';
}
$('#laybtn').onclick=()=>{
  if(!$('#laymenu').hidden){closeLay();return}
  popLay($('#laybtn'),layMenuHtml());$('#laybtn').setAttribute('aria-expanded','true');
};
$('#laymenu').onclick=e=>{
  const b=e.target.closest('.lm-it');if(!b)return;
  const a=b.dataset.a,id=b.dataset.id;closeLay();
  if(a==='apply')layApply(id);else if(a==='saveas')laySaveAs();else if(a==='rename')layRename(id);
  else if(a==='del')layDelete(id);else if(a==='dup')layDup(id);else if(a==='restore')layRestoreDefault();
};
document.addEventListener('pointerdown',e=>{if(!$('#laymenu').hidden&&!e.target.closest('#laymenu,#laybtn,.lk'))closeLay()});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closeLay()});
$('#status').onclick=()=>status('');

/* the New tab page: layouts and the pages you can open */
function renderNew(){
  const sum=l=>l.tabs.map(t=>KIND[t.kind]?(t.kind==='co'&&t.sym?t.sym:KIND[t.kind].n):'').filter(Boolean).join(' · ')||'Empty';
  const tile=k=>'<div class="tcard" data-k="'+k+'" role="button" tabindex="0"><div class="tp2"><div class="ti2">'+kico(k)+'</div></div><div class="tn"><span>'+KIND[k].n+'</span><small>'+(S.tabs.some(t=>t.kind===k)?'open':'')+'</small></div></div>';
  $('#nw').innerHTML='<div class="nwglow"></div><div class="nwwrap"><div class="nw-h"><h1>Layouts</h1><input id="nwq" placeholder="Search layouts" aria-label="Search layouts" autocomplete="off" value="'+esc(S.nwq)+'"></div>'+
    '<div class="lcards"><div class="lcard new" id="lnew" role="button" tabindex="0"><svg class="ico" viewBox="0 0 20 20"><path d="M10 4v12M4 10h12"/></svg>Create new layout</div>'+
    S.lay.list.map(l=>'<div class="lcard'+(l.id===S.lay.cur?' cur':'')+'" data-l="'+l.id+'" data-n="'+esc(l.name.toLowerCase())+'" role="button" tabindex="0">'+(l.id===S.lay.cur?'<span class="lcur">Current layout</span>':'')+'<button class="lk" aria-label="Layout options" title="Layout options">⋮</button><b>'+esc(l.name)+'</b><span class="ls">'+esc(sum(l))+'</span></div>').join('')+'</div>'+
    '<h1 style="font-size:20px;margin:34px 0 0">Open a page</h1><div class="tgrid">'+PAGES.map(tile).join('')+
    '<div class="tcard co"><div class="tp2"><div class="ti2">'+kico('co')+'</div><input id="nwco" placeholder="Symbol, e.g. NVDA" aria-label="Company symbol" autocomplete="off" spellcheck="false" maxlength="10"></div><div class="tn"><span>Company research</span><small>Enter to open</small></div></div></div></div>';
  filterLayCards();
}
function filterLayCards(){const q=S.nwq.toLowerCase();document.querySelectorAll('#nw .lcard[data-l]').forEach(c=>{c.hidden=!!q&&!c.dataset.n.includes(q)})}
$('#nw').addEventListener('click',e=>{
  const lk=e.target.closest('.lk');
  if(lk){const c=lk.closest('.lcard');e.stopPropagation();popLay(lk,'<button class="lm-it" data-a="rename" data-id="'+c.dataset.l+'">Rename…</button><button class="lm-it" data-a="dup" data-id="'+c.dataset.l+'">Duplicate</button><button class="lm-it" data-a="del" data-id="'+c.dataset.l+'">Delete</button>');return}
  if(e.target.closest('#lnew')){layCreate();return}
  const lc=e.target.closest('.lcard[data-l]');if(lc){layApply(lc.dataset.l);return}
  if(e.target.closest('#nwco'))return;
  const tc=e.target.closest('.tcard[data-k]');if(tc)openFromNew(tc.dataset.k);
});
$('#nw').addEventListener('input',e=>{if(e.target.id==='nwq'){S.nwq=e.target.value;filterLayCards()}});
$('#nw').addEventListener('keydown',e=>{
  if(e.target.id==='nwco'&&e.key==='Enter'){openCompany(e.target.value);return}
  if(e.key==='Enter'||e.key===' '){const el=e.target.closest&&e.target.closest('.tcard[data-k],.lcard');if(el&&e.target===el){e.preventDefault();el.click()}}
});

/* ---------- Charts ---------- */
function renderSide(){
  $('#side').innerHTML=S.pos.length?S.pos.map(p=>{const ch=+p.change_today*100;
    return `<button class="item ${S.sel===p.symbol?'on':''}" data-sym="${esc(p.symbol)}"><span><b>${esc(p.symbol)}</b><small>${+(+p.qty).toFixed(2)} sh</small></span><span class="r num">${usd(+p.current_price)}<small class="${cls(ch)}" style="max-width:none">${pc(ch)}</small></span></button>`}).join(''):'<div class="empty">Your positions show up here.</div>';
}
$('#side').onclick=e=>{const co=e.target.closest('[data-co]');if(co){openCompany(co.dataset.co);return}const b=e.target.closest('[data-sym]');if(b)pick(b.dataset.sym)};
$('#csym').onclick=()=>S.sel?openCompany(S.sel):status('Press Space to search for a symbol.');
$('#csym').onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();$('#csym').click()}};
/* ---------- Spotlight search: type, choose with the arrow keys, Enter opens ---------- */
const SP={i:0,items:[],q:''};
const spotOn=()=>!$('#spot').hidden;
function spotOpen(){
  if(S.multi||!$('#t-charts').classList.contains('on'))return;
  closeDD();$('#spot').hidden=false;$('#sq').value='';SP.q='';spotFind('');$('#sq').focus();
}
function spotClose(){$('#sq').blur();$('#spot').hidden=true;SP.items=[]}
function spotDraw(msg){
  const out=$('#sres');
  const lab=!SP.q&&SP.items.length?'<div class="splab">Recent searches</div>':'';
  out.innerHTML=SP.items.length?lab+SP.items.map((a,i)=>'<div class="spi'+(i===SP.i?' on':'')+'" role="option" aria-selected="'+(i===SP.i)+'" data-i="'+i+'"><b>'+esc(a.s)+'</b><span class="mu">'+esc(a.n)+'</span><span class="colink" data-co="'+esc(a.s)+'" title="Company page">ⓘ</span></div>').join(''):'<div class="empty">'+esc(msg||'Type a company name or symbol.')+'</div>';
  const on=out.querySelector('.spi.on');if(on)on.scrollIntoView({block:'nearest'});
}
async function spotFind(v){
  v=v.trim();SP.q=v;
  if(!v){SP.items=recents();SP.i=0;spotDraw('No recent searches yet. Type a company name or symbol.');return}
  if(!S.assets){
    $('#sres').innerHTML='<div class="empty">Loading symbols…</div>';
    try{S.assets=(await req(TRADE,'/assets?status=active&asset_class=us_equity')).map(a=>({s:a.symbol,n:a.name||'',nl:(a.name||'').toLowerCase()}))}
    catch(e){SP.items=[];spotDraw(e.message);return}
    if(v!==$('#sq').value.trim())return;
  }
  const u=v.toUpperCase(),l=v.toLowerCase();
  SP.items=[...S.assets.filter(a=>a.s===u),...S.assets.filter(a=>a.s!==u&&a.s.startsWith(u)),...S.assets.filter(a=>!a.s.startsWith(u)&&a.nl.includes(l))].slice(0,10);
  SP.i=0;spotDraw('No matches for “'+v+'”.');
}
const recents=()=>{const l=store.get('sm.recent',[]);return Array.isArray(l)?l.filter(x=>x&&x.s).slice(0,10):[]};
function addRecent(sym){
  const a=S.assets&&S.assets.find(x=>x.s===sym),old=recents().find(x=>x.s===sym),n=a?a.n:(old&&old.n)||'';
  store.set('sm.recent',[{s:sym,n},...recents().filter(x=>x.s!==sym)].slice(0,10));
}
function spotPick(sym){spotClose();if(sym){addRecent(sym);pick(sym)}}
$('#sq').oninput=e=>{clearTimeout(SP.t);SP.t=setTimeout(()=>spotFind(e.target.value),120)};
$('#sq').onkeydown=e=>{
  if(e.key==='Escape'){e.preventDefault();e.stopPropagation();spotClose();return}
  if(e.key==='ArrowDown'||e.key==='ArrowUp'){
    e.preventDefault();const n=SP.items.length;if(!n)return;
    SP.i=(SP.i+(e.key==='ArrowDown'?1:n-1))%n;spotDraw();return;
  }
  if(e.key==='Enter'){
    e.preventDefault();
    if(SP.q!==e.target.value.trim()){clearTimeout(SP.t);spotFind(e.target.value).then(()=>{if(SP.items[0])spotPick(SP.items[0].s)});return}
    const it=SP.items[SP.i];if(it)spotPick(it.s);
  }
};
$('#sres').onclick=e=>{const co=e.target.closest('[data-co]');if(co){spotClose();openCompany(co.dataset.co);return}const r=e.target.closest('.spi');if(r&&SP.items[+r.dataset.i])spotPick(SP.items[+r.dataset.i].s)};
$('#sres').onmousemove=e=>{const r=e.target.closest('.spi');if(r&&+r.dataset.i!==SP.i){SP.i=+r.dataset.i;document.querySelectorAll('#sres .spi').forEach((x,i)=>x.classList.toggle('on',i===SP.i))}};
$('#spot').addEventListener('pointerdown',e=>{if(e.target.id==='spot')spotClose()});
$('#sbshow').onclick=spotOpen;
$('#ranges').innerHTML=Object.keys(RANGES).map(r=>`<button role="option" data-r="${r}">${r}</button>`).join('');
$('#ranges').onclick=e=>{const b=e.target.closest('button[data-r]');if(b){closeDD();if(S.multi){mcAll('rng',b.dataset.r);return}S.range=b.dataset.r;syncDDL();if(S.sel)pick(S.sel)}};

/*PURE4-START*/
const ETF=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
function etp(ms){const p={};ETF.formatToParts(ms).forEach(x=>{p[x.type]=x.value});return {date:p.year+'-'+p.month+'-'+p.day,time:p.hour+':'+p.minute}}
const IVL={'1m':{tf:'1Min',ms:6e4,per:390},'5m':{tf:'5Min',ms:3e5,per:78},'15m':{tf:'15Min',ms:9e5,per:26},'30m':{tf:'30Min',ms:18e5,per:13},'1h':{tf:'1Hour',ms:36e5,per:7},'1D':{tf:'1Day',ms:864e5,per:1},'1W':{tf:'1Week',ms:6048e5,per:.2}};
const AUTO={'1D':'1m','5D':'5m','1M':'30m'},SESS={'1D':1,'5D':5,'1M':21,'3M':63,'6M':126,'1Y':252,'5Y':1260,'Max':2700},BUF={'1D':6,'5D':12,'1M':32,'3M':95,'6M':190,'1Y':370,'5Y':1830,'Max':3700};
S.ivl=store.get('sm.ivl','auto');S.ivlUsed='1D';
function ivlFor(rng){
  const auto=AUTO[rng]||'1D';
  if(S.ivl==='auto')return auto;
  const est=SESS[rng]*IVL[S.ivl].per;
  return est>20000||est<2?auto:S.ivl;
}
function sliceRange(data,rng,intra){
  if(intra){
    const days=[...new Set(data.map(x=>x.day))];
    if(rng==='1D'){const ld=days[days.length-1],keep=new Set([ld]);if(days.length>1&&!data.some(x=>x.day===ld&&isRegBar(x)))keep.add(days[days.length-2]);return data.filter(x=>keep.has(x.day))}
    if(rng==='5D'){const keep=new Set(days.slice(-5));return data.filter(x=>keep.has(x.day))}
  }
  const cut=new Date(Date.now()-RANGES[rng]*864e5).toISOString().slice(0,10),v=data.filter(x=>x.day>=cut);
  return v.length>=2?v:data.slice(-2);
}
function onTrade(m){
  const v=S.view;if(m.S!==S.sel||!v.length)return;
  const px=m.p,ts=Date.parse(m.t),iv=IVL[S.ivlUsed],last=v[v.length-1];
  if(iv.ms<864e5){
    if(ts>=last.ts+iv.ms){
      const t0=last.ts+Math.floor((ts-last.ts)/iv.ms)*iv.ms,e=etp(t0);
      v.push({ts:t0,day:e.date,d:e.date+' '+e.time,o:px,h:px,l:px,c:px,v:m.s});
    }else if(ts>=last.ts){last.c=px;last.h=Math.max(last.h,px);last.l=Math.min(last.l,px);last.v=(last.v||0)+m.s}
  }else{
    const e=etp(ts);
    if(!isRegular(ts)){S.cq={close:last.c,ext:px,extPct:last.c?(px-last.c)/last.c*100:0};return}
    S.cq=null;
    if(e.date===last.day||S.ivlUsed==='1W'){last.c=px;last.h=Math.max(last.h,px);last.l=Math.min(last.l,px)}
    else v.push({ts,day:e.date,d:e.date,o:px,h:px,l:px,c:px,v:m.s});
  }
}
/*PURE4-END*/
async function getBars(sym,rng,k){
  const iv=IVL[k],intra=iv.ms<864e5,key=sym+'|'+k+'|'+(intra?rng:'all'),c=S.series[key];
  if(c&&(Date.now()-c.t<(intra?15e3:10*60e3)||(c.closed&&S.mkt.s==='closed')))return c.data;
  const start=intra?new Date(Date.now()-BUF[rng]*864e5).toISOString():'2016-01-01',out=[];let tok=null;
  do{
    const q=new URLSearchParams({timeframe:iv.tf,start,limit:'10000',adjustment:'split',feed:'iex'});
    if(tok)q.set('page_token',tok);
    const j=await req(DATA,'/stocks/'+encodeURIComponent(sym)+'/bars?'+q);
    (j.bars||[]).forEach(b=>{const ts=Date.parse(b.t),e=etp(ts);out.push({ts,day:e.date,d:intra?e.date+' '+e.time:e.date,o:b.o,h:b.h,l:b.l,c:b.c,v:b.v})});
    tok=j.next_page_token;
  }while(tok);
  if(out.length<2)throw new Error('No price history found for '+sym+(intra?' in this range (the market may be closed or the feed has no bars yet)':''));
  S.series[key]={t:Date.now(),data:out,closed:S.mkt.s==='closed'};
  return out;
}
function tabSym(sym){const t=S.tabs.find(x=>x.kind==='charts'&&x.id===S.tid)||S.tabs.find(x=>x.kind==='charts');if(t&&t.sym!==sym){t.sym=sym;saveLay();updTabTitles()}}
async function pick(sym,quiet){
  if(!quiet)tabSym(sym);
  const rng=S.range,k=ivlFor(rng);
  S.sel=sym;if(!quiet){S.hover=-1;S.cq=null;S.cqT=0}S.ivlUsed=k;renderSide();
  document.querySelectorAll('#ranges button').forEach(b=>b.classList.toggle('on',b.dataset.r===rng));
  document.querySelectorAll('#ivl button').forEach(b=>b.classList.toggle('on',b.dataset.i===S.ivl));
  syncDDL();
  if(!quiet)showName(sym);
  let data;
  try{
    if(!quiet)status('Loading '+sym+'…');
    data=await getBars(sym,rng,k);
    if(!quiet)status(S.ivl!=='auto'&&k!==S.ivl?'That interval gives too many or too few bars for '+rng+', so '+k+' is used.':'');
  }catch(e){status(e.message);return}
  if(S.sel!==sym||S.range!==rng||S.ivlUsed!==k)return;
  {
    const full=data.map(x=>({...x})),sl=sliceRange(data,rng,IVL[k].ms<864e5),vk=sym+'|'+rng+'|'+k,dl=full.length-S.view.length;
    if(quiet&&S.vx&&S.vkey===vk){if(S.vx.off>0&&dl>0)S.vx.off+=dl}
    else{S.vx={n:sl.length,off:0};S.vx0={...S.vx}}
    S.view=full;S.vkey=vk;
  }
  chartHead();draw();liveSub(sym);
  if(IVL[k].ms>=864e5&&S.mkt.s!=='regular'&&Date.now()-(S.cqT||0)>6e4){
    S.cqT=Date.now();
    snaps([sym]).then(sn=>{
      if(S.sel!==sym||S.ivlUsed!==k)return;
      const i=quoteInfo(sn[sym]||{},S.mkt);S.cq=i.ext!=null?{close:i.close,ext:i.ext,extPct:i.extPct}:null;chartHead();draw();
    }).catch(()=>{});
  }
}
function chartHead(){
  const v=S.view;if(v.length<2)return;
  const vv=visibleView(),a=vv[0].c,z=v[v.length-1].c,zv=vv[vv.length-1].c,hi=Math.max(...vv.map(x=>x.h)),lo=Math.min(...vv.map(x=>x.l)),ac=avgCost(S.sel);
  let cq=S.cq;
  if(v[0].d.length>10){
    let lr=-1;for(let i=v.length-1;i>=0;i--)if(isRegBar(v[i])){lr=i;break}
    cq=lr>=0&&lr<v.length-1?{close:v[lr].c,ext:z,extPct:v[lr].c?(z-v[lr].c)/v[lr].c*100:0}:null;
  }
  S.cqLive=cq;
  S.tq={sym:S.sel,px:cq&&cq.ext!=null?cq.ext:z,pct:a?(zv-a)/a*100:0};updTabTitles();
  $('#cprice').innerHTML=usd(cq&&cq.ext!=null?cq.ext:z)+' <span class="'+cls(zv-a)+'" style="font-size:14px">'+pc((zv-a)/a*100)+(S.vx0&&(Math.round(S.vx.n)!==Math.round(S.vx0.n)||Math.round(S.vx.off)!==0)?' in view':' over '+S.range)+'</span>'+
    (cq&&cq.close!=null?' <span class="mu" style="font-size:13px;margin-left:10px">Close '+usd(cq.close)+'</span> <span class="'+cls(cq.extPct)+'" style="font-size:13px">'+(S.mkt.s==='pre'?'Pre-market':S.mkt.s==='night'?'Overnight':'After hours')+' '+pc(cq.extPct)+'</span>':'');
  $('#cstats').innerHTML='<span>Interval <b class="num">'+S.ivlUsed+'</b></span><span>Last bar <b class="num">'+v[v.length-1].d+'</b></span><span>High <b class="num">'+usd(hi)+'</b></span><span>Low <b class="num">'+usd(lo)+'</b></span>'+(ac?'<span>Your avg cost <b class="num">'+usd(ac)+'</b></span>':'')+'<span id="live"></span><span class="mu">Scroll to zoom · drag to pan · right-drag to zoom to a section · double-click to reset</span>';
  liveBadge();
}

/* ---------- Live trades over Alpaca's IEX websocket (falls back to polling) ---------- */
const WS={ws:null,ok:false,sub:null,tries:0,timer:0,t:0,stop:false,err:''};
function liveBadge(){
  const el=$('#live');if(!el)return;
  el.innerHTML=S.mkt.s==='closed'?'<b>○ Market closed</b> (no live updates)':S.mkt.s==='night'?'<b>◐ Overnight</b> (no live stream, refreshing every 15s)':WS.ok&&WS.sub===S.sel?'<b style="color:var(--up)">● Live</b> IEX trades':'<b>○ '+esc(WS.err||'Connecting…')+'</b>'+(WS.err?' (refreshing every 15s)':'');
}
function handleTrade(m){{const n0=S.view.length;onTrade(m);vxFollow(S,n0,S.view.length)}mcTrade(m);if(!WS.t)WS.t=setTimeout(()=>{WS.t=0;chartHead();draw()},250)}
let SHARED=false;
function liveConnect(){
  if(PLAT.stream){
    if(!SHARED){SHARED=true;
      PLAT.stream.onTrade(handleTrade);
      PLAT.stream.onStatus(s=>{WS.ok=!!s.ok;WS.err=s.err||'';WS.stop=!!s.stop;WS.sub=WS.ok&&WS.subd&&WS.subd.has(S.sel)?S.sel:null;liveBadge()});
    }
    return;
  }
  if(WS.stop||!isLive(S.mkt.s)||(WS.ws&&WS.ws.readyState<2))return;
  let ws;try{ws=new WebSocket('wss://stream.data.alpaca.markets/v2/iex')}catch(e){WS.err='Live stream unavailable';return}
  WS.ws=ws;WS.ok=false;
  ws.onmessage=ev=>{
    let arr;try{arr=JSON.parse(ev.data)}catch(e){return}
    for(const m of arr){
      if(m.T==='success'&&m.msg==='connected')ws.send(JSON.stringify({action:'auth',key:S.keys.id,secret:S.keys.secret}));
      else if(m.T==='success'&&m.msg==='authenticated'){WS.ok=true;WS.err='';WS.tries=0;WS.sub=null;WS.subd=new Set();liveSync()}
      else if(m.T==='error'){
        WS.err=m.code===406?'Another live connection is already open':(m.code===401||m.code===402)?'Live stream rejected your keys':(m.msg||'Live stream error');
        if(m.code===401||m.code===402)WS.stop=true;liveBadge();
      }
      else if(m.T==='t')handleTrade(m);
    }
  };
  ws.onclose=()=>{
    WS.ok=false;WS.sub=null;if(!WS.err)WS.err='Live stream disconnected';liveBadge();
    if(!WS.stop){clearTimeout(WS.timer);WS.timer=setTimeout(liveConnect,Math.min(30000,2000*2**Math.min(WS.tries++,4)))}
  };
}
function liveSub(){
  if(PLAT.stream)liveConnect();
  else if(!WS.ws||WS.ws.readyState>1)liveConnect();
  liveSync();
}
function liveSync(){
  const want=new Set(!isLive(S.mkt.s)?[]:[S.sel,...(S.multi?MC.panels.map(p=>p.sym):[])].filter(Boolean));
  if(PLAT.stream){PLAT.stream.want([...want]);WS.subd=want;WS.sub=WS.ok&&want.has(S.sel)?S.sel:null;liveBadge();return}
  if(!WS.ok)return;
  const have=WS.subd||(WS.subd=new Set());
  const add=[...want].filter(x=>!have.has(x)),del=[...have].filter(x=>!want.has(x));
  if(del.length)WS.ws.send(JSON.stringify({action:'unsubscribe',trades:del}));
  if(add.length)WS.ws.send(JSON.stringify({action:'subscribe',trades:add}));
  WS.subd=want;WS.sub=want.has(S.sel)?S.sel:null;liveBadge();
}
setInterval(()=>{
  if(document.hidden||S.mkt.s==='closed'||!S.sel||!$('#t-charts').classList.contains('on')||(WS.ok&&WS.sub===S.sel))return;
  pick(S.sel,true);
},15000);

$('#ivl').innerHTML=['auto',...Object.keys(IVL)].map(k=>`<button role="option" data-i="${k}" title="Candle time: ${k==='auto'?'pick the best bar size for the time frame':k}">${k==='auto'?'Auto':k}</button>`).join('');
$('#ivl').onclick=e=>{const b=e.target.closest('button[data-i]');if(b){const i=b.dataset.i;closeDD();if(S.multi){mcAll('ivl',i);return}S.ivl=i;store.set('sm.ivl',i);if(S.sel)pick(S.sel);else{document.querySelectorAll('#ivl button').forEach(x=>x.classList.toggle('on',x.dataset.i===S.ivl));syncDDL()}}};
document.querySelectorAll('#ivl button').forEach(b=>b.classList.toggle('on',b.dataset.i===S.ivl));
function syncDDL(){
  const m=S.multi&&MC.cfg&&MC.cfg[MC.sel],cur=m?{rng:m.rng,ivl:m.ivl,st:m.st}:{rng:S.range,ivl:S.ivl,st:S.ctype};
  const r=$('#rnglab'),i=$('#ivllab');if(r)r.textContent=cur.rng;
  if(i)i.textContent=cur.ivl==='auto'?'Auto'+(!m&&S.sel&&S.ivlUsed?' ('+S.ivlUsed+')':''):cur.ivl;
  document.querySelectorAll('#ranges button').forEach(b=>b.classList.toggle('on',b.dataset.r===cur.rng));
  document.querySelectorAll('#ivl button').forEach(b=>b.classList.toggle('on',b.dataset.i===cur.ivl));
  document.querySelectorAll('#ctype button').forEach(b=>b.classList.toggle('on',b.dataset.t===cur.st));
}
[['#rngbtn','#ranges'],['#ivlbtn','#ivl']].forEach(([b,m])=>{const bt=$(b),mn=$(m);bt.onclick=()=>{const open=mn.hidden;closeDD(mn);if(open){const r=bt.getBoundingClientRect();mn.style.left=Math.round(r.left)+'px';mn.style.top=Math.round(r.bottom+4)+'px'}mn.hidden=!open;bt.setAttribute('aria-expanded',String(open))}});
window.addEventListener('resize',()=>closeDD());
syncDDL();
const avgCost=s=>{const p=S.pos.find(x=>x.symbol===s);return p?+p.avg_entry_price:null};

let geo={};
function draw(){
  const cv=$('#cv'),box=cv.parentElement,dpr=window.devicePixelRatio||1,W=box.clientWidth,H=box.clientHeight;
  if(!W||!H)return;
  cv.width=W*dpr;cv.height=H*dpr;
  const g=cv.getContext('2d');g.scale(dpr,dpr);g.clearRect(0,0,W,H);
  let d=visibleView();const cn=S.ctype==='candle';let kk=1;if(cn){const k=Math.ceil(d.length/250);if(k>1){d=agg(d,k);kk=k}}
  g.font='12px ui-monospace,Consolas,monospace';
  if(d.length<2){g.fillStyle='#7d7d7d';g.textAlign='center';g.fillText('Press Space to search for a symbol, or pick one of your holdings.',W/2,H/2);g.textAlign='left';return}
  const P={l:10,r:68,t:12,b:26},avg=avgCost(S.sel);
  const ser=indSeries(S.view,S.ind,S.vx,kk),subs=ser.filter(x=>x.pane),ovs=ser.filter(x=>!x.pane&&x.ind.k!=='vol'),hasVol=ser.some(x=>x.ind.k==='vol');
  let lo=Math.min(...d.map(x=>cn?x.l:x.c)),hi=Math.max(...d.map(x=>cn?x.h:x.c));
  if(avg&&avg>lo*.7&&avg<hi*1.3){lo=Math.min(lo,avg);hi=Math.max(hi,avg)}
  {const ex=indExt(ovs);if(ex){lo=Math.min(lo,ex[0]);hi=Math.max(hi,ex[1])}}
  const pad=(hi-lo||1)*.08;lo-=pad;hi+=pad;
  const volH=hasVol?Math.round((H-P.t-P.b)*.2):0,subN=subs.length,subH=subN?Math.max(26,Math.min(Math.round((H-P.t-P.b)*.16),Math.floor((H-P.t-P.b-volH-6-Math.max(140,(H-P.t-P.b)*.4))/subN)-6)):0,subTot=subN*(subH+6),ph=H-P.t-P.b-volH-(hasVol?6:0)-subTot,X=i=>P.l+(W-P.l-P.r)*i/(d.length-1),Y=v=>P.t+ph*(1-(v-lo)/(hi-lo));
  geo={P,W,n:d.length,d,Y,lo,hi,ph};
  if(d[0].d.length>10){
    const hs=(W-P.l-P.r)/(d.length-1)/2;let i0=-1;
    const flush=(a,b,ty)=>{
      const x0=Math.max(P.l,X(a)-hs),x1=Math.min(W-P.r,X(b)+hs);
      g.fillStyle=ty===1?'rgba(88,166,255,.11)':'rgba(176,133,245,.12)';g.fillRect(x0,P.t,x1-x0,H-P.t-P.b);
      g.strokeStyle='#3a3a3a';g.lineWidth=1;g.setLineDash([2,3]);
      [x0,x1].forEach(x=>{if(x>P.l+1&&x<W-P.r-1){g.beginPath();g.moveTo(Math.round(x)+.5,P.t);g.lineTo(Math.round(x)+.5,H-P.b);g.stroke()}});
      g.setLineDash([]);
      if(x1-x0>46){g.fillStyle=ty===1?'#6fa8ff':'#b99af7';g.font='10px ui-monospace,Consolas,monospace';g.textAlign='left';g.fillText(ty===1?'PRE':'AFTER',x0+4,P.t+11);g.font='12px ui-monospace,Consolas,monospace'}
    };
    {let ty=0;d.forEach((p,i)=>{const t=sessOf(p);if(t!==ty){if(ty&&i0>=0)flush(i0,i-1,ty);i0=t?i:-1;ty=t}});if(ty&&i0>=0)flush(i0,d.length-1,ty)}
    if(S.cqLive&&S.cqLive.close!=null){
      const y=Y(S.cqLive.close);
      if(y>P.t&&y<H-P.b){g.strokeStyle='#8a8a8a';g.setLineDash([3,4]);g.beginPath();g.moveTo(P.l,y);g.lineTo(W-P.r,y);g.stroke();g.setLineDash([]);g.fillStyle='#8a8a8a';g.textAlign='left';g.fillText('close',W-P.r+8,y-5)}
    }
  }
  const col=d[d.length-1].c>=d[0].c?'#00d26a':'#ff4d4f';
  g.strokeStyle='#1c1c1c';g.fillStyle='#7d7d7d';g.lineWidth=1;g.textAlign='left';
  for(let i=0;i<=4;i++){const v=lo+(hi-lo)*i/4,y=Math.round(Y(v))+.5;g.beginPath();g.moveTo(P.l,y);g.lineTo(W-P.r,y);g.stroke();g.fillText(v.toFixed(2),W-P.r+8,y+4)}
  for(let i=0;i<4;i++){const k=Math.round((d.length-1)*i/3);g.textAlign=i===0?'left':i===3?'right':'center';g.fillText(d[k].d.length>10?d[k].d.slice(5):d[k].d,X(k),H-8)}
  if(avg){g.setLineDash([5,4]);g.strokeStyle='#e0b341';g.beginPath();g.moveTo(P.l,Y(avg));g.lineTo(W-P.r,Y(avg));g.stroke();g.setLineDash([]);g.fillStyle='#e0b341';g.textAlign='left';g.fillText('cost',W-P.r+8,Y(avg)-5)}
  curTag(g,geo,{P,W,fs:12},S.view);
  if(cn){
    const bw=Math.max(1,Math.min(12,(W-P.l-P.r)/d.length*.7));
    d.forEach((p,i)=>{const x=Math.round(X(i))+.5,c=p.c>=p.o?'#00d26a':'#ff4d4f',t=Y(Math.max(p.o,p.c)),b=Y(Math.min(p.o,p.c));
      g.strokeStyle=c;g.fillStyle=c;g.lineWidth=1;g.beginPath();g.moveTo(x,Y(p.h));g.lineTo(x,Y(p.l));g.stroke();
      g.fillRect(Math.round(x-bw/2),t,Math.max(1,Math.round(bw)),Math.max(1,b-t))});
  }else{g.beginPath();d.forEach((p,i)=>i?g.lineTo(X(i),Y(p.c)):g.moveTo(X(i),Y(p.c)));
  g.strokeStyle=col;g.lineWidth=1.75;g.lineJoin='round';g.stroke();}
  drawOverlay(g,ovs,X,Y,{x0:P.l,x1:W-P.r,y0:P.t,y1:P.t+ph},12);
  if(hasVol){
    const vols=d.map(x=>x.v||0),vmax=Math.max(...vols),vy0=H-P.b-subTot,bw2=Math.max(1,Math.min(14,(W-P.l-P.r)/d.length*.7));
    g.strokeStyle='#1c1c1c';g.lineWidth=1;g.beginPath();g.moveTo(P.l,Math.round(vy0-volH-3)+.5);g.lineTo(W-P.r,Math.round(vy0-volH-3)+.5);g.stroke();
    if(vmax>0){
      d.forEach((q,i)=>{
        const up=q.o!=null?q.c>=q.o:(i?q.c>=d[i-1].c:true),h2=Math.max(1,vols[i]/vmax*(volH-12));
        g.fillStyle=up?'rgba(0,210,106,.5)':'rgba(255,77,79,.5)';g.fillRect(Math.round(X(i)-bw2/2),vy0-h2,Math.max(1,Math.round(bw2)),h2);
      });
      g.fillStyle='#7d7d7d';g.font='10px ui-monospace,Consolas,monospace';g.textAlign='left';
      g.fillText('Vol '+cmp(vmax),W-P.r+8,vy0-volH+10);g.fillText('(IEX)',W-P.r+8,vy0-volH+22);
      g.font='12px ui-monospace,Consolas,monospace';
    }
  }
  subs.forEach((q,i)=>drawSubPane(g,q,X,H-P.b-subTot+6+i*(subH+6),subH,{P,W,fs:12}));
  drawShapes(g,geo,S.sel,'main',{P,W,H,fs:12});
  drawLevels(g,geo,S.sel,{P,W,H,fs:12});
  S.orders.filter(o=>o.symbol===S.sel&&o.filled_at).forEach(o=>{
    const intra=d[0].d.length>10,e=intra&&!o.ledger?etp(Date.parse(o.filled_at)):null,key=e?e.date+' '+e.time:o.filled_at.slice(0,10),f=p=>e?p.d:(p.day||p.d);
    if(key<f(d[0]))return;
    let k=d.findIndex(p=>f(p)>=key);if(k<0)k=d.length-1;
    g.fillStyle=o.side==='buy'||o.side==='cover'?'#00d26a':'#ff4d4f';g.fillRect(X(k)-4,Y(d[k].c)-4,8,8);g.strokeStyle='#000';g.lineWidth=1.5;g.strokeRect(X(k)-4,Y(d[k].c)-4,8,8);
  });
  if(S.hover>=0&&S.hover<d.length){
    const p=d[S.hover],x=X(S.hover),y=Y(p.c);
    g.strokeStyle='#555';g.lineWidth=1;g.beginPath();g.moveTo(x,P.t);g.lineTo(x,H-P.b);g.stroke();
    g.fillStyle='#fff';g.fillRect(x-3,y-3,6,6);
    const txt=(cn?p.d+'  O '+p.o.toFixed(2)+'  H '+p.h.toFixed(2)+'  L '+p.l.toFixed(2)+'  C '+p.c.toFixed(2):p.d+'   '+usd(p.c))+(p.v?'  Vol '+cmp(p.v):''),w=g.measureText(txt).width+16,bx=W-P.r-w;
    g.fillStyle='#0d0d0d';g.fillRect(bx,P.t,w,24);g.strokeStyle='#333';g.strokeRect(bx+.5,P.t+.5,w-1,23);
    g.fillStyle='#e8e8e8';g.textAlign='left';g.fillText(txt,bx+8,P.t+16);
  }
}
$('#cv').onmousemove=e=>{
  if(!geo.n)return;const r=e.target.getBoundingClientRect(),{P,W,n}=geo;
  S.hover=Math.max(0,Math.min(n-1,Math.round((e.clientX-r.left-P.l)/(W-P.l-P.r)*(n-1))));draw();
};
$('#cv').onmouseleave=()=>{S.hover=-1;draw()};
window.addEventListener('resize',()=>{draw();drawPV();drawPie();renderHeat();drawMulti()});

/* ---------- Ledger mode: your own wallet and past trades, priced by Alpaca ---------- */
/*PURE-START*/
const EXMAP={ARCA:'AMEX',BATS:'CBOE'};
const ord=(a,b)=>(a.ts||a.date+' 12:00:00').localeCompare(b.ts||b.date+' 12:00:00')||a.id-b.id;
const TRADE_SIDES=['buy','sell','short','cover'],isTrade=t=>TRADE_SIDES.includes(t.side);
function ledgerCalc(){
  const by={};let cash=S.cash0;
  [...S.led].sort(ord).forEach(t=>{
    if(t.side==='deposit'||t.side==='dividend'){cash+=t.amount;return}
    if(t.side==='withdraw'){cash-=t.amount;return}
    const h=by[t.symbol]||(by[t.symbol]={symbol:t.symbol,shares:0,cost:0});
    if(t.side==='split'){h.shares*=t.ratio;return}
    // shares and cost are signed: a short position has negative shares and negative cost (its sale proceeds)
    if(t.side==='buy'){h.shares+=t.shares;h.cost+=t.shares*t.price+t.fee;cash-=t.shares*t.price+t.fee}
    else if(t.side==='short'){h.shares-=t.shares;h.cost-=t.shares*t.price-t.fee;cash+=t.shares*t.price-t.fee}
    else if(t.side==='cover'){const q=Math.min(t.shares,Math.max(0,-h.shares)),avg=h.shares?h.cost/h.shares:0;h.cost+=avg*q;h.shares+=q;cash-=t.shares*t.price+t.fee}
    else{const q=Math.min(t.shares,Math.max(0,h.shares)),avg=h.shares?h.cost/h.shares:0;h.cost-=avg*q;h.shares-=q;cash+=t.shares*t.price-t.fee}
  });
  const rows=Object.values(by).filter(h=>Math.abs(h.shares)>1e-9);rows.forEach(h=>{h.avg=h.cost/h.shares;h.short=h.shares<0});
  return {rows,cash};
}
function sellCheck(list){
  const sh={};
  for(const t of [...list].sort(ord)){
    if(t.side==='split'){sh[t.symbol]=(sh[t.symbol]||0)*t.ratio;continue}
    if(!isTrade(t))continue;
    const cur=sh[t.symbol]||0;
    if(t.side==='buy'){if(cur<-1e-6)return t.symbol+' on '+t.date;sh[t.symbol]=cur+t.shares}
    else if(t.side==='sell'){sh[t.symbol]=cur-t.shares;if(sh[t.symbol]<-1e-6)return t.symbol+' on '+t.date}
    else if(t.side==='short'){if(cur>1e-6)return t.symbol+' on '+t.date;sh[t.symbol]=cur-t.shares}
    else{sh[t.symbol]=cur+t.shares;if(sh[t.symbol]>1e-6)return t.symbol+' on '+t.date}
  }
  return null;
}
function parseCSV(text){
  const rows=[];let row=[],f='',q=false;
  text=text.replace(/^\uFEFF/,'');
  for(let i=0;i<text.length;i++){
    const c=text[i];
    if(q){if(c==='"'){if(text[i+1]==='"'){f+='"';i++}else q=false}else f+=c}
    else if(c==='"')q=true;
    else if(c===','){row.push(f);f=''}
    else if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;row.push(f);f='';if(row.some(x=>x!==''))rows.push(row);row=[]}
    else f+=c;
  }
  row.push(f);if(row.some(x=>x!==''))rows.push(row);
  return rows;
}
function parseLedger(text){
  const rows=parseCSV(text);if(rows.length<2)throw new Error('That file has no rows.');
  const h=rows[0].map(x=>x.trim().toLowerCase()),ix=(...n)=>h.findIndex(x=>n.includes(x));
  const I={sym:ix('symbol'),side:ix('side'),qty:ix('qty','quantity'),px:ix('fill price','price'),fee:ix('commission','fee','fees'),ts:ix('closing time','time','date','closing date')};
  if(I.sym<0||I.side<0||I.qty<0||I.ts<0)throw new Error('Couldn’t find the Symbol, Side, Qty and Closing Time columns.');
  const out=[],skipped=[];let start=null,id=Date.now();
  rows.slice(1).reverse().forEach(r=>{
    const g=i=>i<0?'':(r[i]||'').trim();
    const raw=g(I.sym),side=({'sell short':'short','short sell':'short','buy to cover':'cover','cover short':'cover'})[g(I.side).toLowerCase()]||g(I.side).toLowerCase(),qty=parseFloat(g(I.qty)),px=parseFloat(g(I.px)),fee=parseFloat(g(I.fee))||0;
    const m=g(I.ts).replace('T',' ').match(/^(\d{4}-\d{2}-\d{2})(?: (\d{2}:\d{2})(:\d{2})?)?/);
    if(!m||!raw||isNaN(qty))return skipped.push(r.join(','));
    const date=m[1],ts=date+' '+(m[2]?m[2]+(m[3]||':00'):'12:00:00');
    const cash=raw.toUpperCase().startsWith('$CASH'),parts=raw.split(':'),symbol=cash?'':parts.pop().toUpperCase(),ex=cash?'':(parts[0]||'').toUpperCase();
    const b={id:id++,date,ts,symbol,ex};
    if(side==='starting balance'||side==='starting'){start=qty;return}
    if(TRADE_SIDES.includes(side)&&!cash&&symbol&&px>=0)out.push({...b,side,shares:qty,price:px,fee});
    else if(side==='deposit'&&cash)out.push({...b,side,amount:qty});
    else if((side==='withdrawal'||side==='withdraw')&&cash)out.push({...b,side:'withdraw',amount:qty});
    else if(side==='dividend'&&!cash&&symbol)out.push({...b,side,amount:qty});
    else if(side==='split'&&!cash&&symbol&&px>0&&qty>0)out.push({...b,side,ratio:px/qty});
    else skipped.push(r.join(','));
  });
  if(!out.length&&start==null)throw new Error('No importable rows found in that file.');
  return {out,start,skipped};
}
function buildCSV(){
  const q=v=>{v=String(v);return /[",\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v},n=v=>String(+(+v).toFixed(10));
  const tsOf=t=>t.ts||t.date+' 12:00:00',sym=t=>(t.ex?t.ex+':':'')+t.symbol;
  const rows=[...S.led].sort((a,b)=>ord(b,a)).map(t=>{
    const ts=tsOf(t);
    if(isTrade(t))return [sym(t),{buy:'Buy',sell:'Sell',short:'Short',cover:'Cover'}[t.side],n(t.shares),n(t.price),n(t.fee||0),ts];
    if(t.side==='deposit')return ['$CASH','Deposit',n(t.amount),'','',ts];
    if(t.side==='withdraw')return ['$CASH','Withdrawal',n(t.amount),'','',ts];
    if(t.side==='dividend')return [sym(t),'Dividend',n(t.amount),'','',ts];
    return [sym(t),'Split','1',n(t.ratio),'',ts];
  });
  const first=S.led.length?tsOf([...S.led].sort(ord)[0]).slice(0,10):new Date().toISOString().slice(0,10);
  rows.push(['$CASH','Starting Balance',n(S.cash0),'','',first+' 00:00:00']);
  return ['Symbol,Side,Qty,Fill Price,Commission,Closing Time',...rows.map(r=>r.map(q).join(','))].join('\n')+'\n';
}
function sharesOn(sym,date){
  let sh=0;
  for(const t of [...S.led].sort(ord)){
    if(t.symbol!==sym||t.date>=date)continue;
    if(t.side==='buy'||t.side==='cover')sh+=t.shares;else if(t.side==='sell'||t.side==='short')sh-=t.shares;else if(t.side==='split')sh*=t.ratio;
  }
  return sh;
}
function divRows(list,syms,today){
  const rows=[],seen=new Set();let later=0,have=0;
  list.forEach(a=>{
    const sym=a.symbol||a.initiating_symbol,rate=+(a.rate!=null?a.rate:a.cash_amount!=null?a.cash_amount:0);
    const ex=String(a.ex_date||a.ex_dividend_date||'').slice(0,10),pay=String(a.payable_date||a.pay_date||a.process_date||ex).slice(0,10);
    if(!sym||!ex||!(rate>0)||!syms.includes(sym))return;
    const k=sym+ex+rate;if(seen.has(k))return;seen.add(k);
    const sh=sharesOn(sym,ex);if(Math.abs(sh)<=1e-9)return;
    if(pay>today){later++;return}
    if(S.led.some(t=>t.side==='dividend'&&t.symbol===sym&&Math.abs(new Date(t.date)-new Date(pay))<=7*864e5)){have++;return}
    rows.push({sym,pay,ex,sh,rate,amt:Math.round(sh*rate*100)/100});
  });
  rows.sort((a,b)=>b.pay.localeCompare(a.pay));
  return {rows,later,have};
}
function splitRows(list,syms,today){
  const rows=[],seen=new Set();let have=0;
  list.forEach(a=>{
    if(a.rate!=null||a.cash_amount!=null)return;
    const sym=a.symbol||a.old_symbol,nr=+a.new_rate,or=+a.old_rate;
    if(!(nr>0)||!(or>0))return;
    const ex=String(a.ex_date||a.effective_date||a.process_date||'').slice(0,10),ratio=nr/or;
    if(!sym||!ex||!syms.includes(sym)||Math.abs(ratio-1)<1e-9||ex>today)return;
    const k=sym+ex;if(seen.has(k))return;seen.add(k);
    const before=sharesOn(sym,ex);if(Math.abs(before)<=1e-9)return;
    if(S.led.some(t=>t.side==='split'&&t.symbol===sym&&Math.abs(new Date(t.date)-new Date(ex))<=7*864e5)){have++;return}
    rows.push({sym,date:ex,ratio,before,after:before*ratio,nr,or});
  });
  rows.sort((x,y)=>y.date.localeCompare(x.date));
  return {rows,have};
}
/*PURE-END*/
async function snaps(syms){
  const get=async l=>{const raw=await req(DATA,'/stocks/snapshots?'+new URLSearchParams({symbols:l.join(','),feed:'iex'}));return raw.snapshots||raw};
  try{return await nightOverlay(await get(syms),syms)}
  catch(e){
    if(syms.length<2)throw e;
    const out={};
    (await Promise.allSettled(syms.map(s=>get([s])))).forEach(r=>{if(r.status==='fulfilled')Object.assign(out,r.value)});
    return await nightOverlay(out,syms);
  }
}
async function refreshLedger(){
  const L=ledgerCalc();let snap={},note='';
  if(L.rows.length){
    try{
      snap=await snaps(L.rows.map(r=>r.symbol));
      const miss=L.rows.map(r=>r.symbol).filter(s=>!snap[s]);
      if(miss.length)note='No price data for '+miss.join(', ')+'; showing those at your cost.';
    }catch(e){note=e.message}
  }
  if(S.mode!=='ledger')return;
  let mv=0,cmv=0,prev=0;
  S.pos=L.rows.map(r=>{
    const q=snap[r.symbol]||{},i=quoteInfo(q,S.mkt),px=i.px||r.avg,cl=i.close||px,pv=i.prev||cl;
    const val=px*r.shares,pl=val-r.cost;mv+=val;cmv+=cl*r.shares;prev+=pv*r.shares;
    return {symbol:r.symbol,qty:r.shares,avg_entry_price:r.avg,current_price:px,market_value:val,cost_basis:r.cost,unrealized_pl:pl,unrealized_plpc:r.cost?pl/Math.abs(r.cost):0,unrealized_intraday_pl:(cl-pv)*r.shares,change_today:pv?(cl-pv)/pv:0,close_price:i.close,ext_pct:i.extPct};
  });
  S.acct={equity:L.cash+mv,close_equity:L.cash+cmv,last_equity:L.cash+prev,cash:L.cash,buying_power:L.cash};
  S.orders=[...S.led].sort((a,b)=>ord(b,a)).map(t=>{
    const tr=isTrade(t),cash=t.side==='deposit'||t.side==='withdraw'||t.side==='dividend';
    return {id:t.id,ledger:1,ev:!tr,date:t.date,symbol:t.symbol||'$CASH',side:t.side,qty:t.shares||0,type:tr?'manual':t.side==='split'?'split':'cash',status:tr?'filled':'recorded',
      filled_qty:tr?t.shares:0,filled_avg_price:tr?t.price:0,filled_at:tr?t.date+'T12:00:00':undefined,submitted_at:t.date+'T12:00:00',
      qtyTxt:t.side==='split'?'1:'+(+t.ratio.toFixed(6)):'—',totTxt:cash?usd(t.side==='withdraw'?-t.amount:t.amount):'—'};
  });
  status(note||'');updatePV();
  render();if(S.view.length)draw();
}
function agg(d,k){const o=[];for(let i=0;i<d.length;i+=k){const s=d.slice(i,i+k);o.push({d:s[0].d,day:s[0].day,ts:s[0].ts,o:s[0].o,h:Math.max(...s.map(x=>x.h)),l:Math.min(...s.map(x=>x.l)),c:s[s.length-1].c,v:s.reduce((t,x)=>t+(x.v||0),0)})}return o}
function setMode(m){
  S.mode=m;store.set('sm.mode',m);document.body.dataset.mode=m;
  document.querySelectorAll('#seg button').forEach(b=>b.classList.toggle('on',b.dataset.mode===m));
  const led=m==='ledger';
  {const ac=S.accts.find(x=>x.id===S.acctId);$('#sub').textContent=(ac?ac.name:'')+(led?' · priced by Alpaca':' · paper trading');}
  $('#submitbtn').textContent=led?'Add trade':'Place order';
  form.date.required=led;form.side.innerHTML=(led?['Buy','Sell','Short','Cover','Dividend','Deposit','Withdrawal']:['Buy','Sell']).map(x=>'<option>'+x+'</option>').join('');syncForm();
  if(led&&!form.date.value)form.date.value=new Date().toISOString().slice(0,10);
  $('#orderr').textContent='';
  $('#tradebtn').hidden=led;if(led&&!$('#trade').hidden)tradeOpen(false);else if(!led&&!$('#trade').hidden){const ac=S.accts.find(x=>x.id===S.acctId);$('#tacct').textContent=ac?ac.name:'Paper'}
  S.acct=null;S.pos=[];S.orders=[];$('#pv').textContent='—';$('#pd').textContent='—';S.pv=[];S.pvMsg='';drawPV();
  render();refresh();
}
function syncBtns(){
  document.querySelectorAll('#ctype button').forEach(b=>b.classList.toggle('on',b.dataset.t===S.ctype));
  document.querySelectorAll('#ranges button').forEach(b=>b.classList.toggle('on',b.dataset.r===S.range));
  syncDDL();
}

$('#ctype').onclick=e=>{const t=e.target.dataset.t;if(!t)return;if(S.multi){mcAll('st',t);return}S.ctype=t;store.set('sm.ctype',t);syncBtns();draw()};



$('#exp').onclick=()=>{
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([buildCSV()],{type:'text/csv'}));
  a.download='My_portfolio_'+new Date().toISOString().slice(0,10)+'.csv';document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);status('Exported '+S.led.length+' rows plus your starting cash.');
};
$('#imp').onclick=()=>$('#file').click();
function syncForm(){
  const sd=form.side.value,led=S.mode==='ledger';
  const k=!led?'trade':sd==='Dividend'?'div':sd==='Deposit'||sd==='Withdrawal'?'cash':'trade';
  form.dataset.k=k;
  form.qty.required=k==='trade';form.price.required=led&&k==='trade';form.symbol.required=k!=='cash';form.amount.required=k!=='trade';
  $('#submitbtn').textContent=!led?'Place order':k==='trade'?'Add trade':'Add '+sd.toLowerCase();
}
form.side.onchange=syncForm;
$('#divs').onclick=fetchDividends;
async function fetchDividends(){
  const syms=[...new Set(S.led.filter(isTrade).map(t=>t.symbol))];
  if(!syms.length){status('Add some trades first, so there are holdings to check.');return}
  const from=S.led.filter(t=>t.side==='buy'||t.side==='short').map(t=>t.date).sort()[0],today=new Date().toISOString().slice(0,10);
  const pull=async types=>{
    const out=[];let tok=null;
    do{
      const q=new URLSearchParams({symbols:syms.join(','),types,start:from,end:today,limit:'1000'});
      if(tok)q.set('page_token',tok);
      const j=await req('https://data.alpaca.markets/v1','/corporate-actions?'+q);
      const ca=j.corporate_actions||{};
      (Array.isArray(ca)?ca:Object.values(ca).flat()).forEach(a=>out.push(a));
      tok=j.next_page_token;
    }while(tok);
    return out;
  };
  let list=[],splitsOk=true;
  try{
    status('Looking up dividends and splits…');
    try{list=await pull('cash_dividend,forward_split,reverse_split,unit_split')}
    catch(e){list=await pull('cash_dividend');splitsOk=false}
  }catch(e){status(e.message);return}
  const sp=splitsOk?splitRows(list,syms,today):{rows:[],have:0},led0=S.led;let dv;
  if(sp.rows.length)S.led=[...S.led,...sp.rows.map(r=>({id:0,date:r.date,ts:r.date+' 00:00:00',symbol:r.sym,side:'split',ratio:r.ratio}))];
  try{dv=divRows(list,syms,today)}finally{S.led=led0}
  const {rows,later,have}=dv,dlg=$('#impdlg');
  if(!rows.length&&!sp.rows.length){status('No new dividends'+(splitsOk?' or splits':'')+' found'+(have||sp.have?' ('+(have+sp.have)+' already recorded)':'')+(later?'; '+later+' announced but not paid yet':'')+'.'+(splitsOk?'':' Splits could not be checked with this data plan.'));return}
  const rt=r=>{const f=+r.nr.toFixed(4),o=+r.or.toFixed(4);return f+' for '+o};
  dlg.innerHTML=`<h2 style="margin:0 0 6px;font-size:16px">Dividends and splits found</h2>
  ${sp.rows.length?`<h3 style="margin:10px 0 4px;font-size:13px">Stock splits</h3><p class="mu" style="margin:0 0 6px">Multiplies the shares you held before the ex-date and divides your cost per share, the same as the Split entry.</p>
  <div class="wrap" style="max-height:24vh;overflow:auto"><table><thead><tr><th></th><th>Symbol</th><th>Ex-date</th><th>Split</th><th>Shares</th></tr></thead><tbody>${sp.rows.map((r,i)=>`<tr><td><input type="checkbox" data-s="${i}" checked style="width:auto;padding:0"></td><td><b>${esc(r.sym)}</b></td><td>${r.date}</td><td class="num">${rt(r)}</td><td class="num">${+r.before.toFixed(4)} → ${+r.after.toFixed(4)}</td></tr>`).join('')}</tbody></table></div>`:''}
  ${rows.length?`<h3 style="margin:10px 0 4px;font-size:13px">Dividends</h3><p class="mu" style="margin:0 0 6px">Estimated as shares held before the ex-dividend date times the per-share rate${sp.rows.length?', counting the splits above':''}. Uncheck any you don’t want.</p>
  <div class="wrap" style="max-height:32vh;overflow:auto"><table><thead><tr><th></th><th>Symbol</th><th>Paid</th><th>Shares</th><th>Rate</th><th>Amount</th></tr></thead><tbody>${rows.map((r,i)=>`<tr><td><input type="checkbox" data-i="${i}" checked style="width:auto;padding:0"></td><td><b>${esc(r.sym)}</b></td><td>${r.pay}</td><td class="num">${+r.sh.toFixed(4)}</td><td class="num">${usd(r.rate)}</td><td class="num">${usd(r.amt)}</td></tr>`).join('')}</tbody></table></div>`:''}
  <p class="mu">${have?have+' dividends already recorded. ':''}${sp.have?sp.have+' splits already recorded. ':''}${later?later+' announced but not paid yet. ':''}${splitsOk?'':'Splits could not be checked with this data plan. '}Amounts can differ slightly from what your broker pays.</p>
  <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px"><button class="btn" id="d-cancel">Cancel</button><button class="btn pri" id="d-add">Add selected</button></div>`;
  dlg.showModal();
  $('#d-cancel').onclick=()=>dlg.close();
  $('#d-add').onclick=()=>{
    const ps=[...dlg.querySelectorAll('input[data-s]:checked')].map(c=>sp.rows[+c.dataset.s]),pd=[...dlg.querySelectorAll('input[data-i]:checked')].map(c=>rows[+c.dataset.i]);let id=Date.now();
    const exOf=sym=>(S.led.find(t=>t.symbol===sym&&t.ex)||{}).ex||'';
    ps.forEach(r=>S.led.push({id:id++,date:r.date,ts:r.date+' 00:00:00',symbol:r.sym,ex:exOf(r.sym),side:'split',ratio:r.ratio}));
    pd.forEach(r=>S.led.push({id:id++,date:r.pay,ts:r.pay+' 00:00:00',symbol:r.sym,ex:exOf(r.sym),side:'dividend',amount:r.amt}));
    saveLedger();dlg.close();status('Added '+pd.length+' dividend'+(pd.length===1?'':'s')+(ps.length?' and '+ps.length+' split'+(ps.length===1?'':'s'):'')+'.');refresh();
  };
}
$('#file').onchange=async e=>{
  const f=e.target.files[0];e.target.value='';if(!f)return;
  try{importDialog(parseLedger(await f.text()),f.name)}catch(err){status(err.message)}
};
function importDialog({out,start,skipped},fname){
  const dlg=$('#impdlg'),c=k=>out.filter(t=>k.includes(t.side)).length,bad=sellCheck(out);
  dlg.innerHTML=`<h2 style="margin:0 0 6px;font-size:16px">Import ${esc(fname)}</h2>
  <p>${c(TRADE_SIDES)} trades, ${c(['deposit','withdraw'])} deposits or withdrawals, ${c(['dividend'])} dividends, ${c(['split'])} splits${start!=null?'. Starting cash in the file: '+usd(start):''}${skipped.length?'. Skipped '+skipped.length+' unreadable rows':''}.</p>
  <p><b>Replace</b> swaps your whole ledger for this file and sets starting cash to ${usd(start==null?0:start)}${start==null?' (the file has no starting cash, so its deposits fund the wallet)':''}.<br><b>Add new rows</b> keeps your ledger and starting cash and skips rows you already have.</p>
  ${bad?`<p class="dn">Some rows (${esc(bad)}) don’t match an earlier position in this file (a sale without shares, or a cover without a short), so that position may look off.</p>`:''}
  <div style="display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;margin-top:14px"><button class="btn" id="i-cancel">Cancel</button><button class="btn" id="i-add">Add new rows</button><button class="btn pri" id="i-rep">Replace ledger</button></div>`;
  dlg.showModal();
  $('#i-cancel').onclick=()=>dlg.close();
  $('#i-rep').onclick=()=>{S.led=out;S.cash0=start==null?0:start;saveLedger();dlg.close();status('Imported '+out.length+' rows.');refresh()};
  $('#i-add').onclick=()=>{
    const n=v=>v==null?'':+(+v).toFixed(6),key=t=>[t.side,t.symbol,t.ts||t.date+' 12:00:00',n(t.shares),n(t.price),n(t.amount),n(t.ratio)].join('|');
    const have=new Set(S.led.map(key)),add=out.filter(t=>!have.has(key(t)));
    S.led=[...S.led,...add];saveLedger();dlg.close();status('Added '+add.length+' new rows ('+(out.length-add.length)+' already there).');refresh();
  };
}

/* ---------- Portfolio value over time + allocation pie ---------- */
/*PURE2-START*/
function valueSeries(bars){
  const ev=[...S.led].sort(ord);if(!ev.length)return [];
  const start=ev[0].date;
  const days=[...new Set([...ev.map(t=>t.date),...Object.values(bars).flatMap(a=>a.map(b=>b.d))])].filter(d=>d>=start).sort();
  let cash=S.cash0,ei=0;const sh={},last={},ptr={},out=[];
  for(const d of days){
    while(ei<ev.length&&ev[ei].date<=d){
      const t=ev[ei++];
      if(t.side==='deposit'||t.side==='dividend')cash+=t.amount;
      else if(t.side==='withdraw')cash-=t.amount;
      else if(t.side==='split'){sh[t.symbol]=(sh[t.symbol]||0)*t.ratio;if(last[t.symbol])last[t.symbol]/=t.ratio}
      else if(t.side==='buy'){sh[t.symbol]=(sh[t.symbol]||0)+t.shares;cash-=t.shares*t.price+t.fee;last[t.symbol]=t.price}
      else if(t.side==='short'){sh[t.symbol]=(sh[t.symbol]||0)-t.shares;cash+=t.shares*t.price-t.fee;last[t.symbol]=t.price}
      else if(t.side==='cover'){sh[t.symbol]=Math.min(0,(sh[t.symbol]||0)+t.shares);cash-=t.shares*t.price+t.fee;last[t.symbol]=t.price}
      else{sh[t.symbol]=Math.max(0,(sh[t.symbol]||0)-t.shares);cash+=t.shares*t.price-t.fee;last[t.symbol]=t.price}
    }
    let v=cash;
    for(const s in sh){
      if(!sh[s])continue;const a=bars[s];
      if(a&&a.length){let p=ptr[s]||0;while(p+1<a.length&&a[p+1].d<=d)p++;ptr[s]=p;if(a[p].d<=d)last[s]=a[p].c}
      v+=sh[s]*(last[s]||0);
    }
    out.push({d,c:v});
  }
  return out;
}
/*PURE2-END*/
async function rawBars(syms,start,adj='raw'){
  const one=async l=>{
    const out={};let tok=null;
    do{
      const q=new URLSearchParams({symbols:l.join(','),timeframe:'1Day',start,limit:'10000',adjustment:adj,feed:'iex'});
      if(tok)q.set('page_token',tok);
      const j=await req(DATA,'/stocks/bars?'+q);
      for(const s in (j.bars||{}))(out[s]=out[s]||[]).push(...j.bars[s].map(b=>({d:b.t.slice(0,10),c:b.c})));
      tok=j.next_page_token;
    }while(tok);
    return out;
  };
  try{return await one(syms)}
  catch(e){
    if(syms.length<2)throw e;
    const out={};
    (await Promise.allSettled(syms.map(s=>one([s])))).forEach(r=>{if(r.status==='fulfilled')Object.assign(out,r.value)});
    return out;
  }
}
async function dailyRaw(){
  const ev=[...S.led].sort(ord);if(!ev.length)return {};
  const syms=[...new Set(ev.filter(isTrade).map(t=>t.symbol))],key=syms.slice().sort().join()+'|'+ev[0].date,c=S.rawCache;
  if(c&&c.key===key&&(Date.now()-c.t<10*60e3||(c.closed&&S.mkt.s==='closed')))return c.bars;
  const bars=syms.length?await rawBars(syms,ev[0].date):{};
  S.rawCache={key,t:Date.now(),bars,closed:S.mkt.s==='closed'};
  return bars;
}
async function ledgerSeries(){
  if(!S.led.length)return [];
  const out=valueSeries(await dailyRaw()),today=new Date().toISOString().slice(0,10),eq=S.acct&&+S.acct.equity;
  if(eq&&isFinite(eq)){const l=out[out.length-1];if(l&&l.d===today)l.c=eq;else out.push({d:today,c:eq})}
  return out;
}
async function rawIntra(syms,tf,start){
  const one=async l=>{
    const out={};let tok=null;
    do{
      const q=new URLSearchParams({symbols:l.join(','),timeframe:tf,start,limit:'10000',adjustment:'raw',feed:'iex'});
      if(tok)q.set('page_token',tok);
      const j=await req(DATA,'/stocks/bars?'+q);
      for(const s in (j.bars||{}))(out[s]=out[s]||[]).push(...j.bars[s].map(b=>{const ts=Date.parse(b.t),e=etp(ts);return {ts,day:e.date,d:e.date+' '+e.time,c:b.c}}));
      tok=j.next_page_token;
    }while(tok);
    return out;
  };
  try{return await one(syms)}
  catch(e){
    if(syms.length<2||!/symbol/i.test(e.message))throw e;
    const out={};
    (await Promise.allSettled(syms.map(s=>one([s])))).forEach(r=>{if(r.status==='fulfilled')Object.assign(out,r.value)});
    return out;
  }
}
async function ledgerIntra(rng){
  const ev=[...S.led].sort(ord);if(!ev.length)return [];
  const daily=await dailyRaw(),tf=rng==='1D'?'5Min':'15Min',buf=rng==='1D'?6:12,cutoff=addDays(etp(Date.now()).date,-10);
  const held=new Set(ledgerCalc().rows.map(r=>r.symbol));
  ev.forEach(t=>{if(t.date>=cutoff&&isTrade(t))held.add(t.symbol)});
  const syms=[...held].sort(),key=rng+'|'+syms.join(),c=S.pvIntra&&S.pvIntra[key];
  let bars;
  if(c&&(Date.now()-c.t<60e3||(c.closed&&S.mkt.s==='closed')))bars=c.bars;
  else{
    bars=syms.length?await rawIntra(syms,tf,new Date(Date.now()-buf*864e5).toISOString()):{};
    (S.pvIntra=S.pvIntra||{})[key]={t:Date.now(),bars,closed:S.mkt.s==='closed'};
  }
  const out=valueSeriesIntra(selectDays(bars,rng),daily),eq=S.acct&&+S.acct.equity;
  if(eq&&isFinite(eq)&&out.length){
    const l=out[out.length-1],e=etp(Date.now()),lab=e.date+' '+e.time;
    if(l.d.slice(0,10)===e.date){if(l.d===lab||S.mkt.s!=='closed')l.c=eq;if(l.d<lab&&S.mkt.s!=='closed')out.push({d:lab,c:eq})}
  }
  return out;
}
S.pvRange=store.get('sm.pvr','6M');S.pv=[];S.pvMsg='';S.pvCache={};S.rawCache=null;
const PVR={'1D':1,'1W':7,'1M':30,'3M':91,'6M':182,'1Y':365,'All':1e5};
let pvTok=0,pvGeo={},pvHover=-1;
async function updatePV(){
  const my=++pvTok,mode=S.mode;
  try{
    let data;
    if(mode==='alpaca'){
      const per={'1M':'period=1M','3M':'period=3M','6M':'period=6M','1Y':'period=1A','All':'start=2016-01-01'}[S.pvRange],key=S.pvRange,c=S.pvCache[key];
      if(c&&Date.now()-c.t<5*60e3)data=c.data;
      else{
        const j=await req(TRADE,'/account/portfolio/history?timeframe=1D&'+per);
        data=(j.timestamp||[]).map((t,i)=>({d:new Date(t*1000).toISOString().slice(0,10),c:j.equity[i]})).filter(x=>x.c>0);
        S.pvCache[key]={t:Date.now(),data};
      }
    }else data=await(S.pvRange==='1D'||S.pvRange==='1W'?ledgerIntra(S.pvRange):ledgerSeries());
    if(my!==pvTok||S.mode!==mode)return;
    S.pv=data;S.pvKind=(S.pvRange==='1D'||S.pvRange==='1W')?'i':'d';S.pvMsg='';
  }catch(e){if(my!==pvTok)return;S.pv=[];S.pvMsg=e.message}
  drawPV();
}
function pvView(){
  const d=S.pv;if(!d.length||S.mode==='alpaca')return d;
  const intra=S.pvRange==='1D'||S.pvRange==='1W';
  if(intra!==(S.pvKind==='i'))return [];
  if(intra)return d;
  const cut=new Date(Date.now()-PVR[S.pvRange]*864e5).toISOString().slice(0,10),v=d.filter(x=>x.d>=cut);
  return v.length>=2?v:d.slice(-2);
}
$('#pvr').innerHTML=Object.keys(PVR).map(r=>`<button class="btn" data-r="${r}">${r}</button>`).join('');
$('#pvr').onclick=e=>{const r=e.target.dataset.r;if(r){S.pvRange=r;S.pvx=null;store.set('sm.pvr',r);drawPV();updatePV()}};
function drawPV(){
  document.querySelectorAll('#pvr button').forEach(b=>b.classList.toggle('on',b.dataset.r===S.pvRange));
  const dv=pvView(),d=vxSlice(dv,S.pvx),a=d[0],z=d[d.length-1];
  if(d.length>=2){const ch=z.c-a.c;$('#pvnow').innerHTML=usd(z.c)+' <span class="'+cls(ch)+'" style="font-size:14px">'+sg(ch)+' ('+pc(a.c?ch/a.c*100:0)+')'+(S.pvx&&S.pvx.n<dv.length-.5?' in view':' over '+S.pvRange)+'</span>';$('#pvsub').textContent=a.d+' to '+z.d}
  else{$('#pvnow').textContent='—';$('#pvsub').textContent=S.pvMsg||(S.led.length?'Loading…':'Add trades to see your portfolio value over time.')}
  const cv=$('#pvcv'),box=cv.parentElement,dpr=window.devicePixelRatio||1,W=box.clientWidth,H=box.clientHeight;
  if(!W||!H)return;
  cv.width=W*dpr;cv.height=H*dpr;
  const g=cv.getContext('2d');g.scale(dpr,dpr);g.clearRect(0,0,W,H);
  if(d.length<2)return;
  g.font='12px ui-monospace,Consolas,monospace';
  const P={l:10,r:76,t:12,b:26};
  let lo=Math.min(...d.map(x=>x.c)),hi=Math.max(...d.map(x=>x.c));const pad=(hi-lo||1)*.08;lo-=pad;hi+=pad;
  const X=i=>P.l+(W-P.l-P.r)*i/(d.length-1),Y=v=>P.t+(H-P.t-P.b)*(1-(v-lo)/(hi-lo));
  pvGeo={P,W,n:d.length};
  if(d[0].d.length>10){
    const hs=(W-P.l-P.r)/(d.length-1)/2;let i0=-1;
    const fl=(a,b,ty)=>{
      const x0=Math.max(P.l,X(a)-hs),x1=Math.min(W-P.r,X(b)+hs);
      g.fillStyle=ty===1?'rgba(88,166,255,.11)':'rgba(176,133,245,.12)';g.fillRect(x0,P.t,x1-x0,H-P.t-P.b);
      g.strokeStyle='#3a3a3a';g.lineWidth=1;g.setLineDash([2,3]);
      [x0,x1].forEach(x=>{if(x>P.l+1&&x<W-P.r-1){g.beginPath();g.moveTo(Math.round(x)+.5,P.t);g.lineTo(Math.round(x)+.5,H-P.b);g.stroke()}});
      g.setLineDash([]);
    };
    {let ty=0;d.forEach((p,i)=>{const t=sessOf(p);if(t!==ty){if(ty&&i0>=0)fl(i0,i-1,ty);i0=t?i:-1;ty=t}});if(ty&&i0>=0)fl(i0,d.length-1,ty)}
  }
  g.strokeStyle='#1c1c1c';g.fillStyle='#7d7d7d';g.lineWidth=1;g.textAlign='left';
  for(let i=0;i<=4;i++){const v=lo+(hi-lo)*i/4,y=Math.round(Y(v))+.5;g.beginPath();g.moveTo(P.l,y);g.lineTo(W-P.r,y);g.stroke();g.fillText(Math.round(v).toLocaleString(),W-P.r+8,y+4)}
  for(let i=0;i<4;i++){const k=Math.round((d.length-1)*i/3);g.textAlign=i===0?'left':i===3?'right':'center';g.fillText(d[k].d.length>10?(S.pvRange==='1D'?d[k].d.slice(11):d[k].d.slice(5)):d[k].d,X(k),H-8)}
  g.beginPath();d.forEach((p,i)=>i?g.lineTo(X(i),Y(p.c)):g.moveTo(X(i),Y(p.c)));
  g.strokeStyle=z.c>=a.c?'#00d26a':'#ff4d4f';g.lineWidth=1.75;g.lineJoin='round';g.stroke();
  if(pvHover>=0&&pvHover<d.length){
    const p=d[pvHover],x=X(pvHover),y=Y(p.c);
    g.strokeStyle='#555';g.lineWidth=1;g.beginPath();g.moveTo(x,P.t);g.lineTo(x,H-P.b);g.stroke();
    g.fillStyle='#fff';g.fillRect(x-3,y-3,6,6);
    const txt=p.d+'   '+usd(p.c),w=g.measureText(txt).width+16,bx=Math.min(Math.max(x-w/2,P.l),W-P.r-w);
    g.fillStyle='#0d0d0d';g.fillRect(bx,P.t,w,24);g.strokeStyle='#333';g.strokeRect(bx+.5,P.t+.5,w-1,23);
    g.fillStyle='#e8e8e8';g.textAlign='left';g.fillText(txt,bx+8,P.t+16);
  }
}
$('#pvcv').onmousemove=e=>{
  if(!pvGeo.n)return;const r=e.target.getBoundingClientRect(),{P,W,n}=pvGeo;
  pvHover=Math.max(0,Math.min(n-1,Math.round((e.clientX-r.left-P.l)/(W-P.l-P.r)*(n-1))));drawPV();
};
$('#pvcv').onmouseleave=()=>{pvHover=-1;drawPV()};

const PIE=['#4ea1ff','#00d26a','#e0b341','#ff6f91','#b085f5','#2ec4b6','#ff9f45','#9aa5b1','#7bd88f','#f25f5c','#5c7cfa','#c9a227'];
function drawPie(){
  const bar=$('#allocbar'),leg=$('#pieleg');
  const items=S.pos.map(p=>({n:p.symbol,v:Math.max(0,+p.market_value)})).filter(x=>x.v>0).sort((a,b)=>b.v-a.v);
  const cash=S.acct?+S.acct.cash:0;if(cash>0)items.push({n:'Cash',v:cash,cash:1});
  const tot=items.reduce((t,x)=>t+x.v,0);
  if(!tot){bar.innerHTML='';leg.innerHTML='<div class="empty">Nothing to show yet.</div>';return}
  items.forEach((x,i)=>{x.c=x.cash?'#5a5a5a':PIE[i%PIE.length];x.p=x.v/tot*100});
  bar.innerHTML=items.map(x=>`<div class="seg2" style="width:${x.p}%;background:${x.c};color:${x.cash?'#fff':'#000'}" title="${esc(x.n)} ${x.p.toFixed(1)}%">${x.p>=4?'<span>'+(x.p>=9?esc(x.n)+' ':'')+x.p.toFixed(1)+'%</span>':''}</div>`).join('');
  leg.innerHTML=items.map(x=>`<div class="lg"><i style="background:${x.c}"></i><b>${esc(x.n)}</b><span class="num">${x.p.toFixed(1)}%</span><span class="num mu">${usd(x.v)}</span></div>`).join('');
}

/* ---------- Heatmap tab: holdings or market ---------- */
/*PURE3-START*/
function squarify(items,x,y,w,h){
  const out=[],tot=items.reduce((t,i)=>t+i.v,0);if(!tot)return out;
  const areas=items.map(i=>i.v/tot*w*h);let i=0;
  while(i<items.length){
    const side=Math.min(w,h);
    const worst=(a,b,sum)=>{let mx=0,mn=1e18;for(let k=a;k<b;k++){mx=Math.max(mx,areas[k]);mn=Math.min(mn,areas[k])}return Math.max(side*side*mx/(sum*sum),sum*sum/(side*side*mn))};
    let j=i+1,sum=areas[i];
    while(j<items.length){const s2=sum+areas[j];if(worst(i,j+1,s2)<=worst(i,j,sum)){sum=s2;j++}else break}
    if(w>=h){const cw=sum/h;let cy=y;for(let k=i;k<j;k++){const ch=areas[k]/cw;out.push({...items[k],x,y:cy,w:cw,h:ch});cy+=ch}x+=cw;w-=cw}
    else{const rh=sum/w;let cx=x;for(let k=i;k<j;k++){const cw2=areas[k]/rh;out.push({...items[k],x:cx,y,w:cw2,h:rh});cx+=cw2}y+=rh;h-=rh}
    i=j;
  }
  return out;
}
function layoutTree(nodes,x,y,w,h,depth,out){
  squarify(nodes,x,y,w,h).forEach(r=>{
    if(!r.kids){out.tiles.push(r);return}
    const hd=depth===0&&r.w>70&&r.h>40?15:0,pad=depth===0?2:1;
    out.groups.push({name:r.name,x:r.x,y:r.y,w:r.w,hd});
    const nw=r.w-2*pad,nh=r.h-hd-2*pad;
    if(nw>2&&nh>2)layoutTree(r.kids,r.x+pad,r.y+hd+pad,nw,nh,depth+1,out);
  });
}
function buildTree(rows){
  const sm={};
  rows.forEach(r=>{
    const s=sm[r.sec]||(sm[r.sec]={name:r.sec,im:{},v:0}),i=s.im[r.ind]||(s.im[r.ind]={name:r.ind,kids:[],v:0});
    i.kids.push(r);i.v+=r.v;s.v+=r.v;
  });
  return Object.values(sm).map(s=>{
    s.kids=Object.values(s.im).sort((a,b)=>b.v-a.v);s.kids.forEach(i=>i.kids.sort((a,b)=>b.v-a.v));delete s.im;return s;
  }).sort((a,b)=>b.v-a.v);
}
/*PURE3-END*/
const SCR='https://data.alpaca.markets/v1beta1/screener/stocks';
/*UNIV-START*/
/* Built-in S&P 500-style list: sector, industry and approximate market cap in $B. Sizes are static estimates, not live. */
const UNIV_SRC={
'Technology':{
 'Semiconductors':'NVDA:4300 AVGO:1500 AMD:280 QCOM:170 TXN:170 MU:170 AMAT:160 LRCX:150 KLAC:130 ADI:120 INTC:110 MRVL:70 NXPI:55 MPWR:40 MCHP:35 TER:25 ON:22',
 'Software':'MSFT:3800 ORCL:650 PLTR:400 CRM:250 INTU:190 NOW:190 ADBE:150 PANW:130 CRWD:110 SNPS:85 CDNS:85 FTNT:75 WDAY:60 ADSK:60 ROP:55 DDOG:45 PTC:25',
 'Hardware':'AAPL:3500 CSCO:270 ANET:150 APH:150 DELL:90 TEL:55 GLW:45 HPQ:28 HPE:28 STX:25 WDC:25 SMCI:25 NTAP:22',
 'IT Services':'IBM:260 ACN:200 CTSH:35'},
'Communication':{
 'Interactive Media':'GOOGL:2400 META:1800',
 'Entertainment':'NFLX:500 DIS:200 TTWO:45 LYV:30',
 'Telecom & Cable':'TMUS:260 T:190 VZ:180 CMCSA:130 CHTR:40'},
'Consumer Cyclical':{
 'Internet Retail':'AMZN:2400 EBAY:40',
 'Autos':'TSLA:1100 GM:55 F:45',
 'Home Improvement':'HD:400 LOW:140',
 'Restaurants':'MCD:220 SBUX:110 CMG:70 YUM:40 DRI:25',
 'Specialty Retail':'TJX:150 ORLY:90 AZO:60 ROST:50 ULTA:22',
 'Apparel':'NKE:100 LULU:30',
 'Travel & Leisure':'BKNG:170 DASH:100 ABNB:80 MAR:80 RCL:70 HLT:65 CCL:35 EXPE:30'},
'Consumer Defensive':{
 'Retail':'WMT:800 COST:420 TGT:45 KR:45 DG:20 DLTR:20',
 'Household':'PG:360 CL:70 KMB:45 EL:30',
 'Beverages':'KO:300 PEP:200 MNST:60 KDP:45 STZ:30',
 'Tobacco':'PM:270 MO:100',
 'Food':'MDLZ:85 GIS:35 HSY:40 SYY:40'},
'Financials':{
 'Banks':'JPM:800 BAC:350 WFC:260 C:190 PNC:75 USB:70 TFC:55',
 'Capital Markets':'MS:250 GS:220 BX:190 SCHW:170 BLK:160 SPGI:150 KKR:120 ICE:100 CME:100 MCO:90',
 'Insurance':'BRK.B:1050 PGR:150 CB:110 AON:85 TRV:60 MET:55 ALL:55 AIG:45',
 'Payments':'V:650 MA:520 AXP:230 COF:130 HOOD:80 COIN:70 PYPL:65'},
'Health Care':{
 'Pharma':'LLY:750 JNJ:430 ABBV:380 MRK:220 AMGN:160 PFE:150 GILD:140 BMY:100',
 'Biotech':'VRTX:110 REGN:65',
 'Managed Care':'UNH:300 CVS:85 CI:85 ELV:80 HUM:30',
 'Devices':'ABT:230 ISRG:190 SYK:150 BSX:150 MDT:120 EW:45',
 'Tools & Services':'TMO:200 DHR:150 HCA:90 MCK:80'},
'Industrials':{
 'Aerospace & Defense':'GE:300 RTX:200 BA:150 LMT:110 GD:80 HWM:80 NOC:75 LHX:50',
 'Machinery':'CAT:220 HON:140 DE:130 ETN:130 PH:90 EMR:75 ITW:75',
 'Transportation':'UBER:190 UNP:140 UPS:90 FDX:65 CSX:65 NSC:55 DAL:40',
 'Services':'ADP:120 WM:90 CTAS:85 RSG:70 VRSK:40'},
'Energy':{
 'Oil & Gas':'XOM:480 CVX:270 COP:125 EOG:65 OXY:45',
 'Refining & Services':'SLB:60 PSX:50 MPC:50 VLO:45',
 'Midstream':'WMB:70 KMI:60 OKE:50'},
'Utilities':{
 'Electric':'NEE:150 SO:100 CEG:100 DUK:95 VST:60 AEP:55 D:50 SRE:50 EXC:45 XEL:40'},
'Real Estate':{
 'REITs':'PLD:100 WELL:100 AMT:95 EQIX:80 DLR:60 SPG:60 O:50 PSA:50 CCI:45'},
'Materials':{
 'Chemicals':'LIN:220 SHW:90 ECL:75 APD:65 DD:30 DOW:25',
 'Metals & Mining':'FCX:60 NEM:60 NUE:30'}
};
const UNI=[],LOOK={};
for(const sec in UNIV_SRC)for(const ind in UNIV_SRC[sec])UNIV_SRC[sec][ind].split(' ').forEach(t=>{const [sym,cap]=t.split(':');UNI.push({sym});LOOK[sym]={sec,ind,cap:+cap}});
/*UNIV-END*/
async function snapsSafe(list){
  try{
    const raw=await req(DATA,'/stocks/snapshots?'+new URLSearchParams({symbols:list.join(','),feed:'iex'}));
    return await nightOverlay(raw.snapshots||raw,list);
  }catch(e){
    if(!/symbol/i.test(e.message))throw e;
    if(list.length<2)return {};
    const m=list.length>>1,[a,b]=await Promise.all([snapsSafe(list.slice(0,m)),snapsSafe(list.slice(m))]);
    return {...a,...b};
  }
}
async function snapsMany(syms){
  const parts=[];for(let i=0;i<syms.length;i+=100)parts.push(syms.slice(i,i+100));
  return Object.assign({},...await Promise.all(parts.map(snapsSafe)));
}
S.hm={src:store.get('sm.hmsrc','hold'),uni:store.get('sm.hmuni','sectors'),size:store.get('sm.hmsize','cap'),
  watch:store.get('sm.hmwl',['AAPL','MSFT','NVDA','AMZN','GOOGL','META','TSLA','JPM','XOM','UNH']),data:[],key:'',t:0,msg:'',loading:false};
const hmColor=p=>{
  const t=Math.max(-1,Math.min(1,p/3)),a=t<0?[217,58,63]:[0,163,90],b=[42,42,42],k=Math.abs(t);
  return 'rgb('+[0,1,2].map(i=>Math.round(b[i]+(a[i]-b[i])*k)).join(',')+')';
};
const cmp=n=>n>=1e9?(n/1e9).toFixed(1)+'B':n>=1e6?(n/1e6).toFixed(1)+'M':n>=1e3?(n/1e3).toFixed(0)+'K':n.toFixed(0);
async function loadMarket(force){
  const h=S.hm,key=h.uni+(h.uni==='watch'?h.watch.join():'');
  if(h.loading||(!force&&h.key===key&&Date.now()-h.t<60e3))return;
  h.loading=true;h.msg='Loading…';
  try{
    status('Loading heatmap…');
    let syms;
    if(h.uni==='active')syms=((await req(SCR,'/most-actives?by=volume&top=60')).most_actives||[]).map(x=>x.symbol);
    else if(h.uni==='movers'){const j=await req(SCR,'/movers?top=30');syms=[...(j.gainers||[]),...(j.losers||[])].map(x=>x.symbol)}
    else if(h.uni==='sectors')syms=UNI.map(x=>x.sym);
    else syms=h.watch;
    syms=[...new Set(syms)].filter(Boolean);
    if(!syms.length)throw new Error('No symbols to show.');
    const snap=h.uni==='sectors'?await snapsMany(syms):await snaps(syms);
    h.data=syms.map(sym=>{
      const q=snap[sym]||{},i=quoteInfo(q,S.mkt),px=i.px,pv=i.prev;
      if(!px||!pv)return null;
      return {sym,px,pct:((i.close||px)/pv-1)*100,dv:px*((q.dailyBar&&q.dailyBar.v)||0),...(LOOK[sym]||{})};
    }).filter(Boolean);
    h.key=key;h.t=Date.now();h.msg=h.data.length?'':'Alpaca returned no price data for those symbols.';
    status('');
  }catch(e){h.data=[];h.msg=e.message;status(e.message)}
  h.loading=false;renderHeat();
}
function renderHeat(){
  const h=S.hm,box=$('#hmbox');
  document.querySelectorAll('#hmsrc button').forEach(b=>b.classList.toggle('on',b.dataset.s===h.src));
  document.querySelectorAll('#hmuni button').forEach(b=>b.classList.toggle('on',b.dataset.u===h.uni));
  document.querySelectorAll('#hmsize button').forEach(b=>b.classList.toggle('on',b.dataset.z===h.size));
  $('#hmctl').hidden=h.src!=='mkt';$('#hmwatch').hidden=!(h.src==='mkt'&&h.uni==='watch');
  if(!$('#t-heatmap').classList.contains('on'))return;
  const W=box.clientWidth;if(!W)return;
  box.style.height=W+'px';const H=W;
  const wl=$('#hmwl');if(document.activeElement!==wl)wl.value=h.watch.join(', ');
  let rows,note;
  if(h.src==='hold'){
    rows=S.pos.map(p=>{const k=LOOK[p.symbol]||{};return {sym:p.symbol,pct:+p.change_today*100,px:+p.current_price,v:Math.max(0,+p.market_value),sec:k.sec||'Other',ind:k.ind||'Other',note:'Value '+usd(+p.market_value)}});
    note='Size: position value. Grouped by sector where known. Color: today’s change.';
  }else{
    if(!h.data.length&&!h.loading&&!h.msg.startsWith('Alpaca returned'))loadMarket(false);
    const sz=h.uni!=='sectors'&&h.size==='cap'?'dv':h.size;
    rows=h.data.map(d=>({sym:d.sym,pct:d.pct,px:d.px,v:sz==='cap'?(d.cap||0):sz==='dv'?d.dv:1,sec:d.sec||'Other',ind:d.ind||'Other',note:sz==='cap'?'Market cap ~$'+cmp(d.cap*1e9):'Dollar volume '+cmp(d.dv)}));
    note=(sz==='cap'?'Size: approximate market cap from a built-in list (not live). ':sz==='dv'?'Size: price × volume (IEX volume on the free feed, so rough). ':'Equal-size tiles. ')+'Color: today’s change.';
  }
  $('#hmnote').textContent=note;
  rows=rows.filter(r=>r.v>0);
  if(!rows.length){box.innerHTML='<div class="empty">'+esc(h.src==='hold'?'No holdings to show yet.':h.msg||'Nothing to show.')+'</div>';return}
  const out={tiles:[],groups:[]};layoutTree(buildTree(rows),0,0,W,H,0,out);
  const tile=r=>{
    const fs=Math.max(8,Math.min(26,Math.sqrt(r.w*r.h)/5)),big=r.w>30&&r.h>16,where=r.sec==='Other'?'':'  · '+r.ind+', '+r.sec;
    return `<div class="tile" data-sym="${esc(r.sym)}" style="left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px;background:${hmColor(r.pct)}" title="${esc(r.sym+'  '+usd(r.px)+'  '+pc(r.pct)+'  '+r.note+where)}">`+
      (big?`<b style="font-size:${fs}px">${esc(r.sym)}</b>`+(r.h>fs*2.5?`<span class="num" style="font-size:${Math.max(9,fs*.62)}px">${pc(r.pct)}</span>`:''):'')+'</div>';
  };
  box.innerHTML=out.groups.filter(g=>g.hd).map(g=>`<div class="gl" style="left:${g.x+4}px;top:${g.y+2}px;max-width:${g.w-8}px">${esc(g.name)}</div>`).join('')+out.tiles.map(tile).join('');
}
$('#hmsrc').onclick=e=>{const v=e.target.dataset.s;if(v){S.hm.src=v;store.set('sm.hmsrc',v);renderHeat()}};
$('#hmuni').onclick=e=>{const v=e.target.dataset.u;if(v){S.hm.uni=v;S.hm.data=[];S.hm.msg='';store.set('sm.hmuni',v);renderHeat()}};
$('#hmsize').onclick=e=>{const v=e.target.dataset.z;if(v){S.hm.size=v;store.set('sm.hmsize',v);renderHeat()}};
$('#hmref').onclick=()=>loadMarket(true);
$('#hmwlsave').onclick=()=>{
  const list=[...new Set($('#hmwl').value.toUpperCase().split(/[\s,]+/).filter(x=>/^[A-Z.\-]{1,6}$/.test(x)))];
  if(!list.length){status('Enter at least one symbol.');return}
  S.hm.watch=list;S.hm.data=[];S.hm.msg='';store.set('sm.hmwl',list);loadMarket(true);
};
$('#hmbox').onclick=e=>{const t=e.target.closest('.tile');if(t){showTab('charts');pick(t.dataset.sym)}};
setInterval(()=>{if(!document.hidden&&S.mkt.s!=='closed'&&S.hm.src==='mkt'&&$('#t-heatmap').classList.contains('on'))loadMarket(true)},60000);

/* ---------- Company name next to the chart symbol ---------- */
S.names=store.get('sm.names',{});S.nameMiss={};
const cleanName=n=>String(n||'').replace(/\s+(Common Stock|Common Shares|Ordinary Shares)$/i,'').trim();
async function companyName(sym){
  if(S.names[sym])return S.names[sym];
  const a=S.assets&&S.assets.find(x=>x.s===sym);
  let n=a&&a.n?cleanName(a.n):'';
  if(!n&&!S.nameMiss[sym]){
    try{n=cleanName((await req(TRADE,'/assets/'+encodeURIComponent(sym))).name)}catch(e){S.nameMiss[sym]=1}
  }
  if(n){S.names[sym]=n;store.set('sm.names',S.names)}
  return n;
}
async function showName(sym){
  $('#csym').innerHTML=esc(sym)+'<span class="mu" id="cname" style="font-weight:400;font-size:13px;margin-left:10px"></span>';
  const n=await companyName(sym);
  const el=$('#cname');if(S.sel===sym&&el)el.textContent=n;
}

/* ---------- Collapsible sections on the Holdings tab ---------- */
(function(){
  const st=store.get('sm.collapsed',{}),secs=[];
  [...$('#t-holdings').children].flatMap(el=>el.id==='orderwrap'?[...el.children]:[el]).forEach(el=>{
    if(el.tagName==='H2'&&el.nextElementSibling)secs.push([el,el.nextElementSibling]);
    else if(el.classList.contains('bar')&&el.querySelector('h2')&&el.nextElementSibling)secs.push([el.querySelector('h2'),el.nextElementSibling]);
    else if(el.classList.contains('panel')){const b=el.querySelector(':scope > .bar > strong'),w=el.querySelector(':scope > .wrap');if(b&&w)secs.push([b,w])}
  });
  secs.forEach(([head,body])=>{
    const key=head.textContent.trim(),btn=document.createElement('button');
    btn.className='chev';
    const set=c=>{body.hidden=c;btn.textContent=c?'▸':'▾';btn.setAttribute('aria-expanded',String(!c));btn.setAttribute('aria-label',(c?'Expand ':'Collapse ')+key)};
    set(!!st[key]);
    btn.onclick=()=>{const c=!body.hidden;set(c);st[key]=c;store.set('sm.collapsed',st);if(!c)requestAnimationFrame(()=>{drawPV();drawPie()})};
    head.prepend(btn);
    head.style.cursor='pointer';
    head.addEventListener('click',e=>{if(e.target.closest('button,a,input,select'))return;btn.click()});
  });
})();

/* ---------- Transaction search + request-rate readout ---------- */
function txMatch(o){
  const q=($('#txq').value||'').trim().toLowerCase();if(!q)return true;
  const k=LOOK[o.symbol]||{};
  return [o.symbol,(S.names&&S.names[o.symbol])||'',k.sec||'',k.ind||'',o.side,o.type,o.status,o.date||(o.submitted_at||'').slice(0,10)].join(' ').toLowerCase().includes(q);
}
function txInfo(){const q=$('#txq').value.trim();$('#txn').textContent=q?S.orders.filter(txMatch).length+' of '+S.orders.length:''}
let txT;$('#txq').oninput=()=>{clearTimeout(txT);txT=setTimeout(render,120)};
const showRpm=()=>{const now=Date.now();while(REQS.length&&REQS[0]<now-6e4)REQS.shift();$('#rpm').textContent=REQS.length+' req/min'};
setInterval(showRpm,2000);

/* ---------- Market clock (Alpaca calendar), sessions, closing prices ---------- */
/*PURE5-START*/
const saved=store.get('sm.cal',{}),CAL={days:saved.days||{},from:saved.from||'',to:saved.to||'',t:saved.t||0};
const addDays=(d,n)=>new Date(Date.parse(d+'T12:00:00Z')+n*864e5).toISOString().slice(0,10);
function etMs(date,time){let g=Date.parse(date+'T'+time+':00Z')+5*36e5;if(etp(g).time!==time)g-=36e5;return g}
function isTradingDay(date){
  if(CAL.from&&date>=CAL.from&&date<=CAL.to)return !!CAL.days[date];
  const w=new Date(date+'T12:00:00Z').getUTCDay();return w>0&&w<6;
}
const dayHours=date=>CAL.days[date]||{o:'09:30',c:'16:00'};
function marketState(ms=Date.now()){
  const e=etp(ms),t0=e.time;
  /* overnight (Alpaca 24/5, 23/5 from Dec 6 2026): 8 PM to 4 AM ET, evenings before a trading day */
  const night=(t0>='20:00'&&isTradingDay(addDays(e.date,1)))||(t0<'04:00'&&isTradingDay(e.date));
  if(!isTradingDay(e.date))return night?{s:'night',date:e.date}:{s:'closed',date:e.date};
  const h=dayHours(e.date),t=e.time;
  if(night)return {s:'night',date:e.date,o:h.o,c:h.c};
  return {s:t<'04:00'?'closed':t<h.o?'pre':t<h.c?'regular':t<'20:00'?'post':'closed',date:e.date,o:h.o,c:h.c};
}
function isRegular(ms){const e=etp(ms);if(!isTradingDay(e.date))return false;const h=dayHours(e.date);return e.time>=h.o&&e.time<h.c}
function isRegBar(b){const h=dayHours(b.d.slice(0,10)),t=b.d.slice(11);return t>=h.o&&t<h.c}
function sessOf(b){const h=dayHours(b.d.slice(0,10)),t=b.d.slice(11);return t<h.o?1:t<h.c?0:2}
function quoteInfo(q,st){
  const last=q.latestTrade&&q.latestTrade.p,lt=q.latestTrade&&q.latestTrade.t?Date.parse(q.latestTrade.t):0,db=q.dailyBar,pb=q.prevDailyBar;
  if(!db||!db.c)return {px:last};
  const dbDay=db.t?etp(Date.parse(db.t)).date:'',today=etp(Date.now()).date;
  if(dbDay===today&&st&&st.s==='regular'){
    const px=last||db.c,pv=(pb&&pb.c)||db.c;
    return {px,close:null,prev:pv,pct:pv?(px-pv)/pv*100:0,ext:null,extPct:null};
  }
  const close=db.c,prev=(pb&&pb.c)||close,ext=last&&last!==close&&lt>etMs(dbDay,dayHours(dbDay).c)+3e4?last:null;
  return {px:ext||close,close,prev,pct:prev?(close-prev)/prev*100:0,ext,extPct:ext?(ext-close)/close*100:null};
}
/*PURE5-END*/
const isLive=st=>st!=='closed'&&st!=='night';
async function nightOverlay(map,list){
  if(S.mkt.s!=='night'||!list.length)return map;
  try{
    const r=await req(DATA,'/stocks/trades/latest?'+new URLSearchParams({symbols:list.join(','),feed:'overnight'}));
    const tr=r.trades||{};
    for(const k in tr){if(tr[k]&&tr[k].p){map[k]=map[k]||{};map[k].latestTrade={p:tr[k].p,t:tr[k].t,s:tr[k].s}}}
  }catch(_){}
  return map;
}
S.mkt=marketState();
async function ensureCalendar(){
  const e=etp(Date.now()).date;
  if(CAL.from&&CAL.from<=addDays(e,-3)&&CAL.to>=addDays(e,5)&&Date.now()-CAL.t<12*36e5)return;
  try{
    const a=await req(TRADE,'/calendar?start='+addDays(e,-14)+'&end='+addDays(e,21));
    const hm=v=>/^\d{4}$/.test(v)?v.slice(0,2)+':'+v.slice(2):v,days={};
    (a||[]).forEach(x=>{if(x.date&&x.open&&x.close)days[x.date]={o:hm(x.open),c:hm(x.close)}});
    if(Object.keys(days).length){CAL.days=days;CAL.from=addDays(e,-14);CAL.to=addDays(e,21);CAL.t=Date.now();store.set('sm.cal',{days,from:CAL.from,to:CAL.to,t:CAL.t})}
  }catch(err){}
  S.mkt=marketState();showMkt();
}
function nextSession(){
  const now=Date.now(),e=etp(now).date;
  for(let k=0;k<12;k++){
    const d=addDays(e,k);
    if(isTradingDay(d)&&etMs(d,'04:00')>now){const p=addDays(d,-1),pre=etMs(p,'20:00')>now,x=pre?p:d;return new Date(x+'T12:00:00Z').toLocaleDateString('en-US',{weekday:'short',timeZone:'UTC'})+(pre?' 8:00 PM ET':' 4:00 AM ET')}
  }
  return 'the next session';
}
function showMkt(){
  const m=S.mkt,el=$('#mkt');if(!el)return;
  const L={regular:['● Market open','var(--up)'],pre:['◐ Pre-market','var(--ac)'],post:['◐ After hours','var(--ac)'],night:['◐ Overnight','var(--ac)'],closed:['○ Market closed','var(--mu)']}[m.s];
  el.innerHTML='<span style="color:'+L[1]+'">'+L[0]+'</span>'+(m.s==='closed'?' <span class="mu" title="The page stops polling Alpaca while the market is closed">· updates resume '+esc(nextSession())+'</span>':'');
}
setInterval(()=>{
  S.mkt=marketState();showMkt();
  if(PLAT.stream)liveSync();else if(!isLive(S.mkt.s)&&WS.ws&&WS.ws.readyState<2)WS.ws.close();
  ensureCalendar();
},15000);
ensureCalendar();showMkt();

/* ---------- Intraday portfolio value helpers ---------- */
/*PURE6-START*/
function selectDays(bars,rng){
  const days=[...new Set(Object.values(bars).flatMap(a=>a.map(b=>b.day)))].sort();
  if(!days.length)return bars;
  const keep=new Set(rng==='1D'?[days[days.length-1]]:days.slice(-5)),ld=days[days.length-1];
  if(rng==='1D'&&days.length>1&&!Object.values(bars).some(a=>a.some(b=>b.day===ld&&isRegBar(b))))keep.add(days[days.length-2]);
  const out={};for(const s in bars)out[s]=bars[s].filter(b=>keep.has(b.day));
  return out;
}
function valueSeriesIntra(bars,daily){
  const ev=[...S.led].sort(ord);
  const keys=[...new Set(Object.values(bars).flatMap(a=>a.map(b=>b.d)))].sort();
  if(!ev.length||!keys.length)return [];
  const evKey=t=>{const e=etp(Date.parse((t.ts||t.date+' 12:00:00').replace(' ','T')+'Z'));return e.date+' '+e.time};
  let cash=S.cash0,ei=0;const sh={},last={},ptr={},out=[];
  const apply=t=>{
    if(t.side==='deposit'||t.side==='dividend')cash+=t.amount;
    else if(t.side==='withdraw')cash-=t.amount;
    else if(t.side==='split'){sh[t.symbol]=(sh[t.symbol]||0)*t.ratio;if(last[t.symbol])last[t.symbol]/=t.ratio}
    else if(t.side==='buy'){sh[t.symbol]=(sh[t.symbol]||0)+t.shares;cash-=t.shares*t.price+t.fee;last[t.symbol]=t.price}
    else{sh[t.symbol]=Math.max(0,(sh[t.symbol]||0)-t.shares);cash+=t.shares*t.price-t.fee;last[t.symbol]=t.price}
  };
  while(ei<ev.length&&evKey(ev[ei])<keys[0])apply(ev[ei++]);
  const day0=keys[0].slice(0,10);
  for(const s in daily){const a=daily[s];for(let i=a.length-1;i>=0;i--)if(a[i].d<day0){last[s]=a[i].c;break}}
  for(const k of keys){
    while(ei<ev.length&&evKey(ev[ei])<=k)apply(ev[ei++]);
    let v=cash;
    for(const s in sh){
      if(!sh[s])continue;const a=bars[s];
      if(a&&a.length){let q=ptr[s]||0;while(q+1<a.length&&a[q+1].d<=k)q++;ptr[s]=q;if(a[q].d<=k)last[s]=a[q].c}
      v+=sh[s]*(last[s]||0);
    }
    out.push({d:k,c:v});
  }
  return out;
}
function applyTradeTo(v,k,m){
  if(!v.length)return;
  const px=m.p,ts=Date.parse(m.t),iv=IVL[k],last=v[v.length-1];
  if(iv.ms<864e5){
    if(ts>=last.ts+iv.ms){const t0=last.ts+Math.floor((ts-last.ts)/iv.ms)*iv.ms,e=etp(t0);v.push({ts:t0,day:e.date,d:e.date+' '+e.time,o:px,h:px,l:px,c:px,v:m.s})}
    else if(ts>=last.ts){last.c=px;last.h=Math.max(last.h,px);last.l=Math.min(last.l,px)}
  }else if(isRegular(ts)){
    const e=etp(ts);
    if(e.date===last.day||k==='1W'){last.c=px;last.h=Math.max(last.h,px);last.l=Math.min(last.l,px)}
    else v.push({ts,day:e.date,d:e.date,o:px,h:px,l:px,c:px,v:m.s});
  }
}
/*PURE6-END*/

/* ---------- Multi-chart view inside the Charts tab (up to 20 charts, 5 wide by 4 tall) ---------- */
/*PURE7-START*/
const LAY={1:[1,1],2:[2,1],4:[2,2],6:[3,2],9:[3,3],12:[4,3],16:[4,4],20:[5,4]};
const MC_RG=['1D','5D','1M','3M','6M','1Y','5Y'],MC_IV=['auto',...Object.keys(IVL)];
const MC_DEF=['SPY','QQQ','DIA','IWM','AAPL','MSFT','NVDA','AMZN','GOOGL','META','TSLA','AMD','NFLX','JPM','V','XOM','UNH','COST','AVGO','LLY','WMT','HD'];
const MC=Object.assign({n:20,cfg:[]},store.get('sm.mc2',{}));
if(!LAY[MC.n])MC.n=20;
MC.panels=[];MC.t=0;S.multi=false;
const mcSave=()=>store.set('sm.mc2',{n:MC.n,cfg:MC.cfg});
function ivlOf(rng,ivl){
  const auto=AUTO[rng]||'1D';
  if(ivl==='auto'||!IVL[ivl])return auto;
  const est=SESS[rng]*IVL[ivl].per;
  return est>20000||est<2?auto:ivl;
}
function mcCfg(){
  const base=[...S.pos.map(p=>p.symbol),...MC_DEF],used=new Set(MC.cfg.map(c=>c&&c.sym).filter(Boolean));
  for(let i=0;i<20;i++){
    const c=MC.cfg[i]||(MC.cfg[i]={sym:'',rng:'1D',ivl:'auto',st:'candle'});
    if(!c.sym){const x=base.find(y=>!used.has(y));if(x){c.sym=x;used.add(x)}}
  }
}
/*PURE7-END*/
function mcHead(p){
  const v=p.view,q=p.el.querySelector('.mcq');
  if(!v||v.length<2){q.textContent='';return}
  const a=v[0].c,z=v[v.length-1].c;
  q.innerHTML=usd(z)+' <span class="'+cls(z-a)+'">'+pc((z-a)/a*100)+'</span>';
}
function mcName(p){
  const el=p.el.querySelector('.mcn');el.textContent='';
  if(p.sym)companyName(p.sym).then(nm=>{if(MC.panels.includes(p))el.textContent=nm});
}
function mcCtl(p){
  const c=MC.cfg[p.i],el=p.el;
  el.querySelector('.mcs').value=c.sym||'';
  el.querySelector('.mcrg').value=c.rng;el.querySelector('.mciv').value=c.ivl;
  el.querySelector('.mcst').textContent=c.st==='candle'?'C':'L';
}
async function mcLoad(p,quiet){
  const c=MC.cfg[p.i],sym=c.sym,rng=c.rng,ivl=c.ivl,k=ivlOf(rng,ivl);
  p.sym=sym;
  if(!sym){p.view=[];p.err='Enter a symbol';mcHead(p);drawMini(p);return}
  try{
    const data=await getBars(sym,rng,k);
    const cur=MC.cfg[p.i];if(cur.sym!==sym||cur.rng!==rng||cur.ivl!==ivl)return;
    {
      const full=data.map(x=>({...x})),sl=sliceRange(data,rng,IVL[k].ms<864e5),vk=sym+'|'+rng+'|'+k,dl=full.length-(p.view?p.view.length:0);
      if(quiet&&p.vx&&p.vkey===vk){if(p.vx.off>0&&dl>0)p.vx.off+=dl}
      else{p.vx={n:sl.length,off:0};p.vx0={...p.vx}}
      p.k=k;p.err='';p.view=full;p.vkey=vk;
    }
  }catch(e){if(MC.cfg[p.i].sym!==sym)return;p.err=e.message;if(!quiet)p.view=[]}
  mcHead(p);drawMini(p);
}
function mcBuild(){
  mcCfg();
  const n=MC.n,[cols,rows]=LAY[n],grid=$('#mcgrid');
  grid.style.setProperty('--cols',cols);grid.style.setProperty('--rows',rows);
  $('#mclay').value=n;
  $('#mcsyms').innerHTML=[...new Set([...S.pos.map(x=>x.symbol),...UNI.map(x=>x.sym)])].map(x=>'<option value="'+x+'">').join('');
  grid.innerHTML='';MC.panels=[];
  for(let i=0;i<n;i++){
    const el=document.createElement('div');el.className='mcp';
    el.innerHTML='<div class="mch"><input class="mcs" list="mcsyms" spellcheck="false" aria-label="Symbol">'+
      '<select class="mcrg" title="Range">'+MC_RG.map(o=>'<option>'+o+'</option>').join('')+'</select>'+
      '<select class="mciv" title="Candle time frame">'+MC_IV.map(o=>'<option value="'+o+'">'+(o==='auto'?'Auto':o)+'</option>').join('')+'</select>'+
      '<button class="x mcst" title="Candles or line"></button><button class="x mco" title="Open in the main chart" aria-label="Open in the main chart">↗</button></div>'+
      '<div class="mcsub"><span class="mu mcn"></span><span class="mcq num"></span></div><div class="cvw"><canvas></canvas></div>';
    grid.appendChild(el);
    el.addEventListener('pointerdown',e=>mcSelect(i,e.shiftKey),true);
    const p={i,sym:MC.cfg[i].sym,view:[],err:'',k:'1D',hover:-1,el,cv:el.querySelector('canvas'),geo:null};
    MC.panels.push(p);mcCtl(p);
    el.querySelector('.mcs').onkeydown=e=>{if(e.key==='Enter')e.target.blur();else if(e.key==='Escape'){e.target.value=MC.cfg[i].sym||'';e.target.blur()}};
    el.querySelector('.mcs').onchange=e=>{
      const v=e.target.value.trim().toUpperCase().replace(/[^A-Z.\-]/g,'');
      e.target.value=v;MC.cfg[i].sym=v;p.sym=v;mcSave();mcName(p);p.view=[];mcLoad(p);liveSub();
    };
    el.querySelector('.mcrg').onchange=e=>{MC.cfg[i].rng=e.target.value;mcSave();p.view=[];mcLoad(p);syncDDL()};
    el.querySelector('.mciv').onchange=e=>{MC.cfg[i].ivl=e.target.value;mcSave();p.view=[];mcLoad(p);syncDDL()};
    el.querySelector('.mcst').onclick=()=>{const c=MC.cfg[i];c.st=c.st==='candle'?'line':'candle';mcSave();mcCtl(p);drawMini(p);syncDDL()};
    el.querySelector('.mco').onclick=()=>{
      const c=MC.cfg[i];if(!c.sym)return;
      S.range=c.rng;S.ivl=c.ivl;store.set('sm.ivl',c.ivl);S.fromMulti=true;setMulti(false);pick(c.sym);
    };
    p.cv.onmousemove=e=>{
      if(!p.geo)return;const r=p.cv.getBoundingClientRect(),g=p.geo;
      p.hover=Math.max(0,Math.min(g.n-1,Math.round((e.clientX-r.left-g.P.l)/(g.W-g.P.l-g.P.r)*(g.n-1))));drawMini(p);
    };
    p.cv.onmouseleave=()=>{p.hover=-1;drawMini(p)};
    bindZoom(p.cv,()=>p.view&&p.view.length>2&&p.vx&&p.geo?{vx:p.vx,len:p.view.length,geo:p.geo,reset:()=>{p.vx={...p.vx0}}}:null,()=>{mcHead(p);drawMini(p)},mkHooks(()=>({geo:p.geo,sym:p.sym,n:p.view?p.view.length:0,owner:i,redraw:()=>drawMini(p)})));
    mcName(p);mcLoad(p);
  }
  liveSub();mcSelect(MC.sel<n?MC.sel:0);
}
function mcAll(key,val){
  MC.cfg.forEach(c=>{if(c)c[key]=val});mcSave();syncDDL();
  MC.panels.forEach(p=>{mcCtl(p);if(key==='st')drawMini(p);else{p.view=[];mcLoad(p)}});
}
function setMulti(on){
  S.multi=on;$('#t-charts').classList.toggle('mcon',on);
  if(on){mcBuild()}else{liveSub();syncInd()}
  syncDDL();
  renderTabs();
  requestAnimationFrame(()=>{draw();drawMulti()});
}
function drawMulti(){if(S.multi)MC.panels.forEach(drawMini)}
function mcTrade(m){
  if(!S.multi)return;
  MC.panels.forEach(p=>{if(p.sym===m.S&&p.view&&p.view.length){const n0=p.view.length;applyTradeTo(p.view,p.k,m);vxFollow(p,n0,p.view.length);p.dirty=true}});
  if(!MC.t)MC.t=setTimeout(()=>{
    MC.t=0;
    MC.panels.forEach(p=>{if(p.dirty){p.dirty=false;if($('#t-charts').classList.contains('on')){mcHead(p);drawMini(p)}}});
  },400);
}
function drawMini(p){
  const cv=p.cv,box=cv.parentElement,dpr=window.devicePixelRatio||1,W=box.clientWidth,H=box.clientHeight;
  if(!W||!H)return;
  cv.width=W*dpr;cv.height=H*dpr;
  const g=cv.getContext('2d');g.scale(dpr,dpr);g.clearRect(0,0,W,H);g.font='10px ui-monospace,Consolas,monospace';
  let d=vxSlice(p.view||[],p.vx);
  if(!d||d.length<2){g.fillStyle='#7d7d7d';g.fillText(p.err||'Loading…',8,16);return}
  const P={l:4,r:48,t:6,b:16},cn=MC.cfg[p.i].st==='candle';let kk=1;
  if(cn){const maxC=Math.max(20,Math.floor((W-P.l-P.r)/3)),k=Math.ceil(d.length/maxC);if(k>1){d=agg(d,k);kk=k}}
  const ser=indSeries(p.view,MC.cfg[p.i].ind||[{k:'vol'}],p.vx,kk),subs=ser.filter(x=>x.pane),ovs=ser.filter(x=>!x.pane&&x.ind.k!=='vol'),hasVol=ser.some(x=>x.ind.k==='vol');
  let lo=Math.min(...d.map(x=>cn?x.l:x.c)),hi=Math.max(...d.map(x=>cn?x.h:x.c));
  {const ex=indExt(ovs);if(ex){lo=Math.min(lo,ex[0]);hi=Math.max(hi,ex[1])}}
  const pad=(hi-lo||1)*.08;lo-=pad;hi+=pad;
  const volH=hasVol?Math.round((H-P.t-P.b)*.22):0,subN=subs.length,subH=subN?Math.max(20,Math.min(Math.round((H-P.t-P.b)*.2),Math.floor((H-P.t-P.b-volH-70)/subN)-4)):0,subTot=subN*(subH+4),ph=H-P.t-P.b-volH-(hasVol?4:0)-subTot,X=i=>P.l+(W-P.l-P.r)*i/(d.length-1),Y=v=>P.t+ph*(1-(v-lo)/(hi-lo));
  p.geo={P,W,n:d.length,d,Y,lo,hi,ph};
  if(d[0].d.length>10){
    const hs=(W-P.l-P.r)/(d.length-1)/2;let i0=-1;
    const fl=(a,b,ty)=>{
      const x0=Math.max(P.l,X(a)-hs),x1=Math.min(W-P.r,X(b)+hs);
      g.fillStyle=ty===1?'rgba(88,166,255,.11)':'rgba(176,133,245,.12)';g.fillRect(x0,P.t,x1-x0,H-P.t-P.b);
      g.strokeStyle='#3a3a3a';g.lineWidth=1;g.setLineDash([2,3]);
      [x0,x1].forEach(x=>{if(x>P.l+1&&x<W-P.r-1){g.beginPath();g.moveTo(Math.round(x)+.5,P.t);g.lineTo(Math.round(x)+.5,H-P.b);g.stroke()}});
      g.setLineDash([]);
    };
    {let ty=0;d.forEach((q,i)=>{const t=sessOf(q);if(t!==ty){if(ty&&i0>=0)fl(i0,i-1,ty);i0=t?i:-1;ty=t}});if(ty&&i0>=0)fl(i0,d.length-1,ty)}
  }
  g.strokeStyle='#1c1c1c';g.fillStyle='#7d7d7d';g.lineWidth=1;g.textAlign='left';
  for(let i=0;i<=2;i++){const v=lo+(hi-lo)*i/2,y=Math.round(Y(v))+.5;g.beginPath();g.moveTo(P.l,y);g.lineTo(W-P.r,y);g.stroke();g.fillText(v.toFixed(2),W-P.r+4,y+3)}
  [0,d.length-1].forEach((k,j)=>{g.textAlign=j?'right':'left';g.fillText(d[k].d.length>10?d[k].d.slice(5):d[k].d,X(k),H-4)});
  curTag(g,p.geo,{P,W,fs:10},p.view);
  if(cn){
    const bw=Math.max(1,Math.min(8,(W-P.l-P.r)/d.length*.7));
    d.forEach((q,i)=>{
      const x=Math.round(X(i))+.5,c=q.c>=q.o?'#00d26a':'#ff4d4f',t=Y(Math.max(q.o,q.c)),b=Y(Math.min(q.o,q.c));
      g.strokeStyle=c;g.fillStyle=c;g.beginPath();g.moveTo(x,Y(q.h));g.lineTo(x,Y(q.l));g.stroke();
      g.fillRect(Math.round(x-bw/2),t,Math.max(1,Math.round(bw)),Math.max(1,b-t));
    });
  }else{
    g.beginPath();d.forEach((q,i)=>i?g.lineTo(X(i),Y(q.c)):g.moveTo(X(i),Y(q.c)));
    g.strokeStyle=d[d.length-1].c>=d[0].c?'#00d26a':'#ff4d4f';g.lineWidth=1.5;g.lineJoin='round';g.stroke();
  }
  drawOverlay(g,ovs,X,Y,{x0:P.l,x1:W-P.r,y0:P.t,y1:P.t+ph},10);
  if(hasVol){
    const vols=d.map(x=>x.v||0),vmax=Math.max(...vols),vy0=H-P.b-subTot,bw2=Math.max(1,Math.min(10,(W-P.l-P.r)/d.length*.7));
    g.strokeStyle='#1c1c1c';g.lineWidth=1;g.beginPath();g.moveTo(P.l,Math.round(vy0-volH-2)+.5);g.lineTo(W-P.r,Math.round(vy0-volH-2)+.5);g.stroke();
    if(vmax>0)d.forEach((q,i)=>{
      const up=q.o!=null?q.c>=q.o:(i?q.c>=d[i-1].c:true),h2=Math.max(1,vols[i]/vmax*(volH-4));
      g.fillStyle=up?'rgba(0,210,106,.5)':'rgba(255,77,79,.5)';g.fillRect(Math.round(X(i)-bw2/2),vy0-h2,Math.max(1,Math.round(bw2)),h2);
    });
  }
  subs.forEach((q,i)=>drawSubPane(g,q,X,H-P.b-subTot+4+i*(subH+4),subH,{P,W,fs:9}));
  drawShapes(g,p.geo,p.sym,p.i,{P,W,H,fs:10});
  if(p.hover>=0){
    const i=Math.min(p.hover,d.length-1),q=d[i],x=X(i),txt=q.d+'  '+usd(q.c),w=g.measureText(txt).width+12,bx=Math.min(Math.max(x-w/2,P.l),W-P.r-w);
    g.strokeStyle='#555';g.lineWidth=1;g.beginPath();g.moveTo(x,P.t);g.lineTo(x,H-P.b);g.stroke();
    g.fillStyle='#0d0d0d';g.fillRect(bx,P.t,w,16);g.strokeStyle='#333';g.strokeRect(bx+.5,P.t+.5,w-1,15);
    g.fillStyle='#e8e8e8';g.textAlign='left';g.fillText(txt,bx+6,P.t+11);
  }
}
$('#mclay').innerHTML=Object.keys(LAY).map(n=>'<option value="'+n+'">'+LAY[n][0]+'×'+LAY[n][1]+' ('+n+')</option>').join('');
$('#mclay').onchange=e=>{MC.n=+e.target.value;mcSave();mcBuild()};
$('#mcgo').onclick=()=>setMulti(!S.multi);
/* minimize / restore the search + holdings panel on the right of the single chart */
{const pane=$('#t-charts'),sp=$('#sbpanel'),set=m=>{pane.classList.toggle('sbmin',m);sp.classList.toggle('on',!m);sp.setAttribute('aria-pressed',String(!m));store.set('sm.sbmin',m);setTimeout(()=>window.dispatchEvent(new Event('resize')),30)};
  set(store.get('sm.sbmin',true));
  sp.onclick=()=>set(!pane.classList.contains('sbmin'));
}
$('#mcgrid').addEventListener('click',e=>{const n=e.target.closest('.mcn');if(!n)return;const p=MC.panels.find(x=>x.el.contains(n));if(p&&p.sym)openCompany(p.sym)});
let mcTick=0;
setInterval(()=>{
  if(!S.multi||document.hidden||S.mkt.s==='closed'||WS.ok||!$('#t-charts').classList.contains('on'))return;
  if(MC.panels.length>9&&(mcTick++%2))return;
  MC.panels.forEach(p=>mcLoad(p,true));
},30000);

/* ---------- Sorting for the positions table ---------- */
S.psort=store.get('sm.psort',{k:'value',dir:-1});
const COLS=[['Symbol','symbol'],['Shares','shares'],['Avg cost','avg'],['Price','price'],['Day %','daypct'],['Day P/L','daypl'],['Value','value'],['Total P/L','pl'],['Total %','plpct'],['Weight','weight']];
const SK={symbol:p=>p.symbol,shares:p=>+p.qty,avg:p=>+p.avg_entry_price,price:p=>+p.current_price,daypct:p=>+p.change_today,daypl:p=>+p.unrealized_intraday_pl,value:p=>Math.abs(+p.market_value),pl:p=>+p.unrealized_pl,plpct:p=>+p.unrealized_plpc,weight:p=>Math.abs(+p.market_value)};
function cmpP(a,b){const f=SK[S.psort.k]||SK.value,x=f(a),y=f(b);return (typeof x==='string'?x.localeCompare(y):(x-y)||0)*S.psort.dir}

/* ---------- TradingView-style zoom and pan: wheel zooms at the cursor, drag pans, double-click resets ---------- */
/*PURE8-START*/
function vxSlice(arr,vx){
  if(!vx||!arr||arr.length<3)return arr;
  const n=Math.max(2,Math.min(arr.length,Math.round(vx.n))),off=Math.max(0,Math.min(arr.length-n,Math.round(vx.off))),b=arr.length-off;
  return arr.slice(b-n,b);
}
function vxZoom(vx,len,frac,factor){
  const n=Math.min(vx.n,len),n2=Math.max(Math.min(10,len),Math.min(len,n*factor)),a=len-vx.off-n,idx=a+frac*n,a2=idx-frac*n2;
  vx.n=n2;vx.off=Math.max(0,Math.min(len-n2,len-(a2+n2)));
}
function vxPan(vx,len,dBars){const n=Math.min(vx.n,len);vx.off=Math.max(0,Math.min(len-n,vx.off+dBars))}
function vxFollow(h,n0,n1){if(h.vx&&n1>n0&&h.vx.off>0)h.vx.off+=n1-n0}
function vxRange(vx,len){const n=Math.max(2,Math.min(len,Math.round(vx.n))),off=Math.max(0,Math.min(len-n,Math.round(vx.off))),b=len-off;return {a:b-n,b}}
/*PURE8-END*/
const visibleView=()=>vxSlice(S.view,S.vx);
function bindZoom(cv,st,redraw,hooks){
  const ov=document.createElement('div');ov.className='zsel';ov.hidden=true;cv.parentElement.appendChild(ov);
  const loc=e=>{const r=cv.getBoundingClientRect();return {x:e.clientX-r.left,y:e.clientY-r.top}};
  cv.addEventListener('contextmenu',e=>e.preventDefault());
  cv.addEventListener('wheel',e=>{
    const s=st();if(!s||!s.geo)return;
    e.preventDefault();
    const r=cv.getBoundingClientRect(),g=s.geo,w=g.W-g.P.l-g.P.r,frac=Math.max(0,Math.min(1,(e.clientX-r.left-g.P.l)/w));
    if(e.shiftKey||Math.abs(e.deltaX)>Math.abs(e.deltaY))vxPan(s.vx,s.len,-(e.deltaX||e.deltaY)/w*s.vx.n);
    else vxZoom(s.vx,s.len,frac,e.deltaY>0?1.18:1/1.18);
    redraw();
  },{passive:false});
  let mode=null,drag=null,zs=null;
  const grab=e=>{try{cv.setPointerCapture&&cv.setPointerCapture(e.pointerId)}catch(_){}};
  cv.addEventListener('pointerdown',e=>{
    const s=st();if(!s||!s.geo)return;
    const l=loc(e);
    if(e.button===2){mode='zoom';zs={x0:l.x,x1:l.x};grab(e);e.preventDefault();return}
    if(e.button&&e.button!==0)return;
    if(hooks&&hooks.active()){mode='draw';grab(e);e.preventDefault();hooks.down(e,l.x,l.y);return}
    if(hooks&&hooks.pick&&hooks.pick(e,l.x,l.y)){mode='edit';grab(e);e.preventDefault();return}
    mode='pan';drag={x:e.clientX,off:s.vx.off};grab(e);cv.style.cursor='grabbing';
  });
  cv.addEventListener('pointermove',e=>{
    if(!mode){if(hooks&&hooks.hover&&e.buttons===0){const s0=st();if(s0&&s0.geo){const l0=loc(e);cv.style.cursor=hooks.hover(l0.x,l0.y)||''}}return}
    const s=st();if(!s||!s.geo)return;const l=loc(e);
    if(mode==='edit'){hooks.editMove(e,l.x,l.y);return}
    if(mode==='zoom'){
      zs.x1=l.x;const g=s.geo,a=Math.max(g.P.l,Math.min(zs.x0,zs.x1)),b=Math.min(g.W-g.P.r,Math.max(zs.x0,zs.x1));
      ov.hidden=false;ov.style.left=a+'px';ov.style.width=Math.max(0,b-a)+'px';return;
    }
    if(mode==='draw'){hooks.move(e,l.x,l.y);return}
    const g=s.geo,perBar=(g.W-g.P.l-g.P.r)/Math.max(1,s.vx.n-1);
    s.vx.off=drag.off;vxPan(s.vx,s.len,(e.clientX-drag.x)/perBar);redraw();
  });
  const end=e=>{
    const m=mode;mode=null;drag=null;cv.style.cursor='';
    if(m==='draw'){const l=loc(e);hooks.up(e,l.x,l.y);return}
    if(m==='edit'){hooks.editUp();return}
    if(m==='zoom'){
      ov.hidden=true;const s=st();
      if(s&&s.geo&&zs&&Math.abs(zs.x1-zs.x0)>=8){
        const g=s.geo,w=g.W-g.P.l-g.P.r,{a,b}=vxRange(s.vx,s.len),nv=b-a,f=x=>Math.max(0,Math.min(1,(x-g.P.l)/w));
        const i0=Math.round(f(Math.min(zs.x0,zs.x1))*(nv-1)),i1=Math.round(f(Math.max(zs.x0,zs.x1))*(nv-1));
        const a2=a+i0,n2=Math.max(Math.min(5,s.len),i1-i0+1),bb=Math.min(s.len,a2+n2);
        s.vx.n=n2;s.vx.off=Math.max(0,s.len-bb);
        redraw();
      }
      zs=null;
    }
  };
  cv.addEventListener('pointerup',end);cv.addEventListener('pointercancel',end);
  cv.addEventListener('dblclick',()=>{if(hooks&&hooks.active())return;const s=st();if(s&&s.reset){s.reset();redraw()}});
}

/* ---------- Drawing tools, indicators and undo: one toolbar shared by the single chart and the multi-chart ---------- */
S.tool='cursor';S.magnet=store.get('sm.magnet',true);S.draws={};S.draft=null;S.draftOwner=null;S.draftSym=null;S.focus=null;S.focusSym=null;S.focusOwner=null;S.dcol=store.get('sm.dcol','#ffd24a');MC.sel=MC.sel||0;
const loadDraws=sym=>S.draws[sym]||(S.draws[sym]=store.get('sm.draw.'+sym,[]));
const saveDraws=sym=>store.set('sm.draw.'+sym,S.draws[sym]||[]);
/*PURE9-START*/
function pt2data(g,x,y,snap){
  const d=g.d;if(!d||!d.length||!g.P)return null;
  const w=g.W-g.P.l-g.P.r,fi=Math.max(0,Math.min(1,(x-g.P.l)/w))*(d.length-1);
  let p=g.hi-(y-g.P.t)/g.ph*(g.hi-g.lo),ts;
  if(snap){
    const bar=d[Math.round(fi)];ts=bar.ts;
    const c=[bar.o,bar.h,bar.l,bar.c].filter(v=>v!=null),best=c.reduce((a,v)=>Math.abs(g.Y(v)-y)<Math.abs(g.Y(a)-y)?v:a,c[0]);
    if(Math.abs(g.Y(best)-y)<=16)p=best;
  }else{
    const i0=Math.floor(fi),i1=Math.min(d.length-1,i0+1);
    ts=d[i0].ts+(d[i1].ts-d[i0].ts)*(fi-i0);
  }
  return {ts,p};
}
function data2pt(g,q){
  const d=g.d,n=d?d.length:0;if(n<2||!g.P)return null;
  let fi;
  if(q.ts<=d[0].ts)fi=(q.ts-d[0].ts)/(d[1].ts-d[0].ts);
  else if(q.ts>=d[n-1].ts)fi=n-1+(q.ts-d[n-1].ts)/(d[n-1].ts-d[n-2].ts);
  else{let lo=0,hi=n-1;while(hi-lo>1){const m=(lo+hi)>>1;if(d[m].ts<=q.ts)lo=m;else hi=m}fi=lo+(q.ts-d[lo].ts)/(d[hi].ts-d[lo].ts)}
  return {x:g.P.l+(g.W-g.P.l-g.P.r)*fi/(n-1),y:g.Y(q.p)};
}
/*PURE9-END*/
/*PURE10-START*/
const FIB_LV=[0,.236,.382,.5,.618,.786,1];
function smaS(c,n){const o=new Array(c.length).fill(null);let s=0;for(let i=0;i<c.length;i++){s+=c[i];if(i>=n)s-=c[i-n];if(i>=n-1)o[i]=s/n}return o}
function emaS(c,n){const o=new Array(c.length).fill(null),k=2/(n+1);let e=0,s=0;for(let i=0;i<c.length;i++){if(i<n-1)s+=c[i];else if(i===n-1){s+=c[i];e=s/n;o[i]=e}else{e=c[i]*k+e*(1-k);o[i]=e}}return o}
function rsiS(c,n){
  const o=new Array(c.length).fill(null);if(c.length<=n)return o;
  let g=0,l=0;for(let i=1;i<=n;i++){const d=c[i]-c[i-1];if(d>=0)g+=d;else l-=d}
  g/=n;l/=n;o[n]=l===0?100:100-100/(1+g/l);
  for(let i=n+1;i<c.length;i++){const d=c[i]-c[i-1];g=(g*(n-1)+(d>0?d:0))/n;l=(l*(n-1)+(d<0?-d:0))/n;o[i]=l===0?100:100-100/(1+g/l)}
  return o;
}
function macdS(c,f,s,g){
  const ef=emaS(c,f),es=emaS(c,s),line=c.map((_,i)=>ef[i]!=null&&es[i]!=null?ef[i]-es[i]:null),sig=new Array(c.length).fill(null),i0=line.findIndex(v=>v!=null);
  if(i0>=0)emaS(line.slice(i0),g).forEach((v,j)=>{sig[i0+j]=v});
  return {line,sig,hist:line.map((v,i)=>v!=null&&sig[i]!=null?v-sig[i]:null)};
}
function bollS(c,n,m){
  const mid=smaS(c,n),up=[],lo=[];
  for(let i=0;i<c.length;i++){
    if(mid[i]==null){up.push(null);lo.push(null);continue}
    let v=0;for(let j=i-n+1;j<=i;j++)v+=(c[j]-mid[i])*(c[j]-mid[i]);
    const sd=Math.sqrt(v/n);up.push(mid[i]+m*sd);lo.push(mid[i]-m*sd);
  }
  return {mid,up,lo};
}
function vwapS(b){
  const o=new Array(b.length).fill(null);let key='',pv=0,v=0;
  b.forEach((x,i)=>{
    const k=x.d.length>10?x.d.slice(0,10):x.d.slice(0,7);
    if(k!==key){key=k;pv=0;v=0}
    const tp=(x.h+x.l+x.c)/3,vol=x.v||0;pv+=tp*vol;v+=vol;o[i]=v>0?pv/v:tp;
  });
  return o;
}
function superS(b,n,m){
  const L=b.length,st=new Array(L).fill(null),dir=new Array(L).fill(0);if(L<=n)return {st,dir};
  const tr=b.map((x,i)=>i?Math.max(x.h-x.l,Math.abs(x.h-b[i-1].c),Math.abs(x.l-b[i-1].c)):x.h-x.l);
  let atr=0;for(let i=1;i<=n;i++)atr+=tr[i];atr/=n;
  let fu=0,fl=0,d=1;
  for(let i=n;i<L;i++){
    if(i>n)atr=(atr*(n-1)+tr[i])/n;
    const hl=(b[i].h+b[i].l)/2,bu=hl+m*atr,bl=hl-m*atr;
    if(i===n){fu=bu;fl=bl;d=b[i].c>=hl?1:-1}
    else{
      const pc=b[i-1].c;
      fu=(bu<fu||pc>fu)?bu:fu;fl=(bl>fl||pc<fl)?bl:fl;
      if(d===1&&b[i].c<fl)d=-1;else if(d===-1&&b[i].c>fu)d=1;
    }
    st[i]=d===1?fl:fu;dir[i]=d;
  }
  return {st,dir};
}
const IND_DEF={
  sma:{name:'SMA',pane:0,desc:'Simple moving average',p:[['n',20]]},
  ema:{name:'EMA',pane:0,desc:'Exponential moving average',p:[['n',20]]},
  boll:{name:'Bollinger Bands',pane:0,desc:'Moving average with bands at a number of standard deviations',p:[['n',20],['m',2]]},
  vwap:{name:'VWAP',pane:0,desc:'Volume-weighted average price. Resets every session, or every month on daily bars',p:[]},
  st:{name:'Supertrend',pane:0,desc:'ATR trend line that flips when price closes through it',p:[['n',10],['m',3]]},
  vol:{name:'Volume',pane:0,desc:'Volume bars under the chart. Free-feed volume is IEX only',p:[]},
  rsi:{name:'RSI',pane:1,desc:'Relative strength index in its own pane',p:[['n',14]]},
  macd:{name:'MACD',pane:1,desc:'MACD line, signal line and histogram in their own pane',p:[['f',12],['s',26],['g',9]]}
};
function cleanInd(o){
  const d=o&&IND_DEF[o.k];if(!d)return null;
  const r={k:o.k};
  for(const [key,def] of d.p){
    let v=key==='m'?+o[key]:Math.round(+o[key]);
    if(!isFinite(v)||v<=0)v=def;
    r[key]=key==='m'?Math.min(10,Math.round(v*10)/10):Math.min(500,v);
  }
  if(r.k==='macd'&&r.f>=r.s)r.s=r.f+1;
  return r;
}
function indLabel(ind){const d=IND_DEF[ind.k];return d.name+(d.p.length?' '+d.p.map(p=>ind[p[0]]).join(' '):'')}
function indCalc(bars,list){
  const c=bars.map(x=>x.c);
  return list.map(ind=>{
    const k=ind.k,r={ind};
    if(k==='sma')r.line=smaS(c,ind.n);
    else if(k==='ema')r.line=emaS(c,ind.n);
    else if(k==='boll'){const o=bollS(c,ind.n,ind.m);r.mid=o.mid;r.up=o.up;r.lo=o.lo}
    else if(k==='vwap')r.line=vwapS(bars);
    else if(k==='st'){const o=superS(bars,ind.n,ind.m);r.st=o.st;r.dir=o.dir}
    else if(k==='rsi')r.line=rsiS(c,ind.n);
    else if(k==='macd'){const o=macdS(c,ind.f,ind.s,ind.g);r.line=o.line;r.sig=o.sig;r.hist=o.hist}
    return r;
  });
}
function alignArr(arr,a,b,k){const o=[];for(let i=a;i<b;i+=k)o.push(arr[Math.min(i+k,b)-1]);return o}
function posLevels(sh){const e=sh.a.p,dv=Math.abs(sh.b.p-e),s=sh.t==='long'?1:-1;return {entry:e,target:e+s*dv,stop:e-s*dv/2,rr:2}}
function axisPrices(sh){
  if(sh.t==='hline')return [sh.a.p];
  if(sh.t==='free'){const ps=sh.pts.map(q=>q.p);return ps.length?[Math.min(...ps),Math.max(...ps)]:[]}
  if(sh.t==='long'||sh.t==='short'){const L=posLevels(sh);return [L.entry,L.target,L.stop]}
  if(sh.t==='fib')return FIB_LV.map(lv=>fibPrice(sh,lv));
  return [sh.a.p,sh.b.p];
}
function px2data(g,x,y){
  const d=g.d,n=d.length,w=g.W-g.P.l-g.P.r,fi=(x-g.P.l)/w*(n-1);let ts;
  if(fi<=0)ts=d[0].ts+fi*(d[1].ts-d[0].ts);
  else if(fi>=n-1)ts=d[n-1].ts+(fi-(n-1))*(d[n-1].ts-d[n-2].ts);
  else{const i0=Math.floor(fi);ts=d[i0].ts+(d[i0+1].ts-d[i0].ts)*(fi-i0)}
  return {ts,p:g.hi-(y-g.P.t)/g.ph*(g.hi-g.lo)};
}
function segDist(px,py,x0,y0,x1,y1){
  const dx=x1-x0,dy=y1-y0,l=dx*dx+dy*dy;let t=l?((px-x0)*dx+(py-y0)*dy)/l:0;t=Math.max(0,Math.min(1,t));
  return Math.hypot(px-(x0+t*dx),py-(y0+t*dy));
}
const fibPrice=(sh,lv)=>sh.b.p-(sh.b.p-sh.a.p)*lv;
function shapeBox(sh,g){
  const pt=q=>data2pt(g,q);let xs=[],ys=[];
  if(sh.t==='hline'){const a=pt(sh.a);if(!a)return null;const m=(g.P.l+g.W-g.P.r)/2;return {x0:m-40,x1:m+40,y0:a.y,y1:a.y}}
  if(sh.t==='free'){sh.pts.forEach(q=>{const o=pt(q);if(o){xs.push(o.x);ys.push(o.y)}})}
  else{
    const a=pt(sh.a),b=pt(sh.b);if(!a||!b)return null;xs=[a.x,b.x];ys=[a.y,b.y];
    if(sh.t==='long'||sh.t==='short'){const L=posLevels(sh);ys.push(g.Y(L.target),g.Y(L.stop))}
    else if(sh.t==='fib')FIB_LV.forEach(lv=>ys.push(g.Y(fibPrice(sh,lv))));
  }
  if(!xs.length)return null;
  return {x0:Math.min(...xs),x1:Math.max(...xs),y0:Math.min(...ys),y1:Math.max(...ys)};
}
function hitBody(sh,g,x,y){
  const pt=q=>data2pt(g,q);
  if(sh.t==='hline'){const a=pt(sh.a);return !!a&&Math.abs(y-a.y)<=6&&x>=g.P.l&&x<=g.W-g.P.r}
  if(sh.t==='line'){const a=pt(sh.a),b=pt(sh.b);return !!a&&!!b&&segDist(x,y,a.x,a.y,b.x,b.y)<=6}
  if(sh.t==='free'){
    let prev=null;
    for(const q of sh.pts){const o=pt(q);if(!o)continue;if(prev&&segDist(x,y,prev.x,prev.y,o.x,o.y)<=6)return true;prev=o}
    return false;
  }
  const b=shapeBox(sh,g);return !!b&&x>=b.x0-3&&x<=b.x1+3&&y>=b.y0-3&&y<=b.y1+3;
}
function handlesOf(sh,g){
  const pt=q=>data2pt(g,q),out=[],add=(id,q)=>{const o=pt(q);if(o)out.push({id,x:o.x,y:o.y})};
  if(sh.t==='line'||sh.t==='fib'){add('a',sh.a);add('b',sh.b)}
  else if(sh.t==='rect'||sh.t==='range'){add('a',sh.a);add('b',sh.b);add('c',{ts:sh.a.ts,p:sh.b.p});add('d',{ts:sh.b.ts,p:sh.a.p})}
  else if(sh.t==='long'||sh.t==='short'){add('b',{ts:sh.b.ts,p:posLevels(sh).target})}
  return out;
}
function hitHandle(sh,g,x,y){
  for(const h of handlesOf(sh,g))if(Math.abs(h.x-x)<=7&&Math.abs(h.y-y)<=7)return h.id;
  return null;
}
function applyHandle(sh,id,q){
  if(sh.t==='line'||sh.t==='fib'){sh[id]={ts:q.ts,p:q.p}}
  else if(sh.t==='rect'||sh.t==='range'){
    if(id==='a'||id==='b')sh[id]={ts:q.ts,p:q.p};
    else if(id==='c'){sh.a={ts:q.ts,p:sh.a.p};sh.b={ts:sh.b.ts,p:q.p}}
    else if(id==='d'){sh.b={ts:q.ts,p:sh.b.p};sh.a={ts:sh.a.ts,p:q.p}}
  }else if(sh.t==='long'||sh.t==='short'){if(id==='b')sh.b={ts:q.ts,p:q.p}}
}
function translateShape(sh,orig,g,dx,dy){
  const mv=q=>{const o=data2pt(g,q);if(!o)return {ts:q.ts,p:q.p};const n=px2data(g,o.x+(sh.t==='hline'?0:dx),o.y+dy);return {ts:sh.t==='hline'?q.ts:n.ts,p:n.p}};
  if(sh.t==='free')sh.pts=orig.pts.map(mv);
  else{sh.a=mv(orig.a);if(orig.b)sh.b=mv(orig.b)}
}
/*PURE10-END*/
S.ind=(store.get('sm.ind',null)||[{k:'vol'}]).map(cleanInd).filter(Boolean);
if(!store.get('sm.volmig',false)){store.set('sm.volmig',true);MC.cfg.forEach(c=>{if(c&&(!c.ind||!c.ind.length))c.ind=[{k:'vol'}]});mcSave();if(!S.ind.length){S.ind=[{k:'vol'}];store.set('sm.ind',S.ind)}}
if(MC.vol){MC.cfg.forEach(c=>{if(c){c.ind=c.ind||[];if(!c.ind.some(o=>o.k==='vol'))c.ind.push({k:'vol'})}});delete MC.vol;mcSave()}
const IND_COL=['#58a6ff','#e0b341','#c678dd','#4fd1c5','#ff9f43','#9ad06a','#f78fb3','#b0b0b0'];
const INDM=new WeakMap();
function indGet(bars,list){
  if(!list||!list.length||!bars||bars.length<3)return [];
  const L=bars[bars.length-1],key=bars.length+'|'+bars[0].ts+'|'+L.c+'|'+L.h+'|'+L.l+'|'+(L.v||0)+'|'+JSON.stringify(list),m=INDM.get(bars);
  if(m&&m.key===key)return m.res;
  const res=indCalc(bars,list);INDM.set(bars,{key,res});return res;
}
function indSeries(bars,list,vx,k){
  const res=indGet(bars,list);if(!res.length)return [];
  const {a,b}=vx&&bars.length>=3?vxRange(vx,bars.length):{a:0,b:bars.length};
  return res.map((r,j)=>{
    const o={ind:r.ind,col:IND_COL[j%IND_COL.length],pane:IND_DEF[r.ind.k].pane};
    ['line','mid','up','lo','st','dir','sig','hist'].forEach(f=>{if(r[f])o[f]=alignArr(r[f],a,b,k)});
    return o;
  });
}
function indExt(ovs){
  let a=Infinity,b=-Infinity;
  ovs.forEach(s=>(s.ind.k==='boll'?[s.up,s.lo]:s.ind.k==='st'?[s.st]:[]).forEach(r=>r.forEach(v=>{if(v!=null){if(v<a)a=v;if(v>b)b=v}})));
  return a<=b?[a,b]:null;
}
const lastOf=a=>{for(let i=a.length-1;i>=0;i--)if(a[i]!=null)return a[i];return null};
function strokeSeries(g,X,Y,arr,col,dash,w){
  g.beginPath();let on=false;
  arr.forEach((v,i)=>{if(v==null){on=false;return}if(on)g.lineTo(X(i),Y(v));else{g.moveTo(X(i),Y(v));on=true}});
  g.strokeStyle=col;g.lineWidth=w||1.3;g.setLineDash(dash||[]);g.lineJoin='round';g.stroke();g.setLineDash([]);
}
function drawOverlay(g,ser,X,Y,box,fs){
  if(!ser.length)return;
  g.save();g.beginPath();g.rect(box.x0,box.y0,box.x1-box.x0,box.y1-box.y0);g.clip();
  ser.forEach(s=>{
    const k=s.ind.k;
    if(k==='sma'||k==='ema'||k==='vwap')strokeSeries(g,X,Y,s.line,s.col);
    else if(k==='boll'){
      const ix=[];s.up.forEach((v,i)=>{if(v!=null&&s.lo[i]!=null)ix.push(i)});
      if(ix.length>1){
        g.beginPath();ix.forEach((i,j)=>j?g.lineTo(X(i),Y(s.up[i])):g.moveTo(X(i),Y(s.up[i])));
        for(let j=ix.length-1;j>=0;j--)g.lineTo(X(ix[j]),Y(s.lo[ix[j]]));
        g.closePath();g.globalAlpha=.08;g.fillStyle=s.col;g.fill();g.globalAlpha=1;
      }
      strokeSeries(g,X,Y,s.up,s.col,[],1);strokeSeries(g,X,Y,s.lo,s.col,[],1);strokeSeries(g,X,Y,s.mid,s.col,[4,3],1);
    }else if(k==='st'){
      for(let i=1;i<s.st.length;i++){
        if(s.st[i]==null||s.st[i-1]==null||s.dir[i]!==s.dir[i-1])continue;
        g.beginPath();g.moveTo(X(i-1),Y(s.st[i-1]));g.lineTo(X(i),Y(s.st[i]));g.strokeStyle=s.dir[i]>0?'#00d26a':'#ff4d4f';g.lineWidth=1.6;g.stroke();
      }
    }
  });
  g.restore();
  g.font=fs+'px ui-monospace,Consolas,monospace';g.textAlign='left';
  ser.forEach((s,j)=>{g.fillStyle=s.col;g.fillText(indLabel(s.ind),box.x0+4,box.y0+fs+1+j*(fs+2))});
}
function drawSubPane(g,s,X,y0,h,cx){
  const {P,W,fs}=cx,x0=P.l,x1=W-P.r,k=s.ind.k,n=(s.line||s.hist).length,fnt=fs+'px ui-monospace,Consolas,monospace';
  let txt='';
  g.save();
  g.strokeStyle='#242424';g.lineWidth=1;g.setLineDash([]);g.beginPath();g.moveTo(x0,Math.round(y0)+.5);g.lineTo(x1,Math.round(y0)+.5);g.stroke();
  g.beginPath();g.rect(x0,y0,x1-x0,h);g.clip();
  if(k==='rsi'){
    const Yp=v=>y0+3+(h-6)*(1-v/100);
    g.fillStyle='rgba(198,120,221,.07)';g.fillRect(x0,Yp(70),x1-x0,Yp(30)-Yp(70));
    g.setLineDash([3,3]);g.strokeStyle='#333';g.lineWidth=1;[30,70].forEach(v=>{g.beginPath();g.moveTo(x0,Math.round(Yp(v))+.5);g.lineTo(x1,Math.round(Yp(v))+.5);g.stroke()});g.setLineDash([]);
    strokeSeries(g,X,Yp,s.line,s.col,[],1.3);
    const l=lastOf(s.line);txt=indLabel(s.ind)+(l!=null?'  '+l.toFixed(2):'');
    g.restore();
    g.fillStyle='#7d7d7d';g.font=fnt;g.textAlign='left';g.fillText('70',x1+8,Yp(70)+4);g.fillText('30',x1+8,Yp(30)+4);
  }else{
    const vals=[];['line','sig','hist'].forEach(f=>s[f].forEach(v=>{if(v!=null)vals.push(Math.abs(v))}));
    const m=(vals.length?Math.max(...vals):1)||1,lo=-m*1.15,hi=m*1.15,Yp=v=>y0+3+(h-6)*(1-(v-lo)/(hi-lo)),bw=Math.max(1,Math.min(10,(x1-x0)/n*.7)),yz=Yp(0);
    g.strokeStyle='#333';g.lineWidth=1;g.beginPath();g.moveTo(x0,Math.round(yz)+.5);g.lineTo(x1,Math.round(yz)+.5);g.stroke();
    s.hist.forEach((v,i)=>{
      if(v==null)return;const pv=i&&s.hist[i-1]!=null?s.hist[i-1]:0,y=Yp(v);
      g.fillStyle=v>=0?(v>=pv?'rgba(0,210,106,.65)':'rgba(0,210,106,.35)'):(v<=pv?'rgba(255,77,79,.65)':'rgba(255,77,79,.35)');
      g.fillRect(Math.round(X(i)-bw/2),Math.min(y,yz),Math.max(1,Math.round(bw)),Math.max(1,Math.abs(y-yz)));
    });
    strokeSeries(g,X,Yp,s.line,'#58a6ff',[],1.3);strokeSeries(g,X,Yp,s.sig,'#ff9f43',[],1.3);
    const l=lastOf(s.line),sg=lastOf(s.sig);txt=indLabel(s.ind)+(l!=null?'  '+l.toFixed(2)+(sg!=null?' / '+sg.toFixed(2):''):'');
    g.restore();
    g.fillStyle='#7d7d7d';g.font=fnt;g.textAlign='left';g.fillText('0',x1+8,yz+4);
  }
  g.font=fnt;g.fillStyle=k==='macd'?'#58a6ff':s.col;g.textAlign='left';g.fillText(txt,x0+4,y0+fs+1);
}
function priceTag(g,txt,y,cx,bg,fg){
  const {P,W,fs}=cx,h=fs+4;
  g.fillStyle=bg;g.fillRect(W-P.r+1,Math.round(y-h/2),P.r-2,h);
  g.fillStyle=fg||'#000';g.font=fs+'px ui-monospace,Consolas,monospace';g.textAlign='left';g.fillText(txt,W-P.r+4,y+fs*.35);
}
function curTag(g,geo,cx,bars){
  const L=bars&&bars[bars.length-1];if(!L||L.c==null)return;
  const {P,W,fs}=cx,up=L.o!=null?L.c>=L.o:true,col=up?'#00d26a':'#ff4d4f',yr=geo.Y(L.c),inside=yr>=P.t&&yr<=P.t+geo.ph,h=fs+4,y=Math.max(P.t+h/2,Math.min(P.t+geo.ph-h/2,yr));
  if(inside){g.save();g.strokeStyle=col;g.globalAlpha=.55;g.lineWidth=1;g.setLineDash([2,3]);g.beginPath();g.moveTo(P.l,Math.round(y)+.5);g.lineTo(W-P.r,Math.round(y)+.5);g.stroke();g.restore()}
  priceTag(g,L.c.toFixed(2),y,cx,col,'#000');
}
const SHAPE_COL='#ffd24a',FIB_COL=['#8a8a8a','#f23645','#ff9800','#4caf50','#089981','#00bcd4','#8a8a8a'];
function rgba(c,a){const m=/^#?([0-9a-f]{6})$/i.exec(c||'');if(!m)return 'rgba(255,210,74,'+a+')';const n=parseInt(m[1],16);return 'rgba('+(n>>16&255)+','+(n>>8&255)+','+(n&255)+','+a+')'}
function drawHandles(g,geo,sh,cx){
  g.lineWidth=1;
  if(sh.t==='hline'){const b=shapeBox(sh,geo);if(b){g.fillStyle='#fff';g.strokeStyle='#000';g.fillRect((b.x0+b.x1)/2-4,b.y0-4,8,8);g.strokeRect((b.x0+b.x1)/2-4.5,b.y0-4.5,9,9)}return}
  handlesOf(sh,geo).forEach(h=>{g.fillStyle='#fff';g.strokeStyle='#000';g.fillRect(h.x-4,h.y-4,8,8);g.strokeRect(h.x-4.5,h.y-4.5,9,9)});
}
function drawShape(g,geo,sh,cx,sel){
  const {P,W,fs}=cx,pt=q=>data2pt(geo,q),xl=P.l,xr=W-P.r,col=sh.col||SHAPE_COL,fnt=fs+'px ui-monospace,Consolas,monospace',yt=P.t+fs,yb=P.t+geo.ph-fs;
  g.lineWidth=sel?2.2:1.6;g.setLineDash([]);g.strokeStyle=col;g.fillStyle=col;g.lineJoin='round';g.lineCap='round';
  const seg=(x0,y0,x1,y1)=>{g.beginPath();g.moveTo(x0,y0);g.lineTo(x1,y1);g.stroke()};
  const chip=(txt,x,y,fg)=>{g.font=fnt;const w=g.measureText(txt).width+10,cy=Math.max(yt,Math.min(yb,y));g.fillStyle='rgba(13,13,13,.88)';g.fillRect(x-w/2,cy-fs/2-3,w,fs+6);g.fillStyle=fg||'#e8e8e8';g.textAlign='center';g.fillText(txt,x,cy+fs*.35);g.textAlign='left'};
  const sg=v=>(v>=0?'+':'')+v.toFixed(2);
  if(sh.t==='line'){const a=pt(sh.a),b=pt(sh.b);if(a&&b)seg(a.x,a.y,b.x,b.y)}
  else if(sh.t==='hline'){const a=pt(sh.a);if(a)seg(xl,a.y,xr,a.y)}
  else if(sh.t==='free'){
    if(sh.pts.length>1){g.beginPath();let on=false;sh.pts.forEach(q=>{const o=pt(q);if(o){if(on)g.lineTo(o.x,o.y);else{g.moveTo(o.x,o.y);on=true}}});g.stroke()}
  }else if(sh.t==='rect'||sh.t==='range'){
    const a=pt(sh.a),b=pt(sh.b);if(!a||!b)return;
    const x=Math.min(a.x,b.x),y=Math.min(a.y,b.y),w=Math.abs(b.x-a.x),h=Math.abs(b.y-a.y);
    let c=col,fill=rgba(col,.12);
    if(sh.t==='range'){const up=sh.b.p>=sh.a.p;c=up?'#00d26a':'#ff4d4f';fill=up?'rgba(0,210,106,.16)':'rgba(255,77,79,.16)'}
    g.fillStyle=fill;g.fillRect(x,y,w,h);g.strokeStyle=c;g.lineWidth=sel?1.8:1.2;g.strokeRect(x+.5,y+.5,w,h);
    if(sh.t==='range'){
      const mx=x+w/2,dv=sh.b.p-sh.a.p,pc=sh.a.p?dv/sh.a.p*100:0,dn=b.y>a.y?-1:1;
      g.setLineDash([4,3]);seg(mx,a.y,mx,b.y);g.setLineDash([]);
      g.beginPath();g.moveTo(mx-4,b.y+dn*5);g.lineTo(mx,b.y);g.lineTo(mx+4,b.y+dn*5);g.stroke();
      chip(sg(dv)+' ('+sg(pc)+'%)',Math.min(Math.max(mx,xl+70),xr-70),dv>=0?y-fs:y+h+fs,c);
    }
  }else if(sh.t==='long'||sh.t==='short'){
    const L=posLevels(sh),a=pt(sh.a),b=pt(sh.b);if(!a||!b)return;
    const x0=Math.min(a.x,b.x),x1=Math.max(a.x,b.x),yE=geo.Y(L.entry),yT=geo.Y(L.target),yS=geo.Y(L.stop),mx=(x0+x1)/2,pc=v=>L.entry?(v-L.entry)/L.entry*100:0;
    g.fillStyle='rgba(0,210,106,.16)';g.fillRect(x0,Math.min(yE,yT),x1-x0,Math.abs(yT-yE));
    g.fillStyle='rgba(255,77,79,.16)';g.fillRect(x0,Math.min(yE,yS),x1-x0,Math.abs(yS-yE));
    g.lineWidth=1.2;g.strokeStyle='#00d26a';seg(x0,yT,x1,yT);g.strokeStyle='#ff4d4f';seg(x0,yS,x1,yS);g.strokeStyle='#9a9a9a';seg(x0,yE,x1,yE);
    chip('Target '+L.target.toFixed(2)+' ('+sg(pc(L.target))+'%)',mx,yT+(yT<yE?1:-1)*(fs/2+5),'#00d26a');
    chip('Stop '+L.stop.toFixed(2)+' ('+sg(pc(L.stop))+'%)',mx,yS+(yS<yE?1:-1)*(fs/2+5),'#ff4d4f');
    chip((sh.t==='long'?'Long ':'Short ')+L.entry.toFixed(2)+'  R:R '+L.rr.toFixed(1),mx,yE,'#e8e8e8');
  }else if(sh.t==='fib'){
    const a=pt(sh.a),b=pt(sh.b);if(!a||!b)return;
    const x0=Math.min(a.x,b.x),x1=Math.max(a.x,b.x),ys=FIB_LV.map(lv=>geo.Y(fibPrice(sh,lv)));
    for(let i=0;i<FIB_LV.length-1;i++){g.globalAlpha=.07;g.fillStyle=FIB_COL[i+1];g.fillRect(x0,Math.min(ys[i],ys[i+1]),x1-x0,Math.abs(ys[i+1]-ys[i]));g.globalAlpha=1}
    g.setLineDash([3,3]);g.strokeStyle='#8a8a8a';g.lineWidth=1;seg(a.x,a.y,b.x,b.y);g.setLineDash([]);
    g.font=fnt;g.textAlign='left';
    FIB_LV.forEach((lv,i)=>{
      g.strokeStyle=FIB_COL[i];g.lineWidth=sel?1.6:1.2;seg(x0,ys[i],x1,ys[i]);
      g.fillStyle=FIB_COL[i]==='#8a8a8a'?'#b0b0b0':FIB_COL[i];
      g.fillText((lv*100).toFixed(lv===0||lv===.5||lv===1?0:1)+'%',x0+4,ys[i]-3);
      g.textAlign='right';g.fillText(fibPrice(sh,lv).toFixed(2),x1-4,ys[i]+fs+1);g.textAlign='left';
    });
  }
  if(sel)drawHandles(g,geo,sh,cx);
}
/* order levels from the trading ticket (stop loss, take profit, stop, limit): dashed lines you drag by the price-axis tag */
S.levels=()=>[];S.levelSet=()=>{};let LDRAG=null;
const lvY=(geo,p,fs)=>{const h=fs+4,P=geo.P;return Math.max(P.t+h/2,Math.min(P.t+geo.ph-h/2,geo.Y(p)))};
function drawLevels(g,geo,sym,cx){
  const L=S.levels(sym);if(!L.length||!geo||!geo.Y)return;
  const {P,W,fs}=cx;
  L.forEach(l=>{
    const yr=geo.Y(l.p),y=lvY(geo,l.p,fs),inside=yr>=P.t&&yr<=P.t+geo.ph,ry=Math.round(y)+.5;
    g.save();g.strokeStyle=l.col;g.lineWidth=1.5;g.setLineDash([7,4]);g.globalAlpha=inside?1:.45;
    g.beginPath();g.moveTo(P.l,ry);g.lineTo(W-P.r,ry);g.stroke();g.restore();
    priceTag(g,l.p.toFixed(l.p<1?4:2),y,cx,l.col,'#000');
    const txt=l.name+(l.note?'  '+l.note:'');
    g.save();g.font=fs+'px ui-monospace,Consolas,monospace';const w=g.measureText(txt).width+12,cy=Math.max(P.t+fs+8,y);
    g.fillStyle='rgba(13,13,13,.9)';g.fillRect(P.l+6,cy-fs-8,w,fs+6);g.strokeStyle=l.col;g.lineWidth=1;g.setLineDash([]);g.strokeRect(P.l+6.5,cy-fs-7.5,w-1,fs+5);
    g.fillStyle=l.col;g.textAlign='left';g.fillText(txt,P.l+12,cy-6);g.restore();
  });
}
function levelAt(sym,geo,x,y){
  const L=S.levels(sym);if(!L.length||!geo||!geo.P||!geo.Y)return null;
  const axis=x>=geo.W-geo.P.r;let best=null,bd=1e9;
  L.forEach(l=>{const d=Math.abs(lvY(geo,l.p,12)-y);if(d<=(axis?10:5)&&d<bd){bd=d;best=l}});
  return best;
}
function drawShapes(g,geo,sym,owner,cx){
  try{drawShapes0(g,geo,sym,owner,cx)}finally{const box=g.canvas&&g.canvas.parentElement;if(box)placeShapeBar(box,geo,cx,owner,sym)}
}
function drawShapes0(g,geo,sym,owner,cx){
  const list=sym?loadDraws(sym):[],dr=S.draft&&S.draftOwner===owner?S.draft:null;
  if(!list.length&&!dr)return;
  const {P,W}=cx,pick=S.focus&&S.focusSym===sym&&S.focusOwner===owner&&list.includes(S.focus)?S.focus:null;
  g.save();g.beginPath();g.rect(P.l,P.t,W-P.l-P.r,geo.ph);g.clip();
  list.forEach(sh=>drawShape(g,geo,sh,cx,sh===pick));if(dr)drawShape(g,geo,dr,cx,false);
  g.restore();
  list.forEach(sh=>{if(sh.t==='hline'){const y=geo.Y(sh.a.p);if(y>=P.t&&y<=P.t+geo.ph)priceTag(g,sh.a.p.toFixed(2),y,cx,sh.col||SHAPE_COL,'#000')}});
  const hot=dr||pick;
  if(hot&&hot.t!=='hline'){
    const ps=axisPrices(hot);if(!ps.length)return;
    const ys=ps.map(p=>Math.max(P.t,Math.min(P.t+geo.ph,geo.Y(p)))),y0=Math.min(...ys),y1=Math.max(...ys),tc=hot.col||SHAPE_COL;
    if(y1-y0>1){g.fillStyle=rgba(tc,.16);g.fillRect(W-P.r,y0,P.r,y1-y0)}
    ps.forEach((p,i)=>priceTag(g,p.toFixed(2),ys[i],cx,tc,'#000'));
  }
}
function shapeOK(sh,g){
  if(sh.t==='hline')return true;
  if(sh.t==='free')return sh.pts.length>=3;
  const a=data2pt(g,sh.a),b=data2pt(g,sh.b);if(!a||!b)return false;
  if(sh.t==='long'||sh.t==='short')return Math.abs(b.x-a.x)>=8&&Math.abs(b.y-a.y)>=3;
  return Math.hypot(a.x-b.x,a.y-b.y)>=5;
}
/* floating box above the selected drawing: colour, lock, delete */
const SHBAR=document.createElement('div');SHBAR.id='shbar';SHBAR.hidden=true;
SHBAR.innerHTML='<input type="color" id="shcol" title="Color" aria-label="Color"><button id="shlock" title="Lock" aria-label="Lock"></button><button id="shdel" title="Delete" aria-label="Delete"><svg class="ico" viewBox="0 0 20 20"><path d="M4 6h12M8 6V4h4v2M6 6l1 10h6l1-10M9 9v5M11 9v5"/></svg></button>';
const COLORABLE=['line','hline','rect','free'];
const LOCK_ICO=on=>'<svg class="ico" viewBox="0 0 20 20"><rect x="4.5" y="9" width="11" height="7.5"/>'+(on?'<path d="M7 9V6.5a3 3 0 0 1 6 0V9"/>':'<path d="M7 9V6.5a3 3 0 0 1 5.6-1.5"/>')+'</svg>';
function placeShapeBar(box,g,cx,owner,sym){
  const sh=S.focus,ok=sh&&S.focusOwner===owner&&S.focusSym===sym&&loadDraws(sym).includes(sh);
  if(!ok){if(SHBAR.parentElement===box)SHBAR.hidden=true;return}
  const b=shapeBox(sh,g);if(!b){SHBAR.hidden=true;return}
  if(SHBAR.parentElement!==box)box.appendChild(SHBAR);
  SHBAR.hidden=false;
  const colorable=COLORABLE.includes(sh.t);
  SHBAR.querySelector('#shcol').style.display=colorable?'':'none';
  if(colorable)SHBAR.querySelector('#shcol').value=sh.col||SHAPE_COL;
  const lk=SHBAR.querySelector('#shlock');lk.innerHTML=LOCK_ICO(!!sh.locked);lk.classList.toggle('on',!!sh.locked);lk.title=sh.locked?'Unlock':'Lock';
  const bw=SHBAR.offsetWidth||96,bh=SHBAR.offsetHeight||32,{P,W,H}=cx;
  let x=Math.max(P.l,Math.min(W-P.r-bw,(b.x0+b.x1)/2-bw/2)),y=b.y0-bh-8;
  if(y<2)y=Math.min(H-bh-2,b.y1+8);
  SHBAR.style.left=Math.round(x)+'px';SHBAR.style.top=Math.round(y)+'px';
}
const snapShape=sh=>JSON.parse(JSON.stringify(sh));
function restoreShape(sh,snap){Object.keys(sh).forEach(k=>delete sh[k]);Object.assign(sh,JSON.parse(JSON.stringify(snap)))}
function selectShape(sh,sym,owner){S.focus=sh;S.focusSym=sym;S.focusOwner=owner}
function deleteSelected(){
  const sh=S.focus,sym=S.focusSym;if(!sh||!sym)return;
  const l=loadDraws(sym),i=l.indexOf(sh);if(i<0)return;
  l.splice(i,1);saveDraws(sym);S.focus=null;
  pushUndo('delete drawing',()=>{loadDraws(sym).splice(Math.min(i,loadDraws(sym).length),0,sh);saveDraws(sym)},()=>{const l2=loadDraws(sym),j=l2.indexOf(sh);if(j>=0)l2.splice(j,1);saveDraws(sym)});
  redrawAll();
}
function toggleLockSelected(){
  const sh=S.focus,sym=S.focusSym;if(!sh)return;
  const before=snapShape(sh);sh.locked=!sh.locked;const after=snapShape(sh);saveDraws(sym);
  pushUndo(sh.locked?'lock drawing':'unlock drawing',()=>{restoreShape(sh,before);saveDraws(sym)},()=>{restoreShape(sh,after);saveDraws(sym)});
  redrawAll();
}
let colBefore=null;
SHBAR.querySelector('#shcol').addEventListener('input',e=>{
  const sh=S.focus;if(!sh)return;if(!colBefore)colBefore=snapShape(sh);
  sh.col=e.target.value;redrawAll();
});
SHBAR.querySelector('#shcol').addEventListener('change',e=>{
  const sh=S.focus,sym=S.focusSym;if(!sh||!colBefore)return;
  const before=colBefore,after=snapShape(sh);colBefore=null;saveDraws(sym);S.dcol=sh.col;store.set('sm.dcol',sh.col);
  pushUndo('change color',()=>{restoreShape(sh,before);saveDraws(sym)},()=>{restoreShape(sh,after);saveDraws(sym)});
});
SHBAR.querySelector('#shlock').onclick=toggleLockSelected;
SHBAR.querySelector('#shdel').onclick=deleteSelected;
['pointerdown','wheel','dblclick'].forEach(t=>SHBAR.addEventListener(t,e=>e.stopPropagation()));
/* undo / redo: any tool records what it did with pushUndo(label, undoFn, redoFn) and Ctrl+Z / Ctrl+Shift+Z do the rest */
const UNDO={u:[],r:[]};
function pushUndo(label,undo,redo){UNDO.u.push({label,undo,redo});if(UNDO.u.length>200)UNDO.u.shift();UNDO.r.length=0;syncDtools()}
function undoLast(){
  if(S.draft){S.draft=null;S.draftOwner=null;redrawAll();return true}
  const e=UNDO.u.pop();if(!e)return false;
  try{e.undo()}catch(_){}
  if(e.redo)UNDO.r.push(e);
  S.focus=null;redrawAll();syncDtools();syncInd();return true;
}
function redoLast(){
  const e=UNDO.r.pop();if(!e)return false;
  try{e.redo()}catch(_){}
  UNDO.u.push(e);S.focus=null;redrawAll();syncDtools();syncInd();return true;
}
function redrawAll(){draw();drawMulti()}
const curSym=()=>S.multi?(MC.cfg[MC.sel]||{}).sym:S.sel;
function commitShape(sym,sh,owner){
  loadDraws(sym).push(sh);saveDraws(sym);S.focus=sh;S.focusSym=sym;S.focusOwner=owner;
  pushUndo('drawing',()=>{const l=loadDraws(sym),i=l.indexOf(sh);if(i>=0)l.splice(i,1);saveDraws(sym)},()=>{loadDraws(sym).push(sh);saveDraws(sym)});
}
function clearDrawings(){
  const sym=curSym();if(!sym)return;const old=loadDraws(sym).slice();if(!old.length)return;
  S.draws[sym]=[];saveDraws(sym);S.focus=null;
  pushUndo('clear drawings',()=>{S.draws[sym]=old.slice();saveDraws(sym)},()=>{S.draws[sym]=[];saveDraws(sym)});
  redrawAll();syncDtools();
}
const newShape=(t,q)=>t==='free'?{t,pts:[q]}:t==='hline'?{t,a:q}:{t,a:q,b:q};
let EDIT=null;
function mkHooks(cx){
  const selOf=(c,list)=>S.focus&&S.focusSym===c.sym&&S.focusOwner===c.owner&&list.includes(S.focus)?S.focus:null;
  return {
    active:()=>{const c=cx();return S.tool!=='cursor'&&!!c.sym&&c.n>2&&!!c.geo&&!!c.geo.d},
    down:(e,x,y)=>{
      const c=cx(),g=c.geo;if(!g||!g.d)return;
      const q=pt2data(g,x,y,S.magnet&&S.tool!=='free');if(!q)return;
      const sh=newShape(S.tool,q);if(COLORABLE.includes(sh.t))sh.col=S.dcol;
      S.draft=sh;S.draftOwner=c.owner;S.draftSym=c.sym;S.last={x,y};S.focus=null;c.redraw();
    },
    move:(e,x,y)=>{
      const c=cx(),d=S.draft;if(!d||S.draftOwner!==c.owner)return;
      if(d.t==='free'){if(Math.hypot(x-S.last.x,y-S.last.y)>=3&&d.pts.length<600){const q=pt2data(c.geo,x,y,false);if(q)d.pts.push(q);S.last={x,y}}}
      else if(d.t==='hline'){const q=pt2data(c.geo,x,y,S.magnet);if(q)d.a=q}
      else d.b=pt2data(c.geo,x,y,S.magnet)||d.b;
      c.redraw();
    },
    up:()=>{
      const c=cx(),sh=S.draft;if(!sh||S.draftOwner!==c.owner)return;
      S.draft=null;S.draftOwner=null;
      if(shapeOK(sh,c.geo))commitShape(c.sym,sh,c.owner);
      redrawAll();
    },
    /* cursor tool: click selects a drawing, drag moves it, drag a handle resizes it (locked drawings stay put) */
    pick:(e,x,y)=>{
      const c=cx(),g=c.geo;if(S.tool!=='cursor'||!c.sym||!g||!g.d)return false;
      if(c.owner==='main'){const lv=levelAt(c.sym,g,x,y);if(lv){LDRAG={k:lv.k};return true}}
      const list=loadDraws(c.sym),cur=selOf(c,list);
      if(cur&&!cur.locked){
        const h=hitHandle(cur,g,x,y);
        if(h){EDIT={sh:cur,sym:c.sym,mode:h,x0:x,y0:y,before:snapShape(cur),redraw:c.redraw};return true}
      }
      for(let i=list.length-1;i>=0;i--){
        if(!hitBody(list[i],g,x,y))continue;
        const sh=list[i];selectShape(sh,c.sym,c.owner);
        if(sh.locked){redrawAll();return false}
        EDIT={sh,sym:c.sym,mode:'move',x0:x,y0:y,before:snapShape(sh),redraw:c.redraw};redrawAll();return true;
      }
      if(S.focus){S.focus=null;redrawAll()}
      return false;
    },
    editMove:(e,x,y)=>{
      const c=cx(),g=c.geo;
      if(LDRAG){if(g&&g.d){const p=px2data(g,x,y).p;if(p>0)S.levelSet(LDRAG.k,p)}redrawAll();return}
      if(!EDIT||!g)return;
      if(EDIT.mode==='move')translateShape(EDIT.sh,EDIT.before,g,x-EDIT.x0,y-EDIT.y0);
      else{const q=pt2data(g,x,y,S.magnet);if(q)applyHandle(EDIT.sh,EDIT.mode,q)}
      redrawAll();
    },
    editUp:()=>{
      if(LDRAG){LDRAG=null;redrawAll();return}
      const ed=EDIT;EDIT=null;if(!ed)return;
      const after=snapShape(ed.sh);
      if(JSON.stringify(after)!==JSON.stringify(ed.before)){
        saveDraws(ed.sym);const sh=ed.sh,before=ed.before,sym=ed.sym;
        pushUndo('move drawing',()=>{restoreShape(sh,before);saveDraws(sym)},()=>{restoreShape(sh,after);saveDraws(sym)});
      }
      redrawAll();
    },
    hover:(x,y)=>{
      const c=cx(),g=c.geo;if(S.tool!=='cursor'||!c.sym||!g||!g.d)return '';
      if(c.owner==='main'&&levelAt(c.sym,g,x,y))return 'ns-resize';
      const list=loadDraws(c.sym),cur=selOf(c,list);
      if(cur&&!cur.locked&&hitHandle(cur,g,x,y))return 'pointer';
      for(let i=list.length-1;i>=0;i--)if(hitBody(list[i],g,x,y))return list[i].locked?'not-allowed':'move';
      return '';
    }
  };
}
/* toolbar: drawing dropdown, magnet, undo/redo, clear, indicators */
const TOOLS=[
  ['cursor','Cursor','Wheel zooms, drag pans, right-drag zooms to a section'],
  ['line','Trendline','Click and drag. Ends snap to the nearest bar when Magnet is on'],
  ['hline','Horizontal line','Click to place a price level; drag to adjust before letting go'],
  ['rect','Rectangle','Click and drag a box'],
  ['range','Price range','Drag a box to measure the price change in value and %'],
  ['long','Long position','Click your entry and drag. The target is the distance you drag, the stop is half that on the other side (R:R 2)'],
  ['short','Short position','Click your entry and drag. The target is the distance you drag, the stop is half that on the other side (R:R 2)'],
  ['fib','Fib retracement','Drag from one swing to the other'],
  ['free','Free draw','Click and drag to sketch anything']
];
const ICO={
  cursor:'<path d="M5 3l10 6.5-4.3 1.2L8.6 15z"/>',
  line:'<path d="M3.5 16.5l13-13"/><circle cx="3.5" cy="16.5" r="1.6"/><circle cx="16.5" cy="3.5" r="1.6"/>',
  hline:'<path d="M2 10h16"/><circle cx="10" cy="10" r="1.6"/>',
  rect:'<rect x="3.5" y="5.5" width="13" height="9"/>',
  range:'<rect x="3.5" y="4.5" width="13" height="11"/><path d="M10 6.5v7M8 8.5l2-2 2 2M8 11.5l2 2 2-2"/>',
  long:'<rect x="3.5" y="3.5" width="13" height="6.5" stroke="#00d26a"/><rect x="3.5" y="10" width="13" height="3.5" stroke="#ff4d4f"/>',
  short:'<rect x="3.5" y="6.5" width="13" height="3.5" stroke="#ff4d4f"/><rect x="3.5" y="10" width="13" height="6.5" stroke="#00d26a"/>',
  fib:'<path d="M2.5 4.5h15M2.5 8h15M2.5 12h15M2.5 15.5h15"/><path d="M4 15.5L16 4.5" stroke-dasharray="2 2"/>',
  free:'<path d="M3 14c2.5-7 4.5 3 7-2.5s4-4.5 7-6"/>',
  ind:'<path d="M2.5 14l4-5 3 3 4-7 4 5"/>',
  mag:'<path d="M5 3v8a5 5 0 0 0 10 0V3h-3v8a2 2 0 0 1-4 0V3zM5 6.5h3M12 6.5h3"/>'
};
const ico=t=>'<svg class="ico" viewBox="0 0 20 20" aria-hidden="true">'+(ICO[t]||'')+'</svg>';
$('#dtools').innerHTML=TOOLS.map(([k,n,h])=>'<button class="dt" data-t="'+k+'" title="'+n+': '+h+'" aria-label="'+n+'">'+ico(k)+'</button>').join('');
$('#dmag').innerHTML=ico('mag');
const PN={n:'Length',m:'Mult.',f:'Fast',s:'Slow',g:'Signal'};
const IND_CAT={trend:['sma','ema','boll','vwap','st'],momentum:['rsi','macd'],volume:['vol']};
S.icat='all';S.iq='';
function renderIndRows(){
  const q=S.iq.trim().toLowerCase(),on=S.icat==='on',keys=Object.keys(IND_DEF).filter(k=>(S.icat==='all'||on||IND_CAT[S.icat]&&IND_CAT[S.icat].includes(k))&&(!q||(IND_DEF[k].name+' '+IND_DEF[k].desc).toLowerCase().includes(q)));
  $('#irows').hidden=on;$('#ilist').hidden=!on;$('#ihdr').textContent=on?'ON THIS CHART':'SCRIPT NAME';
  $('#irows').innerHTML=keys.length?keys.map(k=>{const d=IND_DEF[k];return '<div class="irow" data-k="'+k+'" title="Click to add"><div class="nm"><b>'+d.name+'</b><span>'+d.desc+'</span></div><span class="ip">'+d.p.map(([p,v])=>'<label>'+PN[p]+'<input type="number" data-p="'+p+'" value="'+v+'" min="'+(p==='m'?'0.1':'1')+'" step="'+(p==='m'?'0.1':'1')+'"></label>').join('')+'</span><button class="btn pri iaddb">Add</button><button class="btn iallb" title="Add to every chart in the multichart">All charts</button></div>'}).join(''):'<div class="iempty">No indicators match “'+esc(S.iq)+'”.</div>';
  const t=indTarget(),n=t.get().length;
  $('#inav').innerHTML='<h5>PERSONAL</h5><button data-c="on" class="'+(on?'on':'')+'">On this chart<small>'+n+'</small></button><h5>BUILT-IN</h5>'+[['all','Technicals'],['trend','Trend'],['momentum','Momentum'],['volume','Volume']].map(([c,l])=>'<button data-c="'+c+'" class="'+(S.icat===c?'on':'')+'">'+l+'</button>').join('');
}
function indModal(open){
  const m=$('#imodal');m.hidden=!open;m.classList.toggle('multi',!!S.multi);$('#ibtn').setAttribute('aria-expanded',String(open));
  if(open){S.iq='';$('#isearch').value='';if(S.icat==='on')S.icat='all';syncInd();$('#isearch').focus()}
}
function syncDtools(){
  const t=TOOLS.find(x=>x[0]===S.tool)||TOOLS[0];
  document.querySelectorAll('#dtools .dt').forEach(b=>b.classList.toggle('on',b.dataset.t===S.tool));
  $('#dmag').classList.toggle('on',!!S.magnet);
  $('#dundo').disabled=!UNDO.u.length;$('#dredo').disabled=!UNDO.r.length;
  $('#tinfo').textContent=S.tool==='cursor'?'':t[1]+': '+t[2]+'. Esc to stop.';
}
const indTargetAt=i=>{
  const c=MC.cfg[i]||(MC.cfg[i]={sym:'',rng:'1D',ivl:'auto',st:'candle'});
  return {get:()=>c.ind||(c.ind=[{k:'vol'}]),set:v=>{c.ind=v;mcSave()},label:(c.sym||'empty chart')+' (chart '+(i+1)+', outlined)',redraw:()=>{const p=MC.panels[i];if(p)drawMini(p)}};
};
const indTarget=()=>{
  if(S.multi){
    const t=indTargetAt(MC.sel),k=MC.multi?MC.multi.size:1;
    if(k>1)t.label=k+' charts selected (list shows chart '+(MC.sel+1)+')';
    return t;
  }
  return {get:()=>S.ind,set:v=>{S.ind=v;store.set('sm.ind',v)},label:S.sel||'the chart',redraw:draw};
};
function syncInd(){
  const t=indTarget(),list=t.get(),n=list.length;
  $('#ibtn').innerHTML=ico('ind')+'<span>Indicators'+(n?' ('+n+')':'')+'</span>';
  $('#itarget').textContent=t.label;renderIndRows();
  $('#ilist').innerHTML=n?list.map((o,i)=>'<div class="ind-i"><i style="background:'+(o.k==='macd'?'#58a6ff':IND_COL[i%IND_COL.length])+'"></i><span style="flex:1">'+esc(indLabel(o))+'</span><button class="x" data-i="'+i+'" aria-label="Remove '+esc(indLabel(o))+'">✕</button></div>').join(''):'<div class="mu" style="font-size:12px">None</div>';
}
function indAdd(raw,scope){
  const o=cleanInd(raw);if(!o)return;
  if(S.multi){
    const ids=scope==='all'?MC.cfg.map((c,i)=>c?i:-1).filter(i=>i>=0&&i<MC.n):[...(MC.multi||[MC.sel])];
    if(ids.length>1||scope==='all'){
      const ch=[];
      ids.forEach(i=>{const t=indTargetAt(i),old=t.get().slice();if(old.length>=8||(o.k==='vol'&&old.some(x=>x.k==='vol')))return;ch.push({t,old,nu:[...old,o]})});
      if(!ch.length){status('Those charts already have it (or 8 indicators).');return}
      ch.forEach(c=>c.t.set(c.nu));
      pushUndo('add '+indLabel(o)+' to '+ch.length+' charts',()=>ch.forEach(c=>c.t.set(c.old)),()=>ch.forEach(c=>c.t.set(c.nu)));
      ch.forEach(c=>c.t.redraw());syncInd();status('Added '+indLabel(o)+' to '+ch.length+' chart'+(ch.length>1?'s':'')+'.');return;
    }
  }
  const t=indTarget(),old=t.get().slice();
  if(o.k==='vol'&&old.some(x=>x.k==='vol')){status('Volume is already on this chart.');return}
  if(old.length>=8){status('That chart already has 8 indicators.');return}
  const nu=[...old,o];t.set(nu);pushUndo('add '+indLabel(o),()=>t.set(old),()=>t.set(nu));t.redraw();syncInd();
}
function indRemove(i){
  const t=indTarget(),old=t.get().slice();if(i<0||i>=old.length)return;
  const nu=old.filter((_,j)=>j!==i);t.set(nu);pushUndo('remove '+indLabel(old[i]),()=>t.set(old),()=>t.set(nu));t.redraw();syncInd();
}
function closeDD(except){
  document.querySelectorAll('.ddm').forEach(m=>{if(m!==except&&!m.hidden){m.hidden=true;const b=m.parentElement.querySelector('button[aria-expanded]');if(b)b.setAttribute('aria-expanded','false')}});
}
function toggleDD(m,btn){const open=m.hidden;closeDD(m);m.hidden=!open;btn.setAttribute('aria-expanded',String(open))}
function mcSelect(i,extend){
  const keep=extend&&MC.multi?[...MC.multi].filter(x=>x<MC.n):[];
  MC.multi=new Set([...keep,i]);MC.sel=i;
  MC.panels.forEach(p=>p.el.classList.toggle('sel',MC.multi.has(p.i)));syncInd();syncDDL();
}
$('#ibtn').onclick=()=>{closeDD();indModal(true)};
$('#imx').onclick=()=>indModal(false);
$('#imodal').addEventListener('pointerdown',e=>{if(e.target.id==='imodal')indModal(false)});
$('#dtools').onclick=e=>{
  const b=e.target.closest('.dt');if(!b)return;
  S.tool=b.dataset.t;S.draft=null;S.draftOwner=null;S.focus=null;closeDD();syncDtools();redrawAll();
};
$('#dmag').onclick=()=>{S.magnet=!S.magnet;store.set('sm.magnet',S.magnet);syncDtools()};
$('#dundo').onclick=undoLast;$('#dredo').onclick=redoLast;$('#dclear').onclick=clearDrawings;
$('#inav').onclick=e=>{const b=e.target.closest('button[data-c]');if(b){S.icat=b.dataset.c;renderIndRows()}};
$('#isearch').oninput=e=>{S.iq=e.target.value;if(S.icat==='on')S.icat='all';renderIndRows()};
$('#irows').onclick=e=>{if(e.target.closest('input,label'))return;const b=e.target.closest('.iaddb,.iallb')||e.target.closest('.irow');if(!b)return;const r=b.closest('.irow'),o={k:r.dataset.k};r.querySelectorAll('input').forEach(i=>{o[i.dataset.p]=i.value});indAdd(o,b.classList.contains('iallb')?'all':undefined)};
$('#ilist').onclick=e=>{const b=e.target.closest('button[data-i]');if(b)indRemove(+b.dataset.i)};
document.addEventListener('pointerdown',e=>{if(!e.target.closest('.dd'))closeDD()});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'){
    if(!$('#imodal').hidden){indModal(false);return}
    closeDD();
    if(S.draft||S.tool!=='cursor'||S.focus){S.draft=null;S.draftOwner=null;S.tool='cursor';S.focus=null;syncDtools();redrawAll()}return}
  if((e.key==='Delete'||e.key==='Backspace')&&S.focus&&!e.ctrlKey&&!e.metaKey&&!(e.target.closest&&e.target.closest('input,textarea,select,[contenteditable]'))&&$('#t-charts').classList.contains('on')){e.preventDefault();if(!S.focus.locked)deleteSelected();return}
  if(!(e.ctrlKey||e.metaKey)||e.altKey)return;
  const k=e.key.toLowerCase();if(k!=='z'&&k!=='y')return;
  if(e.target.closest&&e.target.closest('input,textarea,select,[contenteditable]'))return;
  if(!$('#t-charts').classList.contains('on'))return;
  e.preventDefault();
  if(k==='y'||e.shiftKey)redoLast();else undoLast();
});
syncDtools();syncInd();
bindZoom($('#cv'),()=>S.view.length>2&&S.vx&&geo.P?{vx:S.vx,len:S.view.length,geo,reset:()=>{S.vx={...S.vx0}}}:null,()=>{chartHead();draw()},mkHooks(()=>({geo,sym:S.sel,n:S.view.length,owner:'main',redraw:draw})));

/* ---------- News tab ---------- */
const YF_URL='https://finance.yahoo.com/topic/yahoo-finance-originals/';
S.news={src:store.get('sm.nsrc','yahoo'),scope:store.get('sm.nscope','mkt'),sym:store.get('sm.nsym',''),items:[],msg:'',t:0,loading:false,key:'',tok:0};
const strip=h=>String(h||'').replace(/<[^>]*>/g,' ').replace(/&nbsp;/g,' ').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#0?39;/g,"'").replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/\s+/g,' ').trim();
const ago=ms=>{if(!ms)return '';const m=Math.round((Date.now()-ms)/6e4);return m<1?'just now':m<60?m+'m ago':m<1440?Math.round(m/60)+'h ago':Math.round(m/1440)+'d ago'};
const newsSyms=()=>S.news.scope==='hold'?S.pos.map(p=>p.symbol):S.news.scope==='sym'?S.news.sym.split(/[\s,]+/).filter(Boolean):[];
const PROXIES=[u=>'https://api.allorigins.win/raw?url='+encodeURIComponent(u),u=>'https://corsproxy.io/?url='+encodeURIComponent(u),u=>'https://api.codetabs.com/v1/proxy?quest='+encodeURIComponent(u),u=>'https://thingproxy.freeboard.io/fetch/'+u];
async function fetchFeed(url){
  if(PLAT.fetchText){
    const txt=await PLAT.fetchText(url+(url.includes('?')?'&':'?')+'_='+Date.now());
    if(!/<item[\s>]/i.test(txt))throw new Error('no stories in the reply');
    return {txt,via:'direct'};
  }
  const bust=url+(url.includes('?')?'&':'?')+'_='+Date.now(),order=PROXIES.map((_,i)=>i),first=+store.get('sm.nproxy',0),errs=[];
  if(first>0&&first<order.length){order.splice(first,1);order.unshift(first)}
  for(const i of order){
    const host=new URL(PROXIES[i]('https://x.test/')).hostname;
    try{
      const ctl=new AbortController(),tm=setTimeout(()=>ctl.abort(),9000);
      let r;try{r=await fetch(PROXIES[i](bust),{signal:ctl.signal,cache:'no-store'})}finally{clearTimeout(tm)}
      if(!r.ok)throw new Error('HTTP '+r.status);
      const txt=await r.text();
      if(!/<item[\s>]/i.test(txt))throw new Error('no stories in the reply');
      store.set('sm.nproxy',i);return {txt,via:host};
    }catch(e){errs.push(host+': '+e.message)}
  }
  throw new Error(errs.join('; '));
}
function parseRss(txt){
  const doc=new DOMParser().parseFromString(txt,'text/xml');
  return [...doc.getElementsByTagName('item')].map(it=>{
    const g=t=>{const e=it.getElementsByTagName(t)[0];return e?e.textContent:''};
    const m=it.getElementsByTagName('media:thumbnail')[0]||it.getElementsByTagName('media:content')[0]||it.getElementsByTagName('enclosure')[0];
    return {title:g('title').trim(),url:g('link').trim(),ts:Date.parse(g('pubDate')),src:'Yahoo Finance',sum:strip(g('description')).slice(0,220),img:m?(m.getAttribute('url')||''):'',syms:[]};
  });
}
const yfFeeds=syms=>syms.length?['https://feeds.finance.yahoo.com/rss/2.0/headline?s='+encodeURIComponent(syms.slice(0,20).join(','))+'&region=US&lang=en-US']:['https://finance.yahoo.com/news/rssindex','https://feeds.finance.yahoo.com/rss/2.0/headline?s='+encodeURIComponent('^GSPC,^DJI,^IXIC')+'&region=US&lang=en-US'];
async function loadNews(force){
  const n=S.news;
  const syms=newsSyms(),key=n.src+'|'+n.scope+'|'+syms.join();
  if(!force&&(n.loading||(n.key===key&&Date.now()-n.t<6e4)))return;
  const my=++n.tok;n.loading=true;n.msg='Loading…';renderNews();
  try{
    let items,via='';
    if(n.src==='yahoo'){
      const feeds=yfFeeds(syms),rs=await Promise.allSettled(feeds.map(fetchFeed));
      items=[];rs.forEach(r=>{if(r.status==='fulfilled'){items.push(...parseRss(r.value.txt));via=r.value.via}});
      if(!items.length){
        // last resort: rss2json, which caches feeds and can be up to an hour old
        const r=await fetch('https://api.rss2json.com/v1/api.json?rss_url='+encodeURIComponent(feeds[0])),j=await r.json();
        if(j.status!=='ok')throw new Error(rs[0].reason?rs[0].reason.message:(j.message||'the feed is unavailable'));
        items=(j.items||[]).map(x=>({title:x.title,url:x.link,ts:Date.parse((x.pubDate||'').replace(' ','T')+'Z'),src:'Yahoo Finance',sum:strip(x.description||x.content).slice(0,220),img:x.thumbnail||'',syms:[]}));
        via='rss2json.com (cached, may be up to an hour old)';
      }
      const seen=new Set();
      items=items.filter(x=>{const k=x.url||x.title;if(seen.has(k))return false;seen.add(k);return true}).sort((a,b)=>(b.ts||0)-(a.ts||0)).slice(0,60);
    }else{
      const q=new URLSearchParams({limit:'50',sort:'desc'});if(syms.length)q.set('symbols',syms.slice(0,30).join(','));
      const j=await req('https://data.alpaca.markets/v1beta1','/news?'+q);
      items=(j.news||[]).map(x=>({title:x.headline,url:x.url,ts:Date.parse(x.created_at),src:x.source||'Alpaca',sum:strip(x.summary).slice(0,220),img:((x.images||[]).find(i=>i.size==='thumb')||(x.images||[])[0]||{}).url||'',syms:x.symbols||[]}));
    }
    if(my!==n.tok)return;
    n.items=items.filter(x=>x.title&&/^https?:\/\//.test(x.url||''));n.msg=n.items.length?'':'No headlines found.';n.key=key;n.t=Date.now();n.upd=Date.now();n.via=via;
  }catch(e){
    if(my!==n.tok)return;
    n.items=[];n.msg=(n.src==='yahoo'?'Couldn’t load Yahoo Finance headlines: ':'Couldn’t load Alpaca news: ')+e.message+(n.src==='yahoo'?'. Try Alpaca (Benzinga) instead.':'. Your plan may not include news; try Yahoo Finance.');
  }
  n.loading=false;renderNews();
}
function renderNews(){
  const n=S.news;
  document.querySelectorAll('#nsrc button').forEach(b=>b.classList.toggle('on',b.dataset.s===n.src));
  document.querySelectorAll('#nscope button').forEach(b=>b.classList.toggle('on',b.dataset.c===n.scope));
  $('#nsym').hidden=n.scope!=='sym';
  {const when=n.upd?new Date(n.upd).toLocaleTimeString():'',newest=n.items.length&&n.items[0].ts?' · newest story '+ago(n.items[0].ts):'';
    $('#nnote').textContent=(n.src==='yahoo'?'Yahoo Finance RSS'+(n.via?' via '+n.via:'')+' (free, no key).':'Benzinga headlines through your Alpaca keys.')+(when?' Updated '+when+newest+'.':'');}
  if(!$('#t-news').classList.contains('on'))return;
  $('#newslist').innerHTML=n.items.length?n.items.map(x=>`<a class="ncard" href="${esc(x.url)}" target="_blank" rel="noopener noreferrer">${x.img?`<img src="${esc(x.img)}" alt="" loading="lazy" referrerpolicy="no-referrer">`:''}<div style="min-width:0"><div class="nt">${esc(x.title)}</div><div class="nm">${esc(x.src)}${x.ts?' · '+ago(x.ts):''}${(x.syms||[]).slice(0,6).map(s=>'<span class="chip">'+esc(s)+'</span>').join('')}</div>${x.sum?'<div class="ns">'+esc(x.sum)+'</div>':''}</div></a>`).join(''):'<div class="empty">'+esc(n.msg||'Nothing to show.')+'</div>';
}
function newsOn(){if($('#t-news').classList.contains('on')){renderNews();loadNews(false)}}
if(S.news.src==='page')S.news.src='yahoo';
$('#nsrc').onclick=e=>{const v=e.target.dataset.s;if(v){S.news.src=v;S.news.items=[];S.news.key='';store.set('sm.nsrc',v);renderNews();loadNews(true)}};
$('#nscope').onclick=e=>{const v=e.target.dataset.c;if(v){S.news.scope=v;S.news.key='';store.set('sm.nscope',v);renderNews();loadNews(true)}};
$('#nsym').value=S.news.sym;
$('#nsym').onchange=e=>{S.news.sym=e.target.value.toUpperCase().replace(/[^A-Z.,\s-]/g,'');e.target.value=S.news.sym;store.set('sm.nsym',S.news.sym);S.news.key='';loadNews(true)};
$('#nref').onclick=()=>loadNews(true);
setInterval(()=>{if(document.hidden||!$('#t-news').classList.contains('on'))return;if(S.news.src==='alpaca'&&S.mkt.s==='closed')return;loadNews(true)},12e4);

/* ---------- Movers ticker in the tab bar ---------- */
{const c=store.get('sm.tk',{});S.tk={items:c.items||[],t:c.t||0,loading:false,noMovers:0}}
const moversFrom=(all,minPx=0)=>all.filter(x=>isFinite(x.pct)&&x.px>=minPx&&/^[A-Z.]{1,5}$/.test(x.sym)).sort((a,b)=>Math.abs(b.pct)-Math.abs(a.pct)).slice(0,20);
function tickRender(){
  const el=$('#tick'),tr=$('#ttrack'),it=S.tk.items;
  el.hidden=!it.length;if(!it.length)return;
  const base=[];while(base.length<16)base.push(...it);
  const one=base.map(x=>`<span class="ti" data-sym="${esc(x.sym)}" title="${esc(x.sym)}  ${usd(x.px)}  ${pc(x.pct)}"><b>${esc(x.sym)}</b><span class="num">${x.px>=1?x.px.toFixed(2):x.px.toFixed(3)}</span><span class="num ${cls(x.pct)}">${x.pct>=0?'▲':'▼'} ${Math.abs(x.pct).toFixed(2)}%</span></span>`).join('');
  tr.innerHTML=one+one;
  const w=tr.scrollWidth/2||base.length*130;tr.style.animationDuration=Math.max(30,w/55)+'s';
}
async function tickLoad(force){
  const T=S.tk;if(T.loading)return;
  if(!force&&T.items.length&&(S.mkt.s==='closed'||Date.now()-T.t<12e4))return;
  T.loading=true;
  try{
    let items=null;
    if(S.sc&&S.sc.rows.length&&Date.now()-S.sc.t<12e4)items=moversFrom(S.sc.rows.map(r=>({sym:r.sym,px:r.px,pct:r.pct})));
    if(!items&&Date.now()>T.noMovers){
      try{
        const j=await req(SCR,'/movers?top=25');
        items=moversFrom([...(j.gainers||[]),...(j.losers||[])].map(x=>({sym:x.symbol,px:+x.price,pct:+x.percent_change})),5);
        if(!items.length)items=null;
      }catch(e){T.noMovers=Date.now()+30*6e4}
    }
    if(!items){
      const snap=await snapsMany(UNI.map(x=>x.sym));
      items=moversFrom(UNI.map(x=>{const i=quoteInfo(snap[x.sym]||{},S.mkt);return i.px&&i.prev?{sym:x.sym,px:i.px,pct:(i.close||i.px)/i.prev*100-100}:null}).filter(Boolean));
    }
    if(items.length){T.items=items;T.t=Date.now();store.set('sm.tk',{items,t:T.t})}
  }catch(e){}
  T.loading=false;tickRender();
}
$('#tick').onclick=e=>{const t=e.target.closest('[data-sym]');if(t){showTab('charts');if(S.multi){S.fromMulti=false;setMulti(false)}pick(t.dataset.sym)}};
setInterval(()=>{if(!document.hidden&&S.mkt.s!=='closed')tickLoad(true)},12e4);

/* ---------- Screener tab ---------- */
S.sc={rows:[],t:0,loading:false,msg:'',pre:'all',sort:store.get('sm.scsort',{k:'cap',dir:-1}),hist:null};
const SC_COLS=[['#',''],['Symbol','sym'],['Sector','sec'],['Price','px'],['Chg %','pct'],['Ext %','ext'],['1W %','w1'],['1M %','m1'],['YTD %','ytd'],['Volume','vol'],['$ Volume','dv'],['Mkt cap~','cap'],['30D','']];
const SC_PRE={all:{k:'cap',dir:-1},gain:{k:'pct',dir:-1},loss:{k:'pct',dir:1},active:{k:'dv',dir:-1},m1:{k:'m1',dir:-1},ytd:{k:'ytd',dir:-1}};
const capFmt=c=>!c?'—':c>=1000?'$'+(c/1000).toFixed(2)+'T':'$'+c+'B';
const spark=a=>{
  if(!a||a.length<2)return '';
  const lo=Math.min(...a),hi=Math.max(...a),w=84,h=16,pts=a.map((v,i)=>(i/(a.length-1)*w).toFixed(1)+','+(h-2-(v-lo)/((hi-lo)||1)*(h-4)).toFixed(1)).join(' ');
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline points="${pts}" fill="none" stroke="${a[a.length-1]>=a[0]?'#00d26a':'#ff4d4f'}" stroke-width="1.4"/></svg>`;
};
async function scHistory(syms){
  const today=etp(Date.now()).date,c=S.sc.hist||store.get('sm.scH',null);
  if(c&&c.syms===syms.length&&(c.day===today||(S.mkt.s==='closed'&&Date.now()-c.t<7*864e5))){S.sc.hist=c;return c.data}
  const yr=+today.slice(0,4),bars=await rawBars(syms,(yr-1)+'-12-15','split'),data={};
  for(const sym in bars){
    const a=bars[sym];if(a.length<3)continue;
    const L=a[a.length-1].d===today?a.length-1:a.length,prior=a.filter(x=>x.d<yr+'-01-01'),back=n=>a[L-n]?a[L-n].c:null;
    data[sym]={sp:a.slice(-30).map(x=>+x.c.toFixed(2)),c1w:back(5),c1m:back(21),cy:prior.length?prior[prior.length-1].c:null};
  }
  S.sc.hist={syms:syms.length,day:today,t:Date.now(),data};
  try{store.set('sm.scH',S.sc.hist)}catch(e){}
  return data;
}
async function scLoad(force){
  const SC=S.sc;if(SC.loading)return;
  if(!force&&SC.rows.length&&(S.mkt.s==='closed'||Date.now()-SC.t<6e4))return;
  SC.loading=true;SC.msg='';scRender();
  try{
    const syms=[...new Set([...UNI.map(x=>x.sym),...S.pos.map(p=>p.symbol)])],snap=await snapsMany(syms);
    let hist={};
    try{hist=await scHistory(syms)}catch(e){SC.msg='Price history unavailable ('+e.message+'), so only prices are shown.'}
    SC.rows=syms.map(sym=>{
      const q=snap[sym];if(!q)return null;
      const i=quoteInfo(q,S.mkt);if(!i.px)return null;
      const k=LOOK[sym]||{},h=hist[sym]||{},ch=b=>b?(i.px/b-1)*100:null,vol=(q.dailyBar&&q.dailyBar.v)||0;
      return {sym,sec:k.sec||'Other',ind:k.ind||'',cap:k.cap||0,px:i.px,pct:i.pct,ext:i.extPct==null?null:i.extPct,w1:ch(h.c1w),m1:ch(h.c1m),ytd:ch(h.cy),vol,dv:i.px*vol,spark:h.sp||[]};
    }).filter(Boolean);
    SC.t=Date.now();if(!SC.rows.length&&!SC.msg)SC.msg='No price data came back.';
  }catch(e){SC.msg='Couldn’t load the screener: '+e.message}
  SC.loading=false;scRender();
}
function scPass(r){
  const q=($('#scq').value||'').trim().toLowerCase(),sec=$('#scsec').value,cap=+$('#sccap').value||0,p1=parseFloat($('#scp1').value),p2=parseFloat($('#scp2').value),pre=S.sc.pre;
  if(q&&!(r.sym.toLowerCase().includes(q)||r.ind.toLowerCase().includes(q)||r.sec.toLowerCase().includes(q)))return false;
  if(sec&&r.sec!==sec)return false;
  if(cap&&!(r.cap>=cap))return false;
  if(isFinite(p1)&&r.px<p1)return false;
  if(isFinite(p2)&&r.px>p2)return false;
  if(pre==='gain'&&!(r.pct>0))return false;
  if(pre==='loss'&&!(r.pct<0))return false;
  return true;
}
function scSorted(rows){
  const {k,dir}=S.sc.sort,f=r=>{const v=r[k];return v==null||(typeof v==='number'&&isNaN(v))?-Infinity:v};
  return [...rows].sort((a,b)=>{const x=f(a),y=f(b);return (typeof x==='string'?x.localeCompare(y):(x===y?0:x-y))*dir});
}
function scRender(){
  document.querySelectorAll('#scpre button').forEach(b=>b.classList.toggle('on',b.dataset.p===S.sc.pre));
  if(!$('#t-screener').classList.contains('on'))return;
  const SC=S.sc,rows=scSorted(SC.rows.filter(scPass));
  $('#sccnt').textContent=SC.loading?'Loading…':rows.length+' of '+SC.rows.length+' stocks';
  const all=SC.rows.filter(r=>isFinite(r.pct)),g=[...all].sort((a,b)=>b.pct-a.pct)[0],l=[...all].sort((a,b)=>a.pct-b.pct)[0],a=[...SC.rows].sort((x,y)=>y.dv-x.dv)[0];
  const card=(t,r,v,c)=>r?`<div class="panel card" style="cursor:pointer" data-sym="${esc(r.sym)}"><div class="l">${t}</div><div class="v num">${esc(r.sym)}</div><div class="s num ${c}">${v}</div></div>`:'';
  $('#schi').innerHTML=card('Top gainer',g,g?pc(g.pct):'','up')+card('Top loser',l,l?pc(l.pct):'','dn')+card('Most traded ($ volume)',a,a?'$'+cmp(a.dv):'','mu');
  const head='<thead><tr>'+SC_COLS.map(([t,k])=>k?`<th data-k="${k}" title="Sort by ${t}">${t}${SC.sort.k===k?(SC.sort.dir>0?' ▲':' ▼'):''}</th>`:`<th>${t}</th>`).join('')+'</tr></thead>';
  const pcell=v=>v==null||!isFinite(v)?'<td class="num mu">—</td>':`<td class="num ${cls(v)}">${pc(v)}</td>`;
  const body=rows.map((r,i)=>`<tr class="row" data-sym="${esc(r.sym)}"><td class="num mu">${i+1}</td><td><b>${esc(r.sym)}</b> <a class="colink" data-co="${esc(r.sym)}" title="Company: financials, analysis and news">ⓘ</a> <span class="mu" style="font-size:11px">${esc(r.ind)}</span></td><td>${esc(r.sec)}</td><td class="num">${usd(r.px)}</td>${pcell(r.pct)}${pcell(r.ext)}${pcell(r.w1)}${pcell(r.m1)}${pcell(r.ytd)}<td class="num">${cmp(r.vol)}</td><td class="num">$${cmp(r.dv)}</td><td class="num">${capFmt(r.cap)}</td><td>${spark(r.spark)}</td></tr>`).join('');
  $('#sctbl').innerHTML=rows.length?head+'<tbody>'+body+'</tbody>':'<tbody><tr><td class="empty">'+esc(SC.msg||(SC.loading?'Loading…':'No stocks match these filters.'))+'</td></tr></tbody>';
}
function scOn(){if($('#t-screener').classList.contains('on')){scRender();scLoad(false)}}
$('#scsec').innerHTML='<option value="">All sectors</option>'+Object.keys(UNIV_SRC).map(x=>'<option>'+x+'</option>').join('')+'<option>Other</option>';
$('#sccap').innerHTML='<option value="0">Any market cap</option><option value="10">Over $10B</option><option value="50">Over $50B</option><option value="200">Over $200B</option><option value="1000">Over $1T</option>';
$('#scpre').onclick=e=>{const p=e.target.dataset.p;if(p){S.sc.pre=p;S.sc.sort={...SC_PRE[p]};store.set('sm.scsort',S.sc.sort);scRender()}};
$('#sctbl').onclick=e=>{
  const th=e.target.closest('th[data-k]');
  if(th){const k=th.dataset.k,s0=S.sc.sort;S.sc.sort=s0.k===k?{k,dir:-s0.dir}:{k,dir:k==='sym'||k==='sec'?1:-1};store.set('sm.scsort',S.sc.sort);scRender();return}
  const co=e.target.closest('[data-co]');if(co){openCompany(co.dataset.co);return}
  const r=e.target.closest('tr.row');if(r){showTab('charts');pick(r.dataset.sym)}
};
$('#schi').onclick=e=>{const c=e.target.closest('[data-sym]');if(c){showTab('charts');pick(c.dataset.sym)}};
['scq','scsec','sccap','scp1','scp2'].forEach(id=>{$('#'+id).addEventListener('input',scRender);$('#'+id).addEventListener('change',scRender)});
$('#scref').onclick=()=>scLoad(true);
setInterval(()=>{if(!document.hidden&&S.mkt.s!=='closed'&&$('#t-screener').classList.contains('on'))scLoad(true)},6e4);

/* ---------- Trading panel (paper accounts): order ticket, positions, open orders, history ---------- */
const T={sym:'',side:'buy',type:'market',view:'pos',q:{},qSym:'',confirm:null,busy:false,sure:null,t:0};
const OPEN_ST=['new','accepted','pending_new','partially_filled','held','pending_replace','pending_cancel','accepted_for_bidding','calculated'];
const SIDE_LBL={buy:'Buy',sell:'Sell',short:'Sell short',cover:'Buy to cover'};
const tnum=id=>{const v=parseFloat($(id).value);return isFinite(v)?v:NaN};
function tradeOn(){return S.mode==='alpaca'}
function tradeOpen(on){
  if(on&&!tradeOn())return;
  $('#trade').hidden=!on;document.body.classList.toggle('tradeopen',!!on);
  $('#tradebtn').classList.toggle('on',!!on);
  if(on){const ac=S.accts.find(x=>x.id===S.acctId);$('#tacct').textContent=ac?ac.name:'Paper';tradeSync(S.sel,true);refresh();tradeRender()}
  setTimeout(()=>window.dispatchEvent(new Event('resize')),60);
}
function tradeSync(sym,force){
  if(!sym||$('#trade').hidden)return;
  if(!force&&T.sym===sym)return;
  T.sym=sym;$('#tsym').value=sym;T.confirm=null;tradeQuote();tradeRender();
}
function tradeLast(){
  const s=T.sym;if(!s)return NaN;
  if(s===S.sel&&S.view.length)return S.view[S.view.length-1].c;
  return T.q[s]!=null?T.q[s]:NaN;
}
async function tradeQuote(){
  const s=T.sym;if(!s||(s===S.sel&&S.view.length))return;
  try{const m=await snaps([s]);const q=m[s];if(q&&s===T.sym){T.q[s]=quoteInfo(q,S.mkt).px;tradeRender()}}catch(_){}
}
const tpos=sym=>{const p=S.pos.find(x=>x.symbol===sym);return p?+p.qty:0};
function tradeBuild(){
  const sym=($('#tsym').value||'').trim().toUpperCase(),qty=tnum('#tqty'),type=T.type,side=T.side;
  if(!/^[A-Z][A-Z.\-]{0,9}$/.test(sym))return {err:'Enter a symbol.'};
  if(!(qty>0))return {err:'Enter a quantity above 0.'};
  const pos=tpos(sym),tif=$('#ttif').value,lim=tnum('#tlim'),stp=tnum('#tstp'),ext=$('#text').checked&&!$('#text').disabled;
  if(side==='buy'&&pos<0)return {err:'You are short '+sym+'. Use Buy to cover.'};
  if(side==='sell'&&!(pos>0))return {err:'You don’t own '+sym+'. Use Sell short to open a short.'};
  if(side==='sell'&&qty>pos+1e-9)return {err:'You only own '+(+pos.toFixed(6))+' shares. Selling more would flip you short; sell your shares first, then Sell short.'};
  if(side==='short'&&pos>0)return {err:'You hold '+sym+' long. Sell it first, then Sell short.'};
  if(side==='cover'&&!(pos<0))return {err:'You aren’t short '+sym+'.'};
  if(side==='cover'&&qty>-pos+1e-9)return {err:'You are only short '+(+(-pos).toFixed(6))+' shares.'};
  const o={symbol:sym,qty:String(qty),side:side==='buy'||side==='cover'?'buy':'sell',type,time_in_force:tif};
  if(type==='limit'||type==='stop_limit'){if(!(lim>0))return {err:'Enter a limit price.'};o.limit_price=String(lim)}
  if(type==='stop'||type==='stop_limit'){if(!(stp>0))return {err:'Enter a stop price.'};o.stop_price=String(stp)}
  if(ext)o.extended_hours=true;
  if(S.mkt.s==='night'){
    if(type!=='limit')return {err:'Overnight orders must be Limit orders. Switch the type to Limit.'};
    if(tif!=='day'&&tif!=='gtc')return {err:'Overnight orders must be Day or GTC.'};
  }
  const tp=tnum('#ttp'),sl=tnum('#tsl'),ref=o.limit_price?lim:tradeLast();
  if(tp>0||sl>0){
    if(!(type==='market'||type==='limit')||!(side==='buy'||side==='short'))return {err:'Take profit / stop loss works on Buy or Sell short orders that are Market or Limit.'};
    if(!(tif==='day'||tif==='gtc'))return {err:'Take profit / stop loss needs Day or GTC.'};
    const up=side==='buy';
    if(tp>0){if(isFinite(ref)&&(up?tp<=ref:tp>=ref))return {err:'Take profit must be '+(up?'above':'below')+' '+usd(ref)+'.'};o.take_profit={limit_price:String(tp)}}
    if(sl>0){if(isFinite(ref)&&(up?sl>=ref:sl<=ref))return {err:'Stop loss must be '+(up?'below':'above')+' '+usd(ref)+'.'};o.stop_loss={stop_price:String(sl)}}
    o.order_class='bracket';
  }
  const px=o.limit_price?lim:o.stop_price&&type==='stop'?stp:tradeLast(),est=isFinite(px)?qty*px:NaN;
  const sum=SIDE_LBL[side]+' '+qty+' '+sym+' · '+({market:'Market',limit:'Limit '+usd(lim),stop:'Stop '+usd(stp),stop_limit:'Stop limit '+usd(stp)+' / '+usd(lim)})[type]+' · '+tif.toUpperCase()+(ext?' · extended hours':'')+(o.take_profit?' · TP '+usd(tp):'')+(o.stop_loss?' · SL '+usd(sl):'');
  return {o,est,sum,sym,qty};
}
function tradeForm(){
  const t=T.type,lim=t==='limit'||t==='stop_limit',stp=t==='stop'||t==='stop_limit';
  $('#tlimw').hidden=!lim;$('#tstpw').hidden=!stp;
  const extOk=t==='limit'&&$('#ttif').value==='day'&&S.mkt.s!=='night';
  $('#text').disabled=!extOk;if(!extOk)$('#text').checked=false;
  document.querySelectorAll('#tside button').forEach(b=>b.classList.toggle('on',b.dataset.s===T.side));
  document.querySelectorAll('#ttype button').forEach(b=>b.classList.toggle('on',b.dataset.t===T.type));
  const go=$('#tgo');go.className='btn tgo '+(T.side==='buy'||T.side==='cover'?'buy':'sell');
  go.textContent=SIDE_LBL[T.side]+' '+(($('#tqty').value||'').trim()||'')+' '+(T.sym||'');go.disabled=T.busy;
  const pos=tpos(T.sym),px=tradeLast();
  $('#tpx').textContent=isFinite(px)?usd(px):'';
  $('#tposinfo').innerHTML=pos?'Position: <b class="'+(pos>0?'up':'dn')+'">'+(pos>0?'long ':'short ')+(+Math.abs(pos).toFixed(6))+'</b>':'No position';
  const q=tnum('#tqty'),p2=lim?tnum('#tlim'):stp&&t==='stop'?tnum('#tstp'):px;
  $('#test').textContent=q>0&&isFinite(p2)?'Estimated '+(T.side==='buy'||T.side==='cover'?'cost ':'proceeds ')+usd(q*p2):'';
  const quick=T.side==='sell'||T.side==='cover'?[25,50,100]:[];
  $('#tquick').innerHTML=quick.map(x=>'<button type="button" data-pct="'+x+'">'+x+'%</button>').join('');
  lvDraw();
}
function tradeSummary(){
  const a=S.acct;if(!a){$('#tsum').innerHTML='<span class="mu">Loading account…</span>';return}
  const eq=+a.equity,le=+a.last_equity,d=eq-le;
  const cell=(l,v,c)=>'<div><span>'+l+'</span><b class="'+(c||'')+'">'+v+'</b></div>';
  $('#tsum').innerHTML=cell('Equity',usd(eq))+cell('Cash',usd(+a.cash))+cell('Buying power',usd(+a.buying_power))+cell('Day P/L',sg(d),cls(d));
}
function tradeList(){
  const v=T.view,el=$('#tlist');
  document.querySelectorAll('#ttabs button').forEach(b=>b.classList.toggle('on',b.dataset.v===v));
  const open=S.orders.filter(o=>OPEN_ST.includes(o.status)),hist=S.orders.filter(o=>!OPEN_ST.includes(o.status));
  document.querySelector('#ttabs [data-v=open]').textContent='Orders'+(open.length?' ('+open.length+')':'');
  document.querySelector('#ttabs [data-v=pos]').textContent='Positions'+(S.pos.length?' ('+S.pos.length+')':'');
  const sure=(k,txt)=>'<button class="tb'+(T.sure===k?' sure':'')+'" data-act="'+k+'">'+(T.sure===k?'Sure?':txt)+'</button>';
  if(v==='pos'){
    el.innerHTML=S.pos.length?'<table><thead><tr><th>Symbol</th><th>Qty</th><th>Avg</th><th>Last</th><th>P/L</th><th>'+sure('closeall','Close all')+'</th></tr></thead><tbody>'+S.pos.map(p=>{const pl=+p.unrealized_pl,q=+p.qty;
      return '<tr class="row" data-sym="'+esc(p.symbol)+'"><td><b>'+esc(p.symbol)+'</b>'+(q<0?' <small class="dn">short</small>':'')+'</td><td>'+(+q.toFixed(4))+'</td><td>'+usd(+p.avg_entry_price)+'</td><td>'+usd(+p.current_price)+'</td><td class="'+cls(pl)+'">'+sg(pl)+'<small> '+pc(+p.unrealized_plpc*100)+'</small></td><td>'+sure('close:'+p.symbol,'Close')+'</td></tr>'}).join('')+'</tbody></table>':'<div class="aempty">No open positions.</div>';
  }else if(v==='open'){
    el.innerHTML=open.length?'<table><thead><tr><th>Order</th><th>Type</th><th>Status</th><th>'+sure('cancelall','Cancel all')+'</th></tr></thead><tbody>'+open.map(o=>{
      const px=o.limit_price?usd(+o.limit_price):o.stop_price?usd(+o.stop_price):'';
      return '<tr class="row" data-sym="'+esc(o.symbol)+'"><td><b class="'+(o.side==='buy'?'up':'dn')+'">'+esc(o.side)+'</b> '+(+o.qty)+' <b>'+esc(o.symbol)+'</b></td><td>'+esc(o.type.replace('_',' '))+(px?' '+px:'')+' · '+esc(o.time_in_force)+'</td><td>'+esc(o.status.replace(/_/g,' '))+'</td><td><button class="tb" data-cancel="'+esc(o.id)+'">Cancel</button></td></tr>'}).join('')+'</tbody></table>':'<div class="aempty">No open orders.</div>';
  }else{
    el.innerHTML=hist.length?'<table><thead><tr><th>When</th><th>Order</th><th>Status</th><th>Fill</th></tr></thead><tbody>'+hist.slice(0,60).map(o=>{
      return '<tr class="row" data-sym="'+esc(o.symbol)+'"><td>'+new Date(o.submitted_at).toLocaleString([],{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+'</td><td><b class="'+(o.side==='buy'?'up':'dn')+'">'+esc(o.side)+'</b> '+(+o.qty)+' <b>'+esc(o.symbol)+'</b></td><td class="'+(o.status==='filled'?'':'mu')+'">'+esc(o.status.replace(/_/g,' '))+'</td><td>'+(+o.filled_qty?usd(+o.filled_avg_price):'—')+'</td></tr>'}).join('')+'</tbody></table>':'<div class="aempty">No past orders.</div>';
  }
}
/* chart levels: the ticket's stop loss / take profit / stop / limit prices, drawn on the single chart and draggable there */
const LV={sl:{inp:'#tsl',name:'Stop loss',col:'#ff4d4f'},tp:{inp:'#ttp',name:'Take profit',col:'#00d26a'},stp:{inp:'#tstp',w:'#tstpw',name:'Stop',col:'#ff9800'},lim:{inp:'#tlim',w:'#tlimw',name:'Limit',col:'#58a6ff'}};
S.levels=sym=>{
  if($('#trade').hidden||!sym||sym!==T.sym)return [];
  const ref=tradeLast(),q=tnum('#tqty'),out=[];
  for(const k in LV){
    const d=LV[k];if(d.w&&$(d.w).hidden)continue;const p=tnum(d.inp);if(!(p>0))continue;
    let note='';
    if(isFinite(ref)&&ref>0){
      note=((p-ref)/ref*100>=0?'+':'')+((p-ref)/ref*100).toFixed(2)+'%';
      if((k==='sl'||k==='tp')&&q>0)note+='  '+sg((T.side==='short'?-1:1)*(p-ref)*q);
    }
    out.push({k,p,name:d.name,col:d.col,note});
  }
  return out;
};
S.levelSet=(k,p)=>{
  const d=LV[k];if(!d)return;$(d.inp).value=String(+p.toFixed(p<1?4:2));
  if(k==='sl'||k==='tp')$('#tbr').open=true;
  T.confirm=null;$('#tconf').hidden=true;tradeForm();
};
let lvRaf=0;
function lvDraw(){if(lvRaf||$('#trade').hidden)return;lvRaf=requestAnimationFrame(()=>{lvRaf=0;try{draw()}catch(_){}})}
function tradeRender(){
  if($('#trade').hidden)return;
  tradeSummary();tradeForm();tradeList();
}
const _render=render;render=function(){_render.apply(this,arguments);tradeRender()};
const _pick=pick;pick=function(sym){const r=_pick.apply(this,arguments);tradeSync(sym);return r};
function tradeMsg(m,c){const e=$('#terr');e.className=c||'';e.textContent=m||''}
$('#tradebtn').onclick=()=>tradeOpen($('#trade').hidden);
/* drag the bar above Positions / Orders / History to make that part taller (double-click resets) */
{const tr=$('#trade'),bar=$('#tsplit'),bot=$('#tbot'),DEF=260;
  const set=h=>{const max=tr.clientHeight-170;h=Math.max(100,Math.min(max>100?max:100,Math.round(h)));tr.style.setProperty('--tbot',h+'px');return h};
  const saved=+store.get('sm.tbot',0);if(saved)tr.style.setProperty('--tbot',saved+'px');
  let y0=0,h0=0,cur=0;
  bar.addEventListener('pointerdown',e=>{if(e.button)return;y0=e.clientY;h0=bot.getBoundingClientRect().height;cur=h0;bar.classList.add('drag');bar.setPointerCapture(e.pointerId);e.preventDefault()});
  bar.addEventListener('pointermove',e=>{if(!bar.classList.contains('drag'))return;cur=set(h0+(y0-e.clientY))});
  const end=()=>{if(!bar.classList.contains('drag'))return;bar.classList.remove('drag');store.set('sm.tbot',Math.round(cur))};
  bar.addEventListener('pointerup',end);bar.addEventListener('pointercancel',end);
  bar.addEventListener('dblclick',()=>{tr.style.setProperty('--tbot',DEF+'px');store.set('sm.tbot',DEF)});
}
$('#tx').onclick=()=>tradeOpen(false);
$('#tsym').addEventListener('input',e=>{e.target.value=e.target.value.toUpperCase();T.sym=e.target.value.trim();T.confirm=null;$('#tconf').hidden=true;clearTimeout(T.t);T.t=setTimeout(()=>{tradeQuote();tradeRender()},350)});
$('#tside').onclick=e=>{const b=e.target.closest('button');if(!b)return;T.side=b.dataset.s;T.confirm=null;$('#tconf').hidden=true;tradeMsg('');tradeForm()};
$('#ttype').onclick=e=>{const b=e.target.closest('button');if(!b)return;T.type=b.dataset.t;T.confirm=null;$('#tconf').hidden=true;tradeMsg('');tradeForm()};
$('#tquick').onclick=e=>{const b=e.target.closest('button');if(!b)return;const pos=Math.abs(tpos(T.sym));$('#tqty').value=+(pos*b.dataset.pct/100).toFixed(b.dataset.pct==='100'?6:4);tradeForm()};
['#tqty','#tlim','#tstp','#ttif','#text','#ttp','#tsl'].forEach(s=>$(s).addEventListener('input',()=>{T.confirm=null;$('#tconf').hidden=true;tradeForm()}));
$('#tform').addEventListener('click',e=>{
  const b=e.target.closest('.tpin');if(!b)return;
  const k=b.dataset.k,last=tradeLast();
  if(!isFinite(last)){tradeMsg('No price for '+(T.sym||'this symbol')+' yet. Wait for a quote.','dn');return}
  const buyish=T.side==='buy'||T.side==='cover',f={sl:T.side==='short'?1.02:.98,tp:T.side==='short'?.96:1.04,stp:buyish?1.02:.98,lim:buyish?.99:1.01}[k];
  tradeMsg('');if(!(tnum(LV[k].inp)>0))S.levelSet(k,last*f);
  if(S.tab!=='charts'||S.multi){tradeMsg('Open the single chart to drag it.','')}
  $(LV[k].inp).focus();
});
$('#tform').onsubmit=e=>{
  e.preventDefault();if(T.busy)return;tradeMsg('');
  const r=tradeBuild();if(r.err){tradeMsg(r.err,'dn');return}
  T.confirm=r;$('#tconfsum').textContent=r.sum+(isFinite(r.est)?'  (≈ '+usd(r.est)+')':'');$('#tconf').hidden=false;
};
$('#tback').onclick=()=>{T.confirm=null;$('#tconf').hidden=true};
$('#tok').onclick=async()=>{
  const r=T.confirm;if(!r||T.busy)return;T.busy=true;$('#tok').disabled=true;tradeForm();
  try{
    await req(TRADE,'/orders',{method:'POST',body:r.o});
    tradeMsg('Order placed: '+r.sum,'up');$('#tqty').value='';T.confirm=null;$('#tconf').hidden=true;
    refresh();setTimeout(refresh,1500);
  }catch(err){tradeMsg(err.message,'dn')}
  T.busy=false;$('#tok').disabled=false;tradeForm();
};
$('#ttabs').onclick=e=>{const b=e.target.closest('button');if(b){T.view=b.dataset.v;T.sure=null;tradeList()}};
$('#tlist').onclick=async e=>{
  const b=e.target.closest('button');
  if(!b){const tr=e.target.closest('tr.row');if(tr&&tr.dataset.sym){pick(tr.dataset.sym,true)}return}
  if(b.dataset.cancel){try{await req(TRADE,'/orders/'+encodeURIComponent(b.dataset.cancel),{method:'DELETE'});tradeMsg('Order canceled.','up')}catch(err){tradeMsg(err.message,'dn')}refresh();return}
  const k=b.dataset.act;if(!k)return;
  if(T.sure!==k){T.sure=k;tradeList();setTimeout(()=>{if(T.sure===k){T.sure=null;tradeList()}},3000);return}
  T.sure=null;
  try{
    if(k==='closeall'){await req(TRADE,'/positions?cancel_orders=true',{method:'DELETE'});tradeMsg('Closing all positions.','up')}
    else if(k==='cancelall'){await req(TRADE,'/orders',{method:'DELETE'});tradeMsg('Canceling all open orders.','up')}
    else if(k.startsWith('close:')){await req(TRADE,'/positions/'+encodeURIComponent(k.slice(6)),{method:'DELETE'});tradeMsg('Closing '+k.slice(6)+'.','up')}
  }catch(err){tradeMsg(err.message,'dn')}
  refresh();setTimeout(refresh,1500);
};
setInterval(()=>{if(!$('#trade').hidden&&tradeOn()&&!document.hidden)refresh()},10000);
document.addEventListener('keydown',e=>{
  if(e.key.toLowerCase()!=='t'||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey||e.repeat||!tradeOn())return;
  if(e.target.closest&&e.target.closest('input,textarea,select,[contenteditable],dialog'))return;
  if(!$('#imodal').hidden)return;
  e.preventDefault();tradeOpen($('#trade').hidden);
});

/* ---------- Account list in the menu ---------- */
function initAccts(){
  let l=store.get('sm.accts',null);
  if(!Array.isArray(l))l=[];
  if(!l.some(x=>x.id==='main'))l.unshift({id:'main',type:'ledger',name:'Ledger'});
  if(!l.some(x=>x.id==='paper'))l.splice(l.filter(x=>x.type==='ledger').length,0,{id:'paper',type:'paper',name:'Alpaca paper'});
  S.accts=l.filter(x=>x&&x.id&&['ledger','paper','live'].includes(x.type));store.set('sm.accts',S.accts);
  useAcct(store.get('sm.acct','main'));
}
function useAcct(id){
  const a=S.accts.find(x=>x.id===id&&x.type!=='live')||S.accts[0];
  S.acctId=a.id;store.set('sm.acct',a.id);
  if(a.type==='ledger'){const k=ledKeys(a.id);S.led=store.get(k.l,[]);S.cash0=store.get(k.c,100000);S.acctKeys=null}
  else S.acctKeys=a.id==='paper'?null:slotKeys(a.id);
  S.rawCache=null;S.pvIntra=null;
  setMode(a.type==='ledger'?'ledger':'alpaca');renderAccts();
  if($('#menu').classList.contains('open'))$('#mcash').value=S.cash0;
}
const newId=()=>{let i;do i=Math.random().toString(36).slice(2,8);while(S.accts.some(x=>x.id===i));return i};
function saveAccts(){store.set('sm.accts',S.accts)}
const aesc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
let ACCT_UI={add:null,ren:null,del:null,msg:''};
function renderAccts(){
  $('#accts').innerHTML=ACCT_TYPES.map(([t,title,sub])=>{
    const rows=S.accts.filter(x=>x.type===t).map(x=>{
      const on=x.id===S.acctId,fixed=x.id==='main'||x.id==='paper';
      const name=ACCT_UI.ren===x.id?'<input class="arename" data-id="'+x.id+'" value="'+aesc(x.name)+'" maxlength="30" aria-label="Account name">':'<button class="aname" data-use="'+x.id+'">'+aesc(x.name)+'</button>';
      return '<div class="arow'+(on?' on':'')+'">'+name+'<button class="ai" data-ren="'+x.id+'" title="Rename" aria-label="Rename">✎</button>'+(fixed?'':'<button class="ai'+(ACCT_UI.del===x.id?' sure':'')+'" data-del="'+x.id+'" title="Delete" aria-label="Delete">'+(ACCT_UI.del===x.id?'Sure?':'✕')+'</button>')+'</div>';
    }).join('')||'<div class="aempty">None yet</div>';
    let form='';
    if(ACCT_UI.add===t){
      form=t==='ledger'?'<form class="aform" data-t="ledger"><input name="name" placeholder="Name" maxlength="30" required autocomplete="off"><input name="cash" type="number" step="any" min="0" placeholder="Starting cash" value="100000"><button class="btn pri">Add ledger</button></form>'
        :t==='paper'?'<form class="aform" data-t="paper"><input name="name" placeholder="Name" maxlength="30" required autocomplete="off"><input name="kid" placeholder="Paper key ID" required autocomplete="off" spellcheck="false"><input name="sec" type="password" placeholder="Paper secret" required autocomplete="off" spellcheck="false"><button class="btn pri">Add paper account</button></form>'
        :'<div class="aempty">Live trading isn’t built into the app yet.</div>';
    }
    return '<div class="agrp"><div class="ahd"><span><b>'+title+'</b><small>'+sub+'</small></span><button class="aplus" data-add="'+t+'" title="Add" aria-label="Add to '+title+'"'+(t==='live'?' aria-disabled="true"':'')+'>+</button></div>'+rows+form+'</div>';
  }).join('')+(ACCT_UI.msg?'<div class="sub dn" style="margin:0">'+aesc(ACCT_UI.msg)+'</div>':'');
  const f=$('#accts .arename');if(f){f.focus();f.select()}
}
$('#accts').addEventListener('click',e=>{
  const t=e.target.closest('button');if(!t)return;
  ACCT_UI.msg='';
  if(t.dataset.use){ACCT_UI.ren=null;ACCT_UI.del=null;useAcct(t.dataset.use);return}
  if(t.dataset.add){const k=t.dataset.add;ACCT_UI.add=ACCT_UI.add===k?null:k;ACCT_UI.ren=null;ACCT_UI.del=null;renderAccts();const i=$('#accts .aform input');if(i)i.focus();return}
  if(t.dataset.ren){ACCT_UI.ren=t.dataset.ren;ACCT_UI.del=null;renderAccts();return}
  if(t.dataset.del){
    const id=t.dataset.del;
    if(ACCT_UI.del!==id){ACCT_UI.del=id;renderAccts();setTimeout(()=>{if(ACCT_UI.del===id){ACCT_UI.del=null;renderAccts()}},3000);return}
    ACCT_UI.del=null;const a=S.accts.find(x=>x.id===id);if(!a)return;
    S.accts=S.accts.filter(x=>x.id!==id);saveAccts();
    if(a.type==='ledger'){const k=ledKeys(id);store.set(k.l,null);store.set(k.c,null)}
    else if(PLAT.keys&&PLAT.keys.setSlot)PLAT.keys.setSlot(id,null);else store.set('sm.alpaca.'+id,null);
    if(S.acctId===id)useAcct('main');else renderAccts();
  }
});
$('#accts').addEventListener('submit',e=>{
  e.preventDefault();const f=e.target,t=f.dataset.t,name=f.name.value.trim();
  if(!name)return;
  if(S.accts.some(x=>x.type===t&&x.name.toLowerCase()===name.toLowerCase())){ACCT_UI.msg='You already have one named “'+name+'”.';renderAccts();return}
  const id=newId();
  if(t==='ledger'){
    const c=parseFloat(f.cash.value);if(!isFinite(c)||c<0){ACCT_UI.msg='Starting cash must be 0 or more.';renderAccts();return}
    S.accts.push({id,type:'ledger',name});store.set(ledKeys(id).l,[]);store.set(ledKeys(id).c,c);
  }else{
    const k={id:f.kid.value.trim(),secret:f.sec.value.trim()};if(!k.id||!k.secret)return;
    if(PLAT.keys&&PLAT.keys.setSlot)PLAT.keys.setSlot(id,k);else store.set('sm.alpaca.'+id,k);
    S.accts.push({id,type:'paper',name});
  }
  saveAccts();ACCT_UI.add=null;useAcct(id);
});
function finishRename(inp){
  const id=inp.dataset.id,a=S.accts.find(x=>x.id===id),n=inp.value.trim();
  ACCT_UI.ren=null;
  if(a&&n&&n!==a.name){if(S.accts.some(x=>x.id!==id&&x.type===a.type&&x.name.toLowerCase()===n.toLowerCase()))ACCT_UI.msg='You already have one named “'+n+'”.';else{a.name=n;saveAccts()}}
  renderAccts();if(id===S.acctId)setMode(S.mode);
}
$('#accts').addEventListener('keydown',e=>{
  if(!e.target.classList.contains('arename'))return;
  if(e.key==='Enter'){e.preventDefault();e.target.onblur=null;finishRename(e.target)}
  else if(e.key==='Escape'){e.stopPropagation();e.target.onblur=null;ACCT_UI.ren=null;renderAccts()}
});
$('#accts').addEventListener('focusout',e=>{if(e.target.classList&&e.target.classList.contains('arename')&&ACCT_UI.ren)finishRename(e.target)});

/* ---------- Menu sidebar: starting cash, API keys, new window ---------- */
function menuOpen(on){
  $('#menu').classList.toggle('open',on);$('#menuback').classList.toggle('open',on);
  if(on){$('#mcash').value=S.cash0;$('#mkid').value=S.keys.id;$('#mksec').value=S.keys.secret;$('#mcashmsg').textContent='';$('#mkeymsg').textContent=''}
}
$('#menubtn').onclick=()=>menuOpen(!$('#menu').classList.contains('open'));
$('#menux').onclick=()=>menuOpen(false);
$('#menuback').onclick=()=>menuOpen(false);
document.addEventListener('keydown',e=>{if(e.key==='Escape')menuOpen(false)});
$('#mcashsave').onclick=()=>{
  const n=parseFloat(String($('#mcash').value).replace(/[$,]/g,'')),m=$('#mcashmsg');
  if(!isFinite(n)||n<0){m.className='dn';m.textContent='Enter an amount of 0 or more.';return}
  S.cash0=n;saveLedger();m.className='up';m.textContent='Saved. Starting cash is now '+usd(n)+'.';refresh();
};
$('#mkeysave').onclick=()=>{
  const id=$('#mkid').value.trim(),secret=$('#mksec').value.trim(),m=$('#mkeymsg');
  if(!id||!secret){m.className='dn';m.textContent='Enter both the key ID and the secret.';return}
  S.keys={id,secret};if(PLAT.keys)PLAT.keys.set(S.keys);else store.set('sm.alpaca',S.keys);WS.stop=false;WS.err='';if(!PLAT.stream&&WS.ws)WS.ws.close();
  m.className='up';m.textContent='Saved. Reconnecting with the new keys.';refresh();
};
function openWindow(){
  if(S.tab==='docs'){openDocsWin();return}
  if(S.tab==='learn'){openLearnWin();return}
  const shown=new Set([S.tab,S.split?S.tab2:null]),t=TABS.find(x=>!shown.has(x))||S.tab;
  const w=window.open(location.href.split('#')[0]+'#tab='+t,'_blank','popup=yes,width=1500,height=950');
  if(!w)status('Your browser blocked the new window. Allow pop-ups for this page.');
}
$('#winbtn').onclick=openWindow;
function openLearnWin(){if(PLAT.openLearn){PLAT.openLearn();return}const w=window.open('learn.html','learn','popup=yes,width=980,height=900');if(w&&w.focus)w.focus()}
function openDocsWin(){if(PLAT.openDocs){PLAT.openDocs();return}const w=window.open('docs.html','docs','popup=yes,width=980,height=900');if(w&&w.focus)w.focus()}
$('#menulearn').onclick=()=>{menuOpen(false);openLearnWin()};
$('#menudocs').onclick=()=>{menuOpen(false);openDocsWin()};
if(PLAT.update){$('#menuupsec').style.display='';let lastUp='';
  const upRender=u=>{const t={dev:'Updates are off while running from source.',portable:'The portable exe cannot update itself. Use the installer version for automatic updates.',unavailable:'Updater not available.',idle:'Not checked yet.',checking:'Checking for updates...',current:'You are up to date.',downloading:'Downloading '+(u.version||'update')+(u.pct?' ('+u.pct+'%)':'')+'...',ready:'Version '+u.version+' is ready. It installs when you close the app, or restart now.',error:'Could not check: '+(u.err||'unknown error')}[u.state]||'';
    $('#upst').textContent='SuperTrade '+u.current+' | '+t;$('#upins').style.display=u.state==='ready'?'':'none';$('#upchk').disabled=!['idle','current','error'].includes(u.state);
    if(u.state==='ready'&&lastUp!=='ready')status('Update '+u.version+' downloaded. Open the Menu to restart and install.');lastUp=u.state};
  PLAT.update.get().then(upRender);PLAT.update.onState(upRender);
  $('#upchk').onclick=()=>PLAT.update.check().then(upRender);$('#upins').onclick=()=>PLAT.update.install()}
if(PLAT.openSentinel){$('#menusentsec').style.display='';$('#menusent').onclick=async()=>{menuOpen(false);try{const r=await PLAT.openSentinel();if(r&&r.err)status(r.err);else if(r&&r.canceled)status('')}catch(e){status('Could not open Sentinel: '+e.message)}}}
/* Docs and Learn are pages in frames. Keys pressed inside a frame are passed up so the hotkeys keep working. */
function frameOn(){[['docs','docs.html'],['learn','learn.html']].forEach(([k,u])=>{const f=$('#'+k+'f');if(f&&!f.getAttribute('src')&&(S.tab===k||(S.split&&S.tab2===k)))f.src=u})}
window.addEventListener('message',e=>{
  const m=e.data;if(!m||m.st!=='key'||(e.source!==$('#docsf').contentWindow&&e.source!==$('#learnf').contentWindow))return;
  document.dispatchEvent(new KeyboardEvent('keydown',{key:String(m.key||''),ctrlKey:!!m.ctrl,shiftKey:!!m.shift,altKey:!!m.alt,metaKey:!!m.meta,bubbles:true,cancelable:true}));
});
{const mi=$('#msecmail');if(mi){mi.value=store.get('sm.secmail','');mi.onchange=()=>store.set('sm.secmail',mi.value.trim())}}
$('#menuwin').onclick=()=>{menuOpen(false);openWindow()};

/* ---------- Draggable divider for the split view ---------- */
{
  const bar=$('#splitbar'),main=$('main');let dragging=false,pend=false;
  const setRatio=r=>{r=Math.max(.2,Math.min(.8,r));main.style.setProperty('--ratio',r);store.set('sm.splitw',r)};
  setRatio(+store.get('sm.splitw',.5)||.5);
  const redraw=()=>{if(pend)return;pend=true;requestAnimationFrame(()=>{pend=false;window.dispatchEvent(new Event('resize'))})};
  bar.addEventListener('pointerdown',e=>{dragging=true;bar.classList.add('drag');try{bar.setPointerCapture(e.pointerId)}catch(_){}e.preventDefault()});
  bar.addEventListener('pointermove',e=>{
    if(!dragging)return;
    const cs=getComputedStyle(main),pl=parseFloat(cs.paddingLeft)||0,pr=parseFloat(cs.paddingRight)||0,r=main.getBoundingClientRect(),w=r.width-pl-pr-14;
    if(w<=0)return;setRatio((e.clientX-r.left-pl-7)/w);redraw();
  });
  const end=()=>{dragging=false;bar.classList.remove('drag')};
  bar.addEventListener('pointerup',end);bar.addEventListener('pointercancel',end);
  bar.addEventListener('dblclick',()=>{setRatio(.5);redraw()});
}

/* ---------- Keyboard: arrows pick the selected multichart panel, R resets the view ---------- */
function resetView(){
  if(S.multi){const p=MC.panels[MC.sel];if(p&&p.vx0){p.vx={...p.vx0};mcHead(p);drawMini(p)}}
  else if(S.vx0){S.vx={...S.vx0};chartHead();draw()}
}
document.addEventListener('keydown',e=>{
  if(e.ctrlKey||e.metaKey||e.altKey||e.shiftKey||e.repeat)return;
  if(e.target.closest&&e.target.closest('input,textarea,select,[contenteditable],dialog'))return;
  if(!$('#imodal').hidden)return;
  const k=e.key.toLowerCase(),i='123456789'.indexOf(k);
  if(i>=0&&k.length===1){const t=S.tabs[i];if(t){e.preventDefault();activateTab(t.id)}return}
  if(k==='q'||k==='e'){const n=S.tabs.length,j=S.tabs.findIndex(t=>t.id===S.tid),t=S.tabs[(j+(k==='e'?1:n-1))%n];if(t){e.preventDefault();activateTab(t.id)}return}
  if(k===' '){if($('#t-charts').classList.contains('on')&&!e.target.closest('[role=link]')){e.preventDefault();document.addEventListener('keyup',ev=>{if(ev.key===' ')ev.preventDefault()},{once:true,capture:true});if(S.multi){const p=MC.panels[MC.sel],i=p&&p.el.querySelector('.mcs');if(i){i.focus();i.select()}}else spotOpen()}return}
  if(k==='s'){e.preventDefault();$('#splitbtn').click()}
  else if(k==='w'){e.preventDefault();openWindow()}
  else if(k==='d'){e.preventDefault();openDocsWin()}
  else if(k==='l'){e.preventDefault();openLearnWin()}
  else if(k==='x'&&$('#t-charts').classList.contains('on')){e.preventDefault();clearDrawings()}
});
document.addEventListener('keydown',e=>{
  if(!(e.ctrlKey||e.metaKey)||e.altKey||e.shiftKey)return;
  const k=e.key.toLowerCase();
  if(k==='t'){e.preventDefault();newTab()}else if(k==='w'){e.preventDefault();closeTab(S.tid)}
});
/* Tab no longer hops between buttons; it only moves between boxes while you are typing in one */
document.addEventListener('keydown',e=>{
  if(e.key!=='Tab'||e.ctrlKey||e.metaKey||e.altKey)return;
  if(e.target.closest&&e.target.closest('input,textarea,select,[contenteditable]'))return;
  e.preventDefault();
},true);
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('button');if(b)b.blur()},true);
let CKEY=null;
document.addEventListener('keydown',e=>{
  if(e.ctrlKey||e.metaKey||e.altKey||(e.key!=='c'&&e.key!=='C')||e.repeat)return;
  if(e.target.closest&&e.target.closest('input,textarea,select,[contenteditable],dialog'))return;
  if(!$('#t-charts').classList.contains('on'))return;
  CKEY={prev:S.tool,t:Date.now()};
  S.tool='cursor';S.draft=null;S.draftOwner=null;syncDtools();redrawAll();
});
document.addEventListener('keyup',e=>{
  if(e.key!=='c'&&e.key!=='C')return;
  const c=CKEY;CKEY=null;
  if(c&&Date.now()-c.t>300&&c.prev!=='cursor'){S.tool=c.prev;syncDtools();redrawAll()}
});
$('#cvreset').onclick=resetView;
/* + / = zoom the chart in, - zooms it out (the selected chart in multichart). Ctrl with these keys still zooms the whole app. */
document.addEventListener('keydown',e=>{
  if(e.ctrlKey||e.metaKey||e.altKey)return;
  const k=e.key,zin=k==='+'||k==='=',zout=k==='-'||k==='_';
  if(!zin&&!zout)return;
  if(e.target.closest&&e.target.closest('input,textarea,select,[contenteditable],dialog'))return;
  if(!$('#t-charts').classList.contains('on')||!$('#imodal').hidden)return;
  const f=zin?1/1.25:1.25;
  if(S.multi){const p=MC.panels[MC.sel];if(!p||!p.vx||!p.view||p.view.length<3)return;e.preventDefault();vxZoom(p.vx,p.view.length,.5,f);mcHead(p);drawMini(p)}
  else{if(!S.vx||S.view.length<3)return;e.preventDefault();vxZoom(S.vx,S.view.length,.5,f);chartHead();draw()}
});
document.addEventListener('keydown',e=>{
  if(e.key!=='Enter'||e.ctrlKey||e.metaKey||e.altKey||e.shiftKey||!$('#t-charts').classList.contains('on'))return;
  if(e.target.closest&&e.target.closest('input,textarea,select,button,[contenteditable],dialog'))return;
  if(!$('#imodal').hidden)return;
  if(!S.multi){S.fromMulti=false;e.preventDefault();setMulti(true);return}
  const p=MC.panels[MC.sel],c=MC.cfg[MC.sel];
  if(!p||!c||!c.sym)return;
  e.preventDefault();p.el.querySelector('.mco').click();
});
document.addEventListener('keydown',e=>{
  if(e.ctrlKey||e.metaKey||e.altKey)return;
  const k=e.key,arrow={ArrowLeft:-1,ArrowRight:1};
  if(!(k in arrow||k==='ArrowUp'||k==='ArrowDown'||k==='r'||k==='R'))return;
  if(e.target.closest&&e.target.closest('input,textarea,select,[contenteditable],dialog'))return;
  if(!$('#t-charts').classList.contains('on'))return;
  if(k==='r'||k==='R'){e.preventDefault();resetView();return}
  if(!S.multi||!MC.panels.length)return;
  const cols=LAY[MC.n][0],i=MC.sel+(k in arrow?arrow[k]:k==='ArrowUp'?-cols:cols);
  e.preventDefault();
  if(i>=0&&i<MC.n)mcSelect(i,e.shiftKey);
});

/* ---------- Opening and closing bell ---------- */
const BELL={on:store.get('sm.bell',false),prev:null,t:0};
function bellSynth(kind){
  try{
    const AC=window.AudioContext||window.webkitAudioContext,ac=new AC(),n=kind==='open'?10:7,gap=kind==='open'?.3:.36;
    for(let h=0;h<n;h++){
      const t0=ac.currentTime+h*gap;
      [1,2.76,5.4,8.93].forEach((m,j)=>{const o=ac.createOscillator(),g=ac.createGain();o.type='sine';o.frequency.value=760*m;
        g.gain.setValueAtTime(0,t0);g.gain.linearRampToValueAtTime(.2/(j+1),t0+.008);g.gain.exponentialRampToValueAtTime(.0001,t0+2.6/(j+1));
        o.connect(g);g.connect(ac.destination);o.start(t0);o.stop(t0+2.7)});
    }
    setTimeout(()=>ac.close&&ac.close(),(n*gap+3)*1000);
  }catch(_){}
}
const playBell=kind=>bellSynth(kind);
setInterval(()=>{
  const now=Date.now(),s=marketState().s,prev=BELL.prev,gap=now-BELL.t;BELL.prev=s;BELL.t=now;
  if(!BELL.on||prev==null||gap>30000)return;
  if(s==='regular'&&prev!=='regular')playBell('open');
  else if(prev==='regular'&&s!=='regular')playBell('close');
},3000);
(()=>{const cb=$('#mbell');cb.checked=BELL.on;cb.onchange=()=>{BELL.on=cb.checked;store.set('sm.bell',BELL.on)};$('#mbelltest').onclick=()=>playBell('open')})();

/* ---------- Company page: price history and a technical read from Alpaca, financials from SEC EDGAR, analyst data from Yahoo ---------- */
const CO={sym:'',tok:0,memo:{}};
const coSymNow=()=>{
  const ct=curTab();if(ct.kind==='co')return ct.sym||'';
  if(S.split&&S.tab2==='co'){const t=[...S.tabs].reverse().find(x=>x.kind==='co');return t&&t.sym||''}
  return '';
};
function coMemo(key,fn,ttl=10*60e3){
  const m=CO.memo[key];if(m&&Date.now()-m.t<ttl)return m.p;
  const p=fn();CO.memo[key]={t:Date.now(),p};p.catch(()=>{if(CO.memo[key]&&CO.memo[key].p===p)delete CO.memo[key]});return p;
}
async function rawFetch(url){
  if(PLAT.fetchText)return PLAT.fetchText(url);
  const errs=[];
  for(const px of PROXIES){
    try{const ctl=new AbortController(),tm=setTimeout(()=>ctl.abort(),15000);let r;try{r=await fetch(px(url),{signal:ctl.signal})}finally{clearTimeout(tm)}if(!r.ok)throw new Error('HTTP '+r.status);return await r.text()}
    catch(e){errs.push(e.message)}
  }
  throw new Error('Could not reach '+new URL(url).hostname+' ('+errs[0]+')');
}
const jget=async u=>JSON.parse(await rawFetch(u));
const fmtM=v=>v==null||!isFinite(v)?'—':(v<0?'−':'')+'$'+cmp(Math.abs(v));
const fmtP=v=>v==null||!isFinite(v)?'—':(v>0?'+':'')+v.toFixed(1)+'%';
const dshort=d=>{const x=new Date(d+'T12:00:00Z');return x.toLocaleDateString('en-US',{month:'short',year:'2-digit',timeZone:'UTC'})};

/* --- price history --- */
function coBars(sym){
  return coMemo('bars:'+sym,async()=>{
    const start=new Date(Date.now()-5.1*365*864e5).toISOString().slice(0,10),out={};let tok=null;
    do{
      const q=new URLSearchParams({symbols:sym==='SPY'?'SPY':sym+',SPY',timeframe:'1Day',start,limit:'10000',adjustment:'split',feed:'iex'});if(tok)q.set('page_token',tok);
      const j=await req(DATA,'/stocks/bars?'+q);
      for(const s in (j.bars||{}))(out[s]=out[s]||[]).push(...j.bars[s].map(b=>({d:b.t.slice(0,10),o:b.o,h:b.h,l:b.l,c:b.c,v:b.v})));
      tok=j.next_page_token;
    }while(tok);
    if(!out[sym]||out[sym].length<2)throw new Error('No price history for '+sym+' on the free IEX feed.');
    return out;
  });
}
function coStats(b,spy){
  const n=b.length,c=b.map(x=>x.c),last=c[n-1],T=d=>Date.parse(d+'T12:00:00Z'),t1=T(b[n-1].d);
  const at=days=>{const t=t1-days*864e5;if(T(b[0].d)>t+5*864e5)return null;for(let i=n-1;i>=0;i--)if(T(b[i].d)<=t)return c[i];return null};
  const ret=base=>base?(last/base-1)*100:null;
  const yb=(()=>{const y=b[n-1].d.slice(0,4)+'-01-01';for(let i=0;i<n;i++)if(b[i].d>=y)return i>0?c[i-1]:null;return null})();
  const perf=[['1 day',n>1?ret(c[n-2]):null],['1 week',ret(at(7))],['1 month',ret(at(30))],['3 months',ret(at(91))],['6 months',ret(at(182))],['Year to date',ret(yb)],['1 year',ret(at(365))],['3 years',ret(at(1095))],['5 years',ret(at(1826))]];
  const y=b.slice(-252),hi=Math.max(...y.map(x=>x.h)),lo=Math.min(...y.map(x=>x.l));
  const r=[];for(let i=Math.max(1,n-252);i<n;i++)r.push(Math.log(c[i]/c[i-1]));
  const mean=r.reduce((a,x)=>a+x,0)/(r.length||1),vol=Math.sqrt(r.reduce((a,x)=>a+(x-mean)*(x-mean),0)/Math.max(1,r.length-1))*Math.sqrt(252)*100;
  let pk=0,dd=0;y.forEach(x=>{pk=Math.max(pk,x.c);dd=Math.min(dd,x.c/pk-1)});
  let beta=null,rel=null;
  if(spy&&spy.length>60){
    const sm=new Map(spy.map(x=>[x.d,x.c])),xs=[],ys=[];let pc0=null,ps0=null;
    b.slice(-253).forEach(x=>{const s=sm.get(x.d);if(s==null)return;if(pc0!=null){xs.push(Math.log(s/ps0));ys.push(Math.log(x.c/pc0))}pc0=x.c;ps0=s});
    if(xs.length>40){const mx=xs.reduce((a,v)=>a+v,0)/xs.length,my=ys.reduce((a,v)=>a+v,0)/ys.length;let cv=0,vx=0;xs.forEach((v,i)=>{cv+=(v-mx)*(ys[i]-my);vx+=(v-mx)*(v-mx)});beta=vx?cv/vx:null}
    const sb=spy.length>252?spy[spy.length-253].c:null,sl=spy[spy.length-1].c;if(sb&&n>252)rel=ret(c[n-253])-(sl/sb-1)*100;
  }
  return {last,perf,hi,lo,pos:hi>lo?(last-lo)/(hi-lo)*100:null,vol,dd:dd*100,beta,rel};
}
function coTech(b){
  const c=b.map(x=>x.c),n=c.length,last=c[n-1],s20=smaS(c,20)[n-1],s50=smaS(c,50)[n-1],s200=smaS(c,200)[n-1],rsi=rsiS(c,14)[n-1],mh=macdS(c,12,26,9).hist[n-1];
  const hi=Math.max(...b.slice(-252).map(x=>x.h)),m1=n>22?(last/c[n-22]-1)*100:null,rules=[];
  const R=(ok,txt)=>{if(ok!=null)rules.push([ok?1:-1,txt])};
  if(s50!=null)R(last>s50,'Price '+(last>s50?'above':'below')+' the 50-day average ('+usd(s50)+')');
  if(s200!=null)R(last>s200,'Price '+(last>s200?'above':'below')+' the 200-day average ('+usd(s200)+')');
  if(s50!=null&&s200!=null)R(s50>s200,'50-day average '+(s50>s200?'above':'below')+' the 200-day average');
  if(rsi!=null)R(rsi>=50,'RSI(14) is '+rsi.toFixed(0)+(rsi>70?' (overbought zone)':rsi<30?' (oversold zone)':rsi>=50?' (momentum up)':' (momentum down)'));
  if(mh!=null)R(mh>0,'MACD histogram is '+(mh>0?'positive':'negative'));
  if(m1!=null)R(m1>0,'1-month change is '+fmtP(m1));
  R(last>=hi*.9,last>=hi*.9?'Within 10% of the 52-week high':'More than 10% below the 52-week high');
  const sc=rules.reduce((a,r)=>a+r[0],0),v=sc>=3?'Bullish':sc<=-3?'Bearish':'Neutral';
  return {rules,score:sc,verdict:v,col:v==='Bullish'?'var(--up)':v==='Bearish'?'var(--dn)':'var(--ac)',s20,s50,s200,rsi};
}

/* --- SEC EDGAR --- */
async function secCik(sym){
  const m=store.get('sm.cik',{});if(m[sym])return m[sym];
  const j=await jget('https://www.sec.gov/files/company_tickers.json'),alt=sym.replace('.','-');
  let hit=null;for(const k in j){const r=j[k];if(r.ticker===sym||r.ticker===alt){hit=r;break}}
  if(!hit)throw new Error('No SEC filer found for '+sym+' (ETFs and foreign stocks usually have none).');
  m[sym]={cik:hit.cik_str,title:hit.title};store.set('sm.cik',m);return m[sym];
}
const pad10=n=>String(n).padStart(10,'0');
const MET=[
  ['Revenue','flow',['Revenues','RevenueFromContractWithCustomerExcludingAssessedTax','SalesRevenueNet','RevenueFromContractWithCustomerIncludingAssessedTax'],'USD'],
  ['Gross profit','flow',['GrossProfit'],'USD'],
  ['Operating income','flow',['OperatingIncomeLoss'],'USD'],
  ['Net income','flow',['NetIncomeLoss','ProfitLoss'],'USD'],
  ['EPS (diluted)','flow',['EarningsPerShareDiluted'],'USD/shares'],
  ['Operating cash flow','flow',['NetCashProvidedByUsedInOperatingActivities'],'USD'],
  ['Capital expenditure','flow',['PaymentsToAcquirePropertyPlantAndEquipment','PaymentsToAcquireProductiveAssets'],'USD'],
  ['Total assets','inst',['Assets'],'USD'],
  ['Total liabilities','inst',['Liabilities'],'USD'],
  ['Shareholders’ equity','inst',['StockholdersEquity','StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest'],'USD'],
  ['Cash','inst',['CashAndCashEquivalentsAtCarryingValue','CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents'],'USD'],
  ['Long-term debt','inst',['LongTermDebtNoncurrent','LongTermDebt'],'USD']
];
function secBuild(facts){
  const g=facts['us-gaap']||{},days=(a,b)=>(Date.parse(b)-Date.parse(a))/864e5;
  const ann={},qtr={},annEnds=new Set(),qtrEnds=new Set();
  MET.forEach(([name,type,tags,unit])=>{
    let best=null;
    tags.forEach(t=>{const u=g[t]&&g[t].units&&g[t].units[unit];if(!u||!u.length)return;const last=u.reduce((m,x)=>x.end>m?x.end:m,'');if(!best||last>best.last)best={u,last}});
    const A={},Q={};
    if(best){
      const u=best.u;
      if(type==='flow'){
        u.forEach(x=>{
          if(!x.start)return;const d=days(x.start,x.end);
          if(d>=330&&d<=400&&/^10-K/.test(x.form)){if(!A[x.end]||x.filed>A[x.end].filed)A[x.end]=x}
          else if(d>=80&&d<=100&&/^10-Q/.test(x.form)){if(!Q[x.end]||x.filed>Q[x.end].filed)Q[x.end]=x}
        });
        // Q4 is not reported on its own: full year minus the three quarters inside it
        Object.keys(A).forEach(e=>{
          if(Q[e])return;
          const qs=Object.keys(Q).filter(k=>days(k,e)>60&&days(k,e)<300);
          if(qs.length===3){const v=A[e].val-qs.reduce((s,k)=>s+Q[k].val,0);Q[e]={val:v,end:e,derived:true}}
        });
      }else{
        u.forEach(x=>{
          if(x.start)return;
          if(/^10-K/.test(x.form)){if(!A[x.end]||x.filed>A[x.end].filed)A[x.end]=x}
          if(/^10-(K|Q)/.test(x.form)){if(!Q[x.end]||x.filed>Q[x.end].filed)Q[x.end]=x}
        });
      }
    }
    ann[name]={};qtr[name]={};
    Object.keys(A).forEach(e=>{ann[name][e]=A[e].val});Object.keys(Q).forEach(e=>{qtr[name][e]=Q[e].val});
  });
  const ends=o=>[...new Set(Object.values(o).flatMap(r=>Object.keys(r)))].sort().reverse();
  const shares=(()=>{const u=((facts.dei||{}).EntityCommonStockSharesOutstanding||{}).units;const a=u&&u.shares;return a&&a.length?a.reduce((m,x)=>x.end>m.end?x:m).val:null})();
  let ae=ends(ann).filter(e=>ann['Revenue'][e]!=null||ann['Net income'][e]!=null).slice(0,8),qe=ends(qtr).filter(e=>qtr['Revenue'][e]!=null||qtr['Net income'][e]!=null).slice(0,8);
  return {ann,qtr,ae,qe,shares};
}
function secTable(D,key){
  const ends=key==='ann'?D.ae:D.qe,R=D[key];if(!ends.length)return '<div class="mu">No data in SEC filings for this period type.</div>';
  const col=ends.map(e=>'<th>'+(key==='ann'?e.slice(0,4)+' <span class="mu">'+dshort(e).split(' ')[0]+'</span>':dshort(e))+'</th>').join('');
  const val=(m,e)=>R[m]?R[m][e]:undefined,prev=e=>{const t=Date.parse(e)-365*864e5;return Object.keys(R['Revenue']).find(k=>Math.abs(Date.parse(k)-t)<25*864e5)};
  const row=(label,f,fmt,cl)=>'<tr><td>'+label+'</td>'+ends.map(e=>{const v=f(e);return '<td class="num '+(cl&&v!=null?cls(v):'')+'">'+(v==null||!isFinite(v)?'—':fmt(v))+'</td>'}).join('')+'</tr>';
  const m=name=>e=>val(name,e),div=(a,b)=>e=>{const x=val(a,e),y=val(b,e);return x!=null&&y?x/y*100:null};
  return '<div class="cotbl-w"><table class="cotbl"><thead><tr><th></th>'+col+'</tr></thead><tbody>'+
   row('Revenue',m('Revenue'),fmtM)+
   row('<span class="mu">growth vs year ago</span>',e=>{const p=prev(e),a=val('Revenue',e),b=p&&val('Revenue',p);return a!=null&&b?(a/b-1)*100:null},fmtP,true)+
   row('Gross profit',m('Gross profit'),fmtM)+row('<span class="mu">gross margin</span>',div('Gross profit','Revenue'),v=>v.toFixed(1)+'%')+
   row('Operating income',m('Operating income'),fmtM)+row('<span class="mu">operating margin</span>',div('Operating income','Revenue'),v=>v.toFixed(1)+'%')+
   row('Net income',m('Net income'),fmtM,true)+row('<span class="mu">net margin</span>',div('Net income','Revenue'),v=>v.toFixed(1)+'%')+
   row('EPS (diluted)',m('EPS (diluted)'),v=>'$'+v.toFixed(2))+
   row('Operating cash flow',m('Operating cash flow'),fmtM)+row('Capital expenditure',m('Capital expenditure'),fmtM)+
   row('Free cash flow',e=>{const a=val('Operating cash flow',e),b=val('Capital expenditure',e);return a!=null&&b!=null?a-b:null},fmtM,true)+
   row('Total assets',m('Total assets'),fmtM)+row('Total liabilities',m('Total liabilities'),fmtM)+row('Equity',m('Shareholders’ equity'),fmtM)+row('Cash',m('Cash'),fmtM)+row('Long-term debt',m('Long-term debt'),fmtM)+
   '</tbody></table></div>';
}
function secBars(D){
  const ends=[...D.ae].reverse();if(ends.length<2)return '';
  const one=(name,col)=>{
    const vals=ends.map(e=>D.ann[name][e]),mx=Math.max(...vals.filter(v=>v!=null).map(Math.abs),1);
    return '<div style="flex:1;min-width:260px"><div class="mu" style="font-size:12px">'+name+' by fiscal year</div><div class="cobars">'+ends.map((e,i)=>{const v=vals[i];return '<div title="'+e.slice(0,4)+': '+fmtM(v)+'"><i class="'+(v<0?'neg':'')+'" style="height:'+(v==null?0:Math.max(1,Math.abs(v)/mx*100))+'%;background:'+(v<0?'':col)+'"></i><span>'+e.slice(2,4)+'</span></div>'}).join('')+'</div></div>';
  };
  return '<div style="display:flex;gap:26px;flex-wrap:wrap;margin-bottom:8px">'+one('Revenue','#58a6ff')+one('Net income','#00d26a')+'</div>';
}
function coSec(sym){
  return coMemo('sec:'+sym,async()=>{
    const c=await secCik(sym),id=pad10(c.cik);
    const [facts,sub]=await Promise.all([jget('https://data.sec.gov/api/xbrl/companyfacts/CIK'+id+'.json'),jget('https://data.sec.gov/submissions/CIK'+id+'.json').catch(()=>null)]);
    return {c,D:secBuild(facts.facts||{}),sub};
  },30*60e3);
}

/* --- Yahoo: analysts, profile, key statistics (desktop app only, needs a cookie and crumb handled in the main process) --- */
function coYahoo(sym){
  return coMemo('yf:'+sym,async()=>{
    if(!PLAT.yahooSummary)throw new Error('Analyst data needs the desktop app.');
    const r=await PLAT.yahooSummary(sym);if(!r)throw new Error('Yahoo returned no data for '+sym+'.');return r;
  },15*60e3);
}
const yv=o=>o==null?null:typeof o==='object'?(o.raw!=null?o.raw:null):o;

/* --- drawing the price chart --- */
function coDrawChart(bars,rng){
  const cv=$('#co-cv');if(!cv)return;
  const dpr=window.devicePixelRatio||1,w=cv.clientWidth,h=cv.clientHeight;if(!w||!h)return;
  cv.width=w*dpr;cv.height=h*dpr;const g=cv.getContext('2d');g.scale(dpr,dpr);g.clearRect(0,0,w,h);
  const days={'1M':31,'6M':183,'1Y':366,'5Y':1830}[rng]||366,t1=Date.parse(bars[bars.length-1].d),v=bars.filter(b=>Date.parse(b.d)>=t1-days*864e5);
  if(v.length<2){g.fillStyle='#7d7d7d';g.fillText('Not enough history for this range',10,20);return}
  const lo=Math.min(...v.map(x=>x.c)),hi=Math.max(...v.map(x=>x.c)),pl=8,pr=58,pt=8,pb=20,pw=w-pl-pr,ph=h-pt-pb;
  const X=i=>pl+i/(v.length-1)*pw,Y=p=>pt+(hi-p)/(hi-lo||1)*ph,up=v[v.length-1].c>=v[0].c,col=up?'#00d26a':'#ff4d4f';
  g.strokeStyle='#1c1c1c';g.fillStyle='#7d7d7d';g.font='11px "Segoe UI",sans-serif';g.textAlign='left';
  for(let k=0;k<=4;k++){const p=lo+(hi-lo)*k/4,y=Y(p);g.beginPath();g.moveTo(pl,y);g.lineTo(pl+pw,y);g.stroke();g.fillText(p.toFixed(2),pl+pw+6,y+4)}
  g.beginPath();v.forEach((b,i)=>i?g.lineTo(X(i),Y(b.c)):g.moveTo(X(i),Y(b.c)));g.strokeStyle=col;g.lineWidth=1.6;g.stroke();
  g.lineTo(X(v.length-1),pt+ph);g.lineTo(X(0),pt+ph);g.closePath();const gr=g.createLinearGradient(0,pt,0,pt+ph);gr.addColorStop(0,up?'rgba(0,210,106,.22)':'rgba(255,77,79,.22)');gr.addColorStop(1,'rgba(0,0,0,0)');g.fillStyle=gr;g.fill();
  g.fillStyle='#7d7d7d';g.textAlign='center';
  for(let k=0;k<=4;k++){const i=Math.round(k/4*(v.length-1));g.fillText(v[i].d.slice(0,days>400?4:7),Math.min(pl+pw-14,Math.max(pl+14,X(i))),h-5)}
  coDrawChart.v=v;coDrawChart.X=X;coDrawChart.Y=Y;
}

/* --- the page --- */
function coShow(){
  const sym=coSymNow(),el=$('#co');
  if(!sym){el.dataset.sym='';el.innerHTML='<div class="empty">Open a company from the Company tile on a new tab, or with the ⓘ next to a symbol.</div>';return}
  if(el.dataset.sym===sym){if(CO.bars)coDrawChart(CO.bars,CO.rng||'1Y');return}
  el.dataset.sym=sym;coBuild(sym);
}
function coBuild(sym){
  const tok=++CO.tok,ok=()=>tok===CO.tok&&$('#co').dataset.sym===sym,el=$('#co');
  CO.bars=null;CO.rng=store.get('sm.corng','1Y');
  const SEC=(id,t,sub)=>'<div class="cosec" id="cos-'+id+'"><h2>'+t+'</h2><span>'+sub+'</span></div>';
  const P=(id,title,wide,body)=>'<div class="panel"'+(wide?' style="grid-column:1/-1"':'')+'><h3>'+title+'</h3><div id="co-'+id+'">'+(body||'<span class="mu">Loading…</span>')+'</div></div>';
  el.innerHTML='<div class="copage"><div class="cohd"><div><h1 id="co-n">'+esc(sym)+'</h1><div class="cosub" id="co-s"></div></div><div class="copx num" id="co-px">—</div><div class="cobtns"><button class="btn pri" id="co-chart">Open chart</button><button class="btn" id="co-trade" hidden>Trade</button></div></div>'+
   '<nav class="conav" id="co-nav">'+[['ov','Overview'],['val','Valuation & analysts'],['fin','Financials'],['div','Dividends & company'],['news','News']].map(x=>'<button data-s="cos-'+x[0]+'">'+x[1]+'</button>').join('')+'</nav>'+
   SEC('ov','Overview','Price history, how it has performed, and a rule-based technical read')+'<div class="cogrid"><div class="panel" style="grid-column:1/-1"><div class="bar" style="margin:0 0 4px"><h3 style="margin:0">Price</h3><div class="ranges" id="co-rg">'+['1M','6M','1Y','5Y'].map(r=>'<button class="btn'+(r===CO.rng?' on':'')+'" data-r="'+r+'">'+r+'</button>').join('')+'</div></div><div class="cocv"><canvas id="co-cv"></canvas></div><div class="cosrc">Daily closes from Alpaca (IEX feed, split-adjusted).</div></div>'+
   P('perf','Performance')+P('tech','Technical read')+'</div>'+
   SEC('val','Valuation & analysts','Size and price multiples from SEC filings, and what analysts expect')+'<div class="cogrid">'+P('fund','Valuation and fundamentals')+P('ana','Analyst view')+'</div>'+
   SEC('fin','Financials','Reported results from SEC filings')+'<div class="cogrid">'+P('ann','Annual financials',1)+P('qtr','Quarterly financials',1)+'</div>'+
   SEC('div','Dividends & company','Payouts, who the company is, and its latest filings')+'<div class="cogrid">'+P('div','Dividends')+P('about','About and filings')+'</div>'+
   SEC('news','News','Latest headlines')+'<div class="cogrid">'+P('news','Headlines',1)+'</div></div></div>';
  $('#co-nav').onclick=e=>{const b=e.target.closest('button[data-s]');if(!b)return;const t=document.getElementById(b.dataset.s);if(t)t.scrollIntoView({behavior:'smooth',block:'start'})};
  $('#co-chart').onclick=()=>{showTab('charts',true);pick(sym)};
  if(tradeOn()){const tb=$('#co-trade');tb.hidden=false;tb.onclick=()=>{tradeOpen(true);tradeSync(sym,true)}}
  $('#co-rg').onclick=e=>{const r=e.target.dataset.r;if(!r||!CO.bars)return;CO.rng=r;store.set('sm.corng',r);document.querySelectorAll('#co-rg button').forEach(b=>b.classList.toggle('on',b.dataset.r===r));coDrawChart(CO.bars,r)};
  const fail=(id,e)=>{if(ok()){const n=$('#co-'+id);if(n)n.innerHTML='<span class="mu">'+esc(e.message||String(e))+'</span>'}};
  const set=(id,h)=>{if(ok()){const n=$('#co-'+id);if(n)n.innerHTML=h}};
  const kv=rows=>'<div class="kv">'+rows.filter(r=>r[1]!=null).map(r=>'<span>'+r[0]+'</span><span class="num'+(r[2]?' '+r[2]:'')+'">'+r[1]+'</span>').join('')+'</div>';
  let px=null,ttmEps=null,mcap=null,secD=null,yf=null;
  const fundamentals=()=>{
    if(!ok())return;const rows=[];
    const S2=secD&&secD.D;
    if(S2){
      const q=S2.qe.slice(0,4),has4=q.length===4&&(Date.parse(q[0])-Date.parse(q[3]))<300*864e5;
      const sumQ=name=>has4&&q.every(e=>S2.qtr[name][e]!=null)?q.reduce((s,e)=>s+S2.qtr[name][e],0):null;
      const la=S2.ae[0],ann=n=>la?S2.ann[n][la]:null;
      const rev=sumQ('Revenue')??ann('Revenue'),ni=sumQ('Net income')??ann('Net income'),eps=sumQ('EPS (diluted)')??ann('EPS (diluted)');
      const ocf=sumQ('Operating cash flow')??ann('Operating cash flow'),cx=sumQ('Capital expenditure')??ann('Capital expenditure');
      ttmEps=eps;
      const sh=S2.shares,mc=sh&&px?sh*px:null;mcap=mc;
      rows.push(['Market cap',mc?fmtM(mc):null],['P/E (trailing 12 months)',eps>0&&px?(px/eps).toFixed(1):(eps!=null&&eps<=0?'n/m (loss)':null)],['EPS (trailing 12 months)',eps!=null?'$'+eps.toFixed(2):null],['Revenue (trailing 12 months)',rev!=null?fmtM(rev):null],['Net margin',rev&&ni!=null?(ni/rev*100).toFixed(1)+'%':null],['Free cash flow (trailing)',ocf!=null&&cx!=null?fmtM(ocf-cx):null]);
      if(mc&&rev)rows.push(['Price / sales',(mc/rev).toFixed(1)]);
      const eq=S2.qe.length?S2.qtr['Shareholders’ equity'][S2.qe[0]]:null,li=S2.qe.length?S2.qtr['Total liabilities'][S2.qe[0]]:null;
      if(eq>0&&li!=null)rows.push(['Liabilities / equity',(li/eq).toFixed(2)]);
      if(ni!=null&&eq>0)rows.push(['Return on equity',(ni/eq*100).toFixed(1)+'%']);
    }
    if(yf){
      const ks=yf.defaultKeyStatistics||{},sd=yf.summaryDetail||{},fd=yf.financialData||{};
      const add=(l,v,f)=>{if(v!=null&&isFinite(v))rows.push([l,f(v)])};
      add('Forward P/E',yv(ks.forwardPE)||yv(sd.forwardPE),v=>v.toFixed(1));add('PEG ratio',yv(ks.pegRatio),v=>v.toFixed(2));add('Beta (5y, Yahoo)',yv(ks.beta)||yv(sd.beta),v=>v.toFixed(2));
      add('Dividend yield',yv(sd.dividendYield),v=>(v*100).toFixed(2)+'%');add('Short interest (% of float)',yv(ks.shortPercentOfFloat),v=>(v*100).toFixed(1)+'%');
      add('Revenue growth (Yahoo)',yv(fd.revenueGrowth),v=>(v*100).toFixed(1)+'%');add('Profit margin (Yahoo)',yv(fd.profitMargins),v=>(v*100).toFixed(1)+'%');
    }
    if(!rows.length){set('fund','<span class="mu">No fundamentals available for this symbol.</span>');return}
    set('fund',kv(rows)+'<div class="cosrc">Computed from SEC filings'+(yf?' and Yahoo Finance':'')+' with today’s price. Trailing figures add the last four quarters.</div>');
  };
  // price, stats, technicals
  (async()=>{
    try{
      const b=await coBars(sym);if(!ok())return;
      const bars=b[sym];CO.bars=bars;coDrawChart(bars,CO.rng);
      const st=coStats(bars,b.SPY&&sym!=='SPY'?b.SPY:null);px=st.last;
      set('perf',kv([...st.perf.map(([l,v])=>[l,v==null?'—':fmtP(v),v==null?'':cls(v)]),['52-week high',usd(st.hi)],['52-week low',usd(st.lo)],['Position in 52-week range',st.pos!=null?st.pos.toFixed(0)+'%':null],['Volatility (1y, annualised)',st.vol.toFixed(1)+'%'],['Worst drop from a peak (1y)',st.dd.toFixed(1)+'%','dn'],['Beta vs SPY (1y)',st.beta!=null?st.beta.toFixed(2):null],['1y return vs SPY',st.rel!=null?fmtP(st.rel):null,st.rel!=null?cls(st.rel):'']])+'<div class="cosrc">From the daily closes above.</div>');
      if(bars.length>60){
        const t=coTech(bars);
        set('tech','<div style="margin-bottom:8px"><span class="coverd" style="color:'+t.col+'">'+t.verdict+'</span> <span class="mu" style="font-size:12px">score '+(t.score>0?'+':'')+t.score+' of '+t.rules.length+'</span></div>'+t.rules.map(r=>'<div style="font-size:13px;padding:2px 0"><span class="'+(r[0]>0?'up':'dn')+'">'+(r[0]>0?'▲':'▼')+'</span> '+esc(r[1])+'</div>').join('')+'<div class="cosrc">A simple rule count on price history, not a forecast or advice.</div>');
      }else set('tech','<span class="mu">Needs about 60 trading days of history.</span>');
      fundamentals();
      try{const sn=await snaps([sym]),qi=quoteInfo(sn[sym]||{},S.mkt);if(ok()&&qi.px){px=qi.px;$('#co-px').innerHTML=usd(qi.px)+' <span class="'+cls(qi.pct)+'" style="font-size:15px">'+pc(qi.pct)+'</span>'}}catch(_){if(ok())$('#co-px').textContent=usd(st.last)}
      fundamentals();
    }catch(e){fail('perf',e);fail('tech',e);if(ok())$('#co-px').textContent=''}
  })();
  companyName(sym).then(n=>{if(ok()&&n)$('#co-n').textContent=n+' ('+sym+')'}).catch(()=>{});
  req(TRADE,'/assets/'+encodeURIComponent(sym)).then(a=>{if(ok())$('#co-s').textContent=[a.exchange,a.class==='us_equity'?'US equity':a.class,a.shortable?'shortable':'not shortable',a.fractionable?'fractional shares':'',a.overnight_tradable?'overnight':'' ].filter(Boolean).join(' · ')}).catch(()=>{});
  // SEC
  coSec(sym).then(r=>{
    if(!ok())return;secD=r;
    set('ann',secBars(r.D)+secTable(r.D,'ann')+'<div class="cosrc">SEC EDGAR company facts (10-K). Values are as originally filed.</div>');
    set('qtr',secTable(r.D,'qtr')+'<div class="cosrc">10-Q filings; the fourth quarter is the full year minus the first three.</div>');
    const s=r.sub;let h='';
    if(s){
      const f=s.filings&&s.filings.recent;const rows=[];
      if(f)for(let i=0;i<f.form.length&&rows.length<10;i++)if(/^(10-K|10-Q|8-K|20-F|6-K)$/.test(f.form[i]))rows.push({f:f.form[i],d:f.filingDate[i],u:'https://www.sec.gov/Archives/edgar/data/'+r.c.cik+'/'+f.accessionNumber[i].replace(/-/g,'')+'/'+f.primaryDocument[i]});
      h='<div class="kv" style="margin-bottom:10px">'+[['Filer',esc(s.name||r.c.title)],['Industry (SIC)',s.sicDescription?esc(s.sicDescription):null],['Fiscal year ends',s.fiscalYearEnd?s.fiscalYearEnd.slice(0,2)+'/'+s.fiscalYearEnd.slice(2):null],['Exchange',s.exchanges&&s.exchanges.length?esc(s.exchanges.join(', ')):null]].filter(x=>x[1]).map(x=>'<span>'+x[0]+'</span><span>'+x[1]+'</span>').join('')+'</div>'+
        (rows.length?'<div class="mu" style="font-size:12px;margin-bottom:4px">Recent filings</div>'+rows.map(x=>'<div style="font-size:13px;padding:2px 0"><a href="'+x.u+'" target="_blank" rel="noopener noreferrer" style="color:var(--tx)">'+x.f+'</a> <span class="mu">'+x.d+'</span></div>').join(''):'');
    }
    CO.secAbout=h;aboutRender();fundamentals();
  }).catch(e=>{fail('ann',e);fail('qtr',e);CO.secAbout='<span class="mu">SEC data unavailable: '+esc(e.message)+'</span>';aboutRender()});
  // Yahoo
  coYahoo(sym).then(r=>{
    if(!ok())return;yf=r;
    const fd=r.financialData||{},rt=(r.recommendationTrend&&r.recommendationTrend.trend||[])[0],ud=(r.upgradeDowngradeHistory&&r.upgradeDowngradeHistory.history||[]).slice(0,8),eh=(r.earningsHistory&&r.earningsHistory.history||[]).slice(-4).reverse();
    let h='';
    const key=fd.recommendationKey,mean=yv(fd.recommendationMean);
    if(key||mean!=null)h+='<div style="margin-bottom:8px"><span class="coverd" style="color:'+(/buy/.test(key||'')?'var(--up)':/sell|under/.test(key||'')?'var(--dn)':'var(--ac)')+'">'+esc(String(key||'n/a').replace('_',' ').toUpperCase())+'</span> <span class="mu" style="font-size:12px">'+(mean!=null?'mean rating '+mean.toFixed(1)+' of 5 (1 = strong buy) · ':'')+(yv(fd.numberOfAnalystOpinions)||'?')+' analysts</span></div>';
    if(rt){const t=['strongBuy','buy','hold','sell','strongSell'],tot=t.reduce((s,k)=>s+(rt[k]||0),0)||1,cl=['#00d26a','#7bdc8b','#e0b341','#ff9b8c','#ff4d4f'];
      h+='<div style="display:flex;height:16px;margin:4px 0">'+t.map((k,i)=>rt[k]?'<div title="'+k+': '+rt[k]+'" style="flex:'+rt[k]+';background:'+cl[i]+'"></div>':'').join('')+'</div><div class="mu" style="font-size:11px;margin-bottom:8px">Strong buy '+rt.strongBuy+' · Buy '+rt.buy+' · Hold '+rt.hold+' · Sell '+rt.sell+' · Strong sell '+rt.strongSell+'</div>'}
    const tm=yv(fd.targetMeanPrice),tl=yv(fd.targetLowPrice),th=yv(fd.targetHighPrice);
    if(tm!=null){const cur=px||yv(fd.currentPrice);h+=kv([['Price target (mean)',usd(tm)+(cur?' <small class="'+cls(tm-cur)+'">'+fmtP((tm/cur-1)*100)+'</small>':'')],['Target low / high',tl!=null&&th!=null?usd(tl)+' / '+usd(th):null],['Target median',usd(yv(fd.targetMedianPrice))]])}
    if(eh.length)h+='<div class="mu" style="font-size:12px;margin:10px 0 2px">Last quarters: EPS vs estimate</div><table class="cotbl"><tbody>'+eh.map(x=>{const a=yv(x.epsActual),e=yv(x.epsEstimate),sp=yv(x.surprisePercent);return '<tr><td>'+esc(x.quarter&&x.quarter.fmt||'')+'</td><td class="num">'+(a!=null?'$'+a.toFixed(2):'—')+' <span class="mu">vs '+(e!=null?'$'+e.toFixed(2):'—')+'</span></td><td class="num '+cls(sp)+'">'+(sp!=null?fmtP(sp*100):'')+'</td></tr>'}).join('')+'</tbody></table>';
    if(ud.length)h+='<div class="mu" style="font-size:12px;margin:10px 0 2px">Recent rating changes</div><table class="cotbl"><tbody>'+ud.map(x=>'<tr><td>'+new Date(x.epochGradeDate*1000).toISOString().slice(0,10)+'</td><td style="text-align:left">'+esc(x.firm||'')+'</td><td>'+esc((x.fromGrade?x.fromGrade+' → ':'')+(x.toGrade||''))+'</td></tr>').join('')+'</tbody></table>';
    set('ana',(h||'<span class="mu">No analyst data for this symbol.</span>')+'<div class="cosrc">Yahoo Finance. Analyst opinions are not advice.</div>');
    CO.yfAbout=r.assetProfile||null;aboutRender();fundamentals();
  }).catch(e=>{fail('ana',e);CO.yfAbout=null;aboutRender()});
  function aboutRender(){
    if(!ok())return;
    const p=CO.yfAbout,d=p&&p.longBusinessSummary;
    let h='';
    if(p)h+=(d?'<p style="margin:0 0 8px;font-size:13px;line-height:1.5">'+esc(d.length>700?d.slice(0,700).replace(/\s+\S*$/,'')+'…':d)+'</p>':'')+kv([['Sector',p.sector?esc(p.sector):null],['Industry',p.industry?esc(p.industry):null],['Employees',p.fullTimeEmployees?p.fullTimeEmployees.toLocaleString('en-US'):null],['Headquarters',[p.city,p.state,p.country].filter(Boolean).map(esc).join(', ')||null],['Website',p.website?'<a href="'+esc(p.website)+'" target="_blank" rel="noopener noreferrer" style="color:var(--tx)">'+esc(p.website.replace(/^https?:\/\//,''))+'</a>':null]])+'<div style="height:10px"></div>';
    h+=CO.secAbout||'';
    $('#co-about').innerHTML=h||'<span class="mu">Loading…</span>';
  }
  CO.secAbout='';CO.yfAbout=undefined;
  // dividends
  (async()=>{
    try{
      const today=new Date().toISOString().slice(0,10),q=new URLSearchParams({symbols:sym,types:'cash_dividend',start:new Date(Date.now()-6*365*864e5).toISOString().slice(0,10),end:new Date(Date.now()+120*864e5).toISOString().slice(0,10),limit:'1000'});
      const j=await req('https://data.alpaca.markets/v1','/corporate-actions?'+q),ca=j.corporate_actions||{},list=(Array.isArray(ca)?ca:Object.values(ca).flat()).filter(a=>(a.symbol||a.initiating_symbol)===sym).sort((a,b)=>String(b.ex_date).localeCompare(String(a.ex_date)));
      if(!ok())return;
      if(!list.length){set('div','<span class="mu">No cash dividends found in the last six years.</span>');return}
      const rate=a=>+(a.rate!=null?a.rate:a.cash_amount||0),yr=list.filter(a=>String(a.ex_date)>new Date(Date.now()-366*864e5).toISOString().slice(0,10)&&String(a.ex_date)<=today).reduce((s,a)=>s+rate(a),0);
      set('div',(px&&yr?'<div style="margin-bottom:6px;font-size:13px">Last 12 months: <b class="num">$'+yr.toFixed(2)+'</b> per share · yield <b class="num">'+(yr/px*100).toFixed(2)+'%</b></div>':'')+'<table class="cotbl"><thead><tr><th style="text-align:left">Ex-date</th><th>Pay date</th><th>Per share</th></tr></thead><tbody>'+list.slice(0,10).map(a=>'<tr><td style="text-align:left">'+String(a.ex_date).slice(0,10)+'</td><td>'+String(a.payable_date||a.pay_date||'').slice(0,10)+'</td><td class="num">$'+rate(a).toFixed(rate(a)<.1?3:2)+'</td></tr>').join('')+'</tbody></table>');
    }catch(e){fail('div',e)}
  })();
  // news
  (async()=>{
    try{
      const f=await fetchFeed(yfFeeds([sym])[0]),items=parseRss(f.txt).slice(0,12);if(!ok())return;
      set('news',items.length?items.map(n=>'<a class="ncard" href="'+esc(n.url)+'" target="_blank" rel="noopener noreferrer"><div><div><b>'+esc(n.title)+'</b></div><div class="ns">'+esc(n.sum)+'</div><div class="mu" style="font-size:11px">'+esc(n.src)+(n.ts?' · '+ago(n.ts):'')+'</div></div></a>').join(''):'<span class="mu">No recent headlines.</span>');
    }catch(e){fail('news',e)}
  })();
}
window.addEventListener('resize',()=>{if(CO.bars&&$('#t-co').classList.contains('on'))coDrawChart(CO.bars,CO.rng||'1Y')});

/* ---------- Calendar tab: earnings, dividends, splits and IPOs ----------
   Dividends and splits come from Alpaca's corporate-actions feed. Earnings and IPO dates come from Nasdaq's public calendar,
   which is read through the same direct fetch the company page uses (desktop app) or a proxy (browser, best effort). */
const CLD={view:store.get('sm.calview','list'),types:store.get('sm.caltypes',{e:1,d:1,s:1,i:1}),scope:store.get('sm.calscope','pop'),E:{},DS:{},I:{},err:{},open:{},p:{},built:false,nm:null,anchor:''};
const CLDT={e:{n:'Earnings',c:'#4da3ff',s:'E'},d:{n:'Dividends',c:'#00d26a',s:'D'},s:{n:'Splits',c:'#e0b341',s:'S'},i:{n:'IPOs',c:'#b06cff',s:'IPO'}};
const isoD=d=>d.toISOString().slice(0,10);
const calToday=()=>new Date().toLocaleDateString('en-CA',{timeZone:'America/New_York'});
const calAdd=(d,n)=>{const x=new Date(d+'T12:00:00Z');x.setUTCDate(x.getUTCDate()+n);return isoD(x)};
const calDow=d=>new Date(d+'T12:00:00Z').getUTCDay();
const calNextM=m=>{const y=+m.slice(0,4),mo=+m.slice(5,7);return mo===12?(y+1)+'-01':y+'-'+String(mo+1).padStart(2,'0')};
const calFmt=(d,o)=>new Date(d+'T12:00:00Z').toLocaleDateString('en-US',o||{weekday:'short',month:'short',day:'numeric',timeZone:'UTC'});
CLD.anchor=calToday();
if(!CLD.types||typeof CLD.types!=='object')CLD.types={e:1,d:1,s:1,i:1};
if(CLD.view!=='grid')CLD.view='list';
/* the days shown (the grid also shows the spill-over days of the neighbouring months) and the days that get data */
function calRange(){
  const a=CLD.anchor;
  if(CLD.view==='list'){const from=calAdd(a,-((calDow(a)+6)%7));return [from,calAdd(from,6)]}
  const [f,l]=calSpan();return [calAdd(f,-calDow(f)),calAdd(l,6-calDow(l))];
}
function calSpan(){
  const a=CLD.anchor;
  if(CLD.view==='list'){const from=calAdd(a,-((calDow(a)+6)%7));return [from,calAdd(from,6)]}
  return [a.slice(0,8)+'01',isoD(new Date(Date.UTC(+a.slice(0,4),+a.slice(5,7),0,12)))];
}
const calCap=v=>{const n=+String(v||'').replace(/[^0-9.]/g,'');return isFinite(n)&&n>0?n:0};
async function calEarn(d){
  const j=await jget('https://api.nasdaq.com/api/calendar/earnings?date='+d);
  if(j&&j.status&&j.status.rCode&&+j.status.rCode!==200)throw new Error('Nasdaq replied '+j.status.rCode);
  const rows=(j&&j.data&&j.data.rows)||[];
  CLD.E[d]=rows.filter(r=>r&&r.symbol).map(r=>({t:'e',date:d,sym:String(r.symbol).toUpperCase().trim(),name:r.name||'',when:/pre/i.test(r.time||'')?'Before open':/after/i.test(r.time||'')?'After close':'',est:r.epsForecast||'',prev:r.lastYearEPS||'',cap:calCap(r.marketCap),fq:r.fiscalQuarterEnding||''}));
}
async function calCA(from,to){
  const types='cash_dividend,forward_split,reverse_split,unit_split';
  const pull=async extra=>{
    const out=[];let tok=null,n=0;
    do{
      const q=new URLSearchParams({types,start:from,end:to,limit:'1000',...extra});if(tok)q.set('page_token',tok);
      const j=await req('https://data.alpaca.markets/v1','/corporate-actions?'+q),ca=j.corporate_actions||{};
      if(Array.isArray(ca))ca.forEach(a=>out.push(a));else for(const k in ca)(ca[k]||[]).forEach(a=>out.push({...a,_k:k}));
      tok=j.next_page_token;n++;
    }while(tok&&n<10);
    return out;
  };
  let list;
  try{list=await pull({})}
  catch(e){const syms=[...new Set([...UNI.map(u=>u.sym),...S.pos.map(p=>p.symbol)])];list=await pull({symbols:syms.join(',')})}
  list.forEach(a=>{
    const sym=String(a.symbol||a.initiating_symbol||'').toUpperCase(),d=String(a.ex_date||'').slice(0,10),k=String(a._k||a.type||'');
    if(!sym||!d)return;
    if(/split/i.test(k)||(a.new_rate!=null&&a.old_rate!=null)){
      const nr=+a.new_rate,or=+a.old_rate;if(!nr||!or)return;
      CLD.DS['s|'+sym+'|'+d]={t:'s',date:d,sym,ratio:+nr.toFixed(4)+' for '+ +or.toFixed(4),kind:nr<or?'Reverse':'Forward'};
    }else{
      const r=+(a.rate!=null?a.rate:a.cash_amount);if(!isFinite(r)||r<=0)return;
      CLD.DS['d|'+sym+'|'+d+'|'+r]={t:'d',date:d,sym,amt:r,rec:String(a.record_date||'').slice(0,10),pay:String(a.payable_date||'').slice(0,10),sp:!!a.special,fgn:!!a.foreign};
    }
  });
}
const calMD=v=>{const m=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(v||'').trim());return m?m[3]+'-'+m[1].padStart(2,'0')+'-'+m[2].padStart(2,'0'):/^\d{4}-\d{2}-\d{2}/.test(String(v||''))?String(v).slice(0,10):''};
async function calIpo(ym){
  const j=await jget('https://api.nasdaq.com/api/ipo/calendar?date='+ym);
  if(j&&j.status&&j.status.rCode&&+j.status.rCode!==200)throw new Error('Nasdaq replied '+j.status.rCode);
  const d=(j&&j.data)||{},rowsOf=x=>x?(x.rows||(x.upcomingTable&&x.upcomingTable.rows)||[]):[],out=[];
  const add=(src,st,dk)=>rowsOf(src).forEach(r=>{
    const date=calMD(r[dk]||r.pricedDate||r.expectedPriceDate);if(!date)return;
    out.push({t:'i',date,sym:String(r.proposedTickerSymbol||r.symbol||'').toUpperCase().trim(),name:r.companyName||'',ex:r.proposedExchange||'',px:r.proposedSharePrice||'',sh:r.sharesOffered||'',st});
  });
  add(d.priced,'Priced','pricedDate');add(d.upcoming,'Expected','expectedPriceDate');
  CLD.I[ym]=out;
}
async function calAssets(){
  if(S.assets||CLD.assetsP)return;
  CLD.assetsP=true;
  try{S.assets=(await req(TRADE,'/assets?status=active&asset_class=us_equity')).map(a=>({s:a.symbol,n:a.name||'',nl:(a.name||'').toLowerCase()}));CLD.nm=null;calRender()}catch(_){CLD.assetsP=false}
}
const calName=s=>{if(!CLD.nm&&S.assets){CLD.nm={};S.assets.forEach(a=>{CLD.nm[a.s]=a.n})}return (CLD.nm&&CLD.nm[s])||''};
/* a small queue: four requests at a time, and a source that failed once is not hammered for every other day */
const calQ=[];let calAct=0;
function calGet(key,fn){
  if(CLD.p[key])return;
  CLD.p[key]='run';
  calQ.push(async()=>{
    if(key[0]==='e'&&CLD.err.e){CLD.p[key]='err';return}
    try{await fn();CLD.p[key]='ok'}catch(e){CLD.p[key]='err';CLD.err[key[0]]=String(e&&e.message||e)}
  });
  calPump();
}
function calPump(){while(calAct<4&&calQ.length){calAct++;calQ.shift()().finally(()=>{calAct--;calPump();calRender()})}}
function calEnsure(){
  const [f,t]=calSpan(),T=CLD.types;
  if(T.e)for(let d=f;d<=t;d=calAdd(d,1)){const w=calDow(d);if(w>0&&w<6)calGet('e:'+d,()=>calEarn(d))}
  if(T.d||T.s)calGet('d:'+f+'|'+t,()=>calCA(f,t));
  if(T.i)for(let m=f.slice(0,7);m<=t.slice(0,7);m=calNextM(m))calGet('i:'+m,()=>calIpo(m));
  calAssets();
}
function calEvents(f,t){
  const T=CLD.types,mine=new Set(S.pos.map(p=>p.symbol)),ev={};
  const ok=s=>CLD.scope==='all'||(CLD.scope==='hold'?mine.has(s):mine.has(s)||!!LOOK[s]);
  const put=x=>{if(x.date<f||x.date>t)return;x.mine=mine.has(x.sym);const day=ev[x.date]||(ev[x.date]={});(day[x.t]||(day[x.t]=[])).push(x)};
  if(T.e)for(const d in CLD.E)CLD.E[d].forEach(x=>{if(ok(x.sym))put(x)});
  if(T.d||T.s)Object.values(CLD.DS).forEach(x=>{if((x.t==='d'?T.d:T.s)&&ok(x.sym))put(x)});
  if(T.i){const seen=new Set();for(const m in CLD.I)CLD.I[m].forEach(x=>{const k=x.sym+'|'+x.date+'|'+x.name;if(!seen.has(k)){seen.add(k);put(x)}})}
  const capOf=x=>x.cap||(LOOK[x.sym]?LOOK[x.sym].cap*1e9:0);
  for(const d in ev)for(const k in ev[d])ev[d][k].sort((a,b)=>((b.mine?1:0)-(a.mine?1:0))||(capOf(b)-capOf(a))||String(a.sym).localeCompare(String(b.sym)));
  return ev;
}
const calCapF=v=>v>=1e12?'$'+(v/1e12).toFixed(2)+'T':v>=1e9?'$'+(v/1e9).toFixed(1)+'B':v>=1e6?'$'+Math.round(v/1e6)+'M':'$'+Math.round(v);
const calMoney=x=>{let s=(+x).toFixed(4);while(s.endsWith('0')&&s.split('.')[1].length>2)s=s.slice(0,-1);return '$'+s};
const calSym=x=>'<b class="sy">'+(x.mine?'<span class="calmine" title="You hold this">●</span>':'')+esc(x.sym||'—')+'</b>';
const CLDCOL={
  e:{h:'<th>Symbol</th><th>Company</th><th>Time</th><th class="r">EPS estimate</th><th class="r">Last year EPS</th><th class="r">Market cap</th>',r:x=>'<td>'+calSym(x)+'</td><td class="nm">'+esc(x.name||calName(x.sym))+'</td><td>'+esc(x.when||'—')+'</td><td class="r num">'+esc(x.est||'—')+'</td><td class="r num">'+esc(x.prev||'—')+'</td><td class="r num">'+(x.cap?calCapF(x.cap):'—')+'</td>'},
  d:{h:'<th>Symbol</th><th>Company</th><th class="r">Per share</th><th>Record date</th><th>Pay date</th><th></th>',r:x=>'<td>'+calSym(x)+'</td><td class="nm">'+esc(calName(x.sym))+'</td><td class="r num">'+calMoney(x.amt)+'</td><td class="num">'+esc(x.rec||'—')+'</td><td class="num">'+esc(x.pay||'—')+'</td><td class="mu">'+(x.sp?'Special':'')+'</td>'},
  s:{h:'<th>Symbol</th><th>Company</th><th>Split</th><th>Type</th>',r:x=>'<td>'+calSym(x)+'</td><td class="nm">'+esc(calName(x.sym))+'</td><td class="num">'+esc(x.ratio)+'</td><td>'+esc(x.kind)+'</td>'},
  i:{h:'<th>Symbol</th><th>Company</th><th>Exchange</th><th class="r">Price</th><th class="r">Shares</th><th>Status</th>',r:x=>'<td>'+calSym(x)+'</td><td class="nm">'+esc(x.name)+'</td><td>'+esc(x.ex||'—')+'</td><td class="r num">'+esc(x.px||'—')+'</td><td class="r num">'+esc(x.sh||'—')+'</td><td>'+esc(x.st)+'</td>'}
};
function calSec(d,t,a){
  const LIM=12,all=!!CLD.open[d+t],shown=all?a:a.slice(0,LIM),c=CLDCOL[t];
  return '<div class="calt" style="--c:'+CLDT[t].c+'"><i></i>'+CLDT[t].n+' · '+a.length+'</div><table class="caltbl"><thead><tr>'+c.h+'</tr></thead><tbody>'+
    shown.map(x=>'<tr class="row"'+(x.sym?' data-co="'+esc(x.sym)+'" title="Open the company page for '+esc(x.sym)+'"':'')+'>'+c.r(x)+'</tr>').join('')+'</tbody></table>'+
    (a.length>shown.length?'<button class="calmore" data-k="'+d+t+'">Show all '+a.length+'</button>':'');
}
function calList(f,t,ev){
  let h='';const today=calToday();
  for(let d=f;d<=t;d=calAdd(d,1)){
    const w=calDow(d),day=ev[d]||{},n=Object.values(day).reduce((s,a)=>s+a.length,0);
    if(!n&&(w===0||w===6))continue;
    h+='<div class="cald'+(d===today?' today':'')+'" id="cd-'+d+'">'+calFmt(d)+(d===today?' · Today':'')+'<small>'+(n?n+' event'+(n>1?'s':''):'nothing scheduled')+'</small></div>';
    ['e','d','s','i'].forEach(k=>{if(day[k]&&day[k].length)h+=calSec(d,k,day[k])});
  }
  return h;
}
function calGrid(ev){
  const [f,t]=calRange(),[mf,mt]=calSpan(),today=calToday();
  let h='<div class="calgrid" style="grid-template-rows:auto repeat('+Math.round((new Date(t+'T12:00:00Z')-new Date(f+'T12:00:00Z'))/864e5/7+1/7)+',minmax(104px,1fr))">'+['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(x=>'<div class="dh">'+x+'</div>').join('');
  for(let d=f;d<=t;d=calAdd(d,1)){
    const inM=d>=mf&&d<=mt,w=calDow(d),day=inM?(ev[d]||{}):{};
    h+='<div class="calcell'+(inM?'':' out')+(w%6===0?' we':'')+(d===today?' today':'')+'" data-d="'+d+'" title="Open this day in the list"><div class="dn2">'+(+d.slice(8)===1?calFmt(d,{month:'short',timeZone:'UTC'})+' ':'')+(+d.slice(8))+'</div>';
    ['e','d','s','i'].forEach(k=>{
      const a=day[k];if(!a||!a.length)return;
      const names=a.slice(0,3).map(x=>k==='s'?x.sym+' '+x.ratio.replace(' for ',':'):(x.sym||x.name.slice(0,8)));
      h+='<div class="cl" style="--c:'+CLDT[k].c+'"><b>'+CLDT[k].s+'</b>'+esc(names.join(' '))+(a.length>3?' <em>+'+(a.length-3)+'</em>':'')+'</div>';
    });
    h+='</div>';
  }
  return h+'</div>';
}
function calBuild(){
  $('#cal').innerHTML='<div class="calbar" id="calbar">'+
    '<button class="tbb" data-a="prev" title="Previous: go back one week or month" aria-label="Previous">‹</button><button class="tbb" data-a="today" title="Today: jump to today">Today</button><button class="tbb" data-a="next" title="Next: go forward one week or month" aria-label="Next">›</button><span class="lab" id="callab"></span><i class="vsep"></i>'+
    '<button class="tbb" data-v="list" title="List: events grouped by day">List</button><button class="tbb" data-v="grid" title="Calendar: month grid">Calendar</button><i class="vsep"></i>'+
    Object.keys(CLDT).map(k=>'<button class="tbb calchip" data-t="'+k+'" style="--c:'+CLDT[k].c+'" title="'+CLDT[k].n+': show or hide"><i></i>'+CLDT[k].n+'</button>').join('')+'<i class="vsep"></i>'+
    '<select id="calscope" aria-label="Which companies to show for earnings, dividends and splits" title="Companies: which companies to show for earnings, dividends and splits"><option value="hold">My holdings</option><option value="pop">Large companies</option><option value="all">All companies</option></select>'+
    '<button class="tbb" data-a="retry" title="Refresh: load the events again" aria-label="Refresh">↻</button><span class="cnt" id="calcnt"></span></div><div class="calnote" id="calnote"></div><div id="calbody"></div>';
  CLD.built=true;
}
let calRaf=0;
function calRender(){if(calRaf)return;calRaf=requestAnimationFrame(()=>{calRaf=0;calDraw()})}
function calDraw(){
  if(!CLD.built||!$('#t-cal').classList.contains('on'))return;
  const [rf,rt]=calRange(),[sf,st]=calSpan(),ev=calEvents(sf,st),T=CLD.types;
  $('#callab').textContent=CLD.view==='list'?calFmt(rf,{month:'short',day:'numeric',timeZone:'UTC'})+' – '+calFmt(rt,{month:'short',day:'numeric',timeZone:'UTC'})+', '+rt.slice(0,4):calFmt(CLD.anchor,{month:'long',year:'numeric',timeZone:'UTC'});
  document.querySelectorAll('#calbar [data-v]').forEach(b=>b.classList.toggle('on',b.dataset.v===CLD.view));
  document.querySelectorAll('#calbar .calchip').forEach(b=>b.classList.toggle('on',!!T[b.dataset.t]));
  const sc=$('#calscope');sc.value=CLD.scope;sc.hidden=!(T.e||T.d||T.s);
  const body=$('#calbody'),top=body.scrollTop,n=Object.values(ev).reduce((s,d)=>s+Object.values(d).reduce((q,a)=>q+a.length,0),0);
  const run=Object.values(CLD.p).filter(v=>v==='run').length;
  body.innerHTML=CLD.view==='list'?(calList(rf,rt,ev)||'<div class="empty">'+(run?'Loading…':'Nothing found for these filters in this range.')+'</div>'):calGrid(ev);
  body.scrollTop=top;
  $('#calcnt').textContent=run?'Loading… ('+run+' left)':n+' event'+(n===1?'':'s');
  const lab={e:'Earnings',d:'Dividends and splits',i:'IPOs'};
  $('#calnote').textContent=Object.keys(CLD.err).filter(k=>lab[k]).map(k=>lab[k]+' could not load: '+CLD.err[k]).join(' · ')+(Object.keys(CLD.err).length?'  Press ↻ to try again.':'');
}
function calShow(){if(!CLD.built)calBuild();calEnsure();calDraw()}
$('#cal').addEventListener('click',e=>{
  const b=e.target.closest('[data-a],[data-v],.calchip,.calmore,.calcell,tr[data-co]');if(!b)return;
  if(b.dataset.a){
    const a=b.dataset.a;
    if(a==='today')CLD.anchor=calToday();
    else if(a==='prev'||a==='next'){
      const sg=a==='next'?1:-1;
      if(CLD.view==='list')CLD.anchor=calAdd(CLD.anchor,7*sg);
      else CLD.anchor=isoD(new Date(Date.UTC(+CLD.anchor.slice(0,4),+CLD.anchor.slice(5,7)-1+sg,1,12)));
    }else if(a==='retry'){CLD.err={};for(const k in CLD.p)if(CLD.p[k]==='err')delete CLD.p[k]}
    calEnsure();calDraw();return;
  }
  if(b.dataset.v){CLD.view=b.dataset.v;store.set('sm.calview',CLD.view);calEnsure();calDraw();return}
  if(b.classList.contains('calchip')){const k=b.dataset.t;CLD.types[k]=CLD.types[k]?0:1;store.set('sm.caltypes',CLD.types);calEnsure();calDraw();return}
  if(b.classList.contains('calmore')){CLD.open[b.dataset.k]=1;calDraw();return}
  if(b.classList.contains('calcell')){
    CLD.view='list';CLD.anchor=b.dataset.d;store.set('sm.calview','list');calEnsure();calDraw();
    const el=$('#cd-'+b.dataset.d);if(el)el.scrollIntoView({block:'start'});return;
  }
  if(b.matches('tr[data-co]'))openCompany(b.dataset.co);
});
$('#cal').addEventListener('change',e=>{if(e.target.id==='calscope'){CLD.scope=e.target.value;store.set('sm.calscope',CLD.scope);calDraw()}});

/* ---------- Start ---------- */
if(PLAT.titlebar)document.body.classList.add('tb');
initAccts();syncBtns();showRpm();layoutTabs();tickRender();tickLoad(false);
if(!S.keys.id||!S.keys.secret){status('Add your Alpaca keys in the ☰ menu to load prices.');menuOpen(true)}
let tick=0;
setInterval(()=>{
  S.mkt=marketState();showMkt();
  if(document.hidden||S.mkt.s==='closed')return;
  if(S.mkt.s!=='regular'&&(tick++%2))return;
  refresh();
},30000);
