/* BTC 账本 · 进阶版：配好指标的价格主图 + 周期温度/换手 + ETF/筹码/盈利估值/美元水位 */
(() => {
'use strict';
const $ = id => document.getElementById(id);
const L = window.LightweightCharts;
const BIN = 'https://data-api.binance.vision/api/v3';
const KOTE = 'https://kotecharts.com/api/v1/mcp';
const P = 'btcPro.v1.';

/* ---------- 缓存与工具 ---------- */
function cget(k, ttl){ try{ const o=JSON.parse(localStorage.getItem(P+k)||'null'); if(o && Date.now()-o.at<ttl) return o.v; }catch(e){} return null; }
function cgetAny(k){ try{ return JSON.parse(localStorage.getItem(P+k)||'null'); }catch(e){ return null; } }
function cset(k,v,ttl){ try{ localStorage.setItem(P+k,JSON.stringify({v,at:Date.now()})); }catch(e){} }
const t2sec = d => Math.floor(Date.parse(d+'T00:00:00Z')/1000);
const sec2day = s => new Date(s*1000).toISOString().slice(0,10);
const nowSec = () => Math.floor(Date.now()/1000);
const money = v => v==null||!isFinite(v) ? '—' : (Math.abs(v)>=1000 ? '$'+Math.round(Math.abs(v)).toLocaleString('en-US') : '$'+v.toFixed(2));
const btc = v => v==null||!isFinite(v) ? '—' : (Math.abs(v)>=1000 ? (v>0?'+':'')+Math.round(v).toLocaleString('en-US')+' BTC' : (v>0?'+':'')+v.toFixed(1)+' BTC');
const compact = v => v==null||!isFinite(v) ? '—' : (Math.abs(v)>=1e12 ? '$'+(v/1e12).toFixed(2)+'T' : Math.abs(v)>=1e9 ? '$'+(v/1e9).toFixed(1)+'B' : Math.abs(v)>=1e6 ? '$'+(v/1e6).toFixed(1)+'M' : '$'+Math.round(v).toLocaleString('en-US'));
const clock = () => new Date().toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'});
const D = {}, FAILS = [], CHARTS = [];
let MAIN = null, KLINE_CHARTS = [], RANGE = '3y', TF = '1d', LOG = true, _sync = false;
// 刷新周期：实时价 60 秒、K 线 5 分钟；链上/宏观随源日更，本地缓存 6 小时；押注缓存 1 小时
const REFRESH = {ticker:60000, kline:5*60000, kote:6*3600000, fomc:6*3600000, fwd:3600000};
let _lastKlineAt = 0;

async function jget(url, opt){
  const r = await fetch(url, Object.assign({cache:'no-store'}, opt||{}));
  if(!r.ok) throw new Error('HTTP '+r.status);
  return r.json();
}
async function kote(id, maxPoints){
  const ck='k_'+id+(maxPoints||'');
  const hit=cget(ck,6*3600000); if(hit) return hit;
  let err;
  for(let attempt=0;attempt<3;attempt++){
    try{
      const d = await jget(KOTE, {method:'POST',headers:{'Content-Type':'application/json','Accept':'application/json, text/event-stream'},
        body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'get_chart',arguments:{id,maxPoints:maxPoints||1200}}})});
      const txt = d && d.result && d.result.content && d.result.content[0] && d.result.content[0].text;
      if(!txt) throw new Error('Kote 格式异常');
      const a = JSON.parse(txt).series || [];
      if(a.length<20) throw new Error(id+' 序列过短');
      cset(ck, a, 6*3600000);
      return a;
    }catch(e){ err=e; if(attempt<2) await new Promise(r=>setTimeout(r,700*(attempt+1))); }
  }
  throw err;
}
// Kote 序列用 r.t，FOMC 决议用 r.date；两种日期字段统一成秒级 UTCTimestamp
const lineData = (a, f) => a.map(r=>({time:t2sec(r.t||r.date), value:+f(r)}))
  .filter(p=>isFinite(p.value)&&isFinite(p.time)).sort((x,y)=>x.time-y.time);
const last = a => a && a.length ? a[a.length-1] : null;
const avg = (a,n,f) => { const s=a.slice(-n).map(f).filter(isFinite); return s.length ? s.reduce((x,y)=>x+y,0)/s.length : NaN; };

/* ---------- 指标（标准常用参数，直接算好给访客看） ---------- */
function ema(rows, p, f){
  const k=2/(p+1), out=[]; let e=null;
  rows.forEach(r=>{ const v=+f(r); if(!isFinite(v)) return; e = e==null?v:v*k+e*(1-k); out.push({time:r.time,value:e}); });
  return out;
}
function smaStd(rows, p, f){
  const out=[];
  for(let i=p-1;i<rows.length;i++){
    let s=0; for(let j=i-p+1;j<=i;j++) s+=+f(rows[j]);
    const m=s/p; let q=0; for(let j=i-p+1;j<=i;j++) q+=Math.pow(+f(rows[j])-m,2);
    out.push({time:rows[i].time, close:+f(rows[i]), mid:m, up:m+2*Math.sqrt(q/p), dn:m-2*Math.sqrt(q/p)});
  }
  return out;
}
function logBoll(rows, p, f){
  // 对数坐标下用对数空间的均值±2σ，上下轨恒正、对称，不会因早期暴涨产生负值或细长刺
  const out=[];
  for(let i=p-1;i<rows.length;i++){
    const v=[]; let s=0;
    for(let j=i-p+1;j<=i;j++){ const x=Math.log(Math.max(1e-8,+f(rows[j]))); v.push(x); s+=x; }
    const m=s/p; let q=0; v.forEach(x=>{ q+=(x-m)*(x-m); });
    const sd=Math.sqrt(q/p);
    out.push({time:rows[i].time, up:Math.exp(m+2*sd), dn:Math.exp(m-2*sd)});
  }
  return out;
}
function rsi14(rows, f){
  const rs = rows.map(r=>({time:r.time,v:+f(r)})).filter(p=>isFinite(p.v));
  const out=[]; if(rs.length<15) return out;
  let g=0,l=0;
  for(let i=1;i<=14;i++){ const d=rs[i].v-rs[i-1].v; g+=Math.max(d,0); l+=Math.max(-d,0); }
  g/=14; l/=14;
  const val=()=>l===0?100:100-100/(1+g/l);
  out.push({time:rs[14].time,value:val()});
  for(let i=15;i<rs.length;i++){
    const d=rs[i].v-rs[i-1].v;
    g=(g*13+Math.max(d,0))/14; l=(l*13+Math.max(-d,0))/14;
    out.push({time:rs[i].time,value:val()});
  }
  return out;
}
function macd(rows, f){
  const e12=ema(rows,12,f), e26=ema(rows,26,f), m=new Map();
  e12.forEach(p=>m.set(p.time,p.value));
  const dif=e26.filter(p=>m.has(p.time)).map(p=>({time:p.time,value:m.get(p.time)-p.value}));
  const deaMap=new Map(); let e=null;
  dif.forEach(p=>{ e=e==null?p.value:e*0.8+p.value*0.2; deaMap.set(p.time,e); });
  return {dif, dea:dif.map(p=>({time:p.time,value:deaMap.get(p.time)})),
    hist:dif.map(p=>({time:p.time,value:2*(p.value-deaMap.get(p.time))}))};
}

/* ---------- 图表工厂（浅色纸面，统一时间轴格式） ---------- */
function mk(el, h){
  const LWC = L.createChart(el, {
    width:el.clientWidth||560, height:h,
    layout:{background:{type:'solid',color:'#ffffff'},textColor:'#626d66',fontSize:10,attributionLogo:false},
    grid:{vertLines:{color:'#eef1ee'},horzLines:{color:'#eef1ee'}},
    rightPriceScale:{borderColor:'#d9dfd9',minimumWidth:52,scaleMargins:{top:0.08,bottom:0.10}},
    timeScale:{borderColor:'#d9dfd9',timeVisible:false,minBarSpacing:0.05},
    localization:{timeFormatter:s=>sec2day(s)},
    crosshair:{mode:L.CrosshairMode.Normal,vertLine:{labelVisible:true,color:'#9aa8a0',width:1,style:L.LineStyle.Dashed},
      horzLine:{labelVisible:true,color:'#9aa8a0',width:1,style:L.LineStyle.Dashed}}
  });
  LWC._hostEl = el;
  CHARTS.push(LWC);
  return LWC;
}
function markT(ch, data){
  if(!data || !data.length || ch===MAIN) return;
  let t0=data[0].time, t1=data[data.length-1].time;
  for(const p of data){ if(p.time<t0)t0=p.time; if(p.time>t1)t1=p.time; }
  ch._t0 = ch._t0!=null?Math.min(ch._t0,t0):t0;
  ch._t1 = ch._t1!=null?Math.max(ch._t1,t1):t1;
}
function addLine(ch, data, color, width, opts){
  const s = ch.addLineSeries(Object.assign({color,lineWidth:width||1,priceScaleId:'right',
    priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false}, opts||{}));
  try{ s.setData(data); }catch(e){}
  markT(ch, data);
  return s;
}
function addHist(ch, data, pos, neg, scaleId){
  const s = ch.addHistogramSeries({priceScaleId:scaleId||'right',priceLineVisible:false,lastValueVisible:false,
    color:pos, priceFormat:{type:'price',precision:0,minMove:1}});
  // 逐点双色（正负不同色）
  try{ s.setData(data.map(p=>({time:p.time,value:p.value,color:p.value>=0?pos:neg}))); }catch(e){}
  markT(ch, data);
  return s;
}
function refLine(series, v, color){
  try{ series.createPriceLine({price:v,color,lineWidth:1,lineStyle:L.LineStyle.Dashed,axisLabelVisible:true,title:''}); }catch(e){}
}
function syncRange(r){
  if(_sync || !r || r.from==null || r.to==null) return;
  _sync = true;
  CHARTS.forEach(c=>{ if(c!==MAIN){
    let from=r.from, to=r.to;
    // 各序列真实跨度不同（ETF 2024 起、链上约 3 年），主图切全历史时不能
    // 把 16 年视野硬套到短序列上，否则会被压成一条横线；按自身数据区间取交集/全量。
    if(c._t0!=null && c._t1!=null){
      if(to < c._t0 || from > c._t1){ from=c._t0; to=c._t1; }
      else { from=Math.max(from,c._t0); to=Math.min(to,c._t1); }
      if(to-from < 86400*60) from=Math.max(c._t0, to-86400*60);
    }
    try{ c.timeScale().setVisibleRange({from,to}); }catch(e){}
  }});
  _sync = false;
}
function applyRange(){
  if(!MAIN) return;
  const now=nowSec();
  if(RANGE==='all'){ try{ MAIN.timeScale().fitContent(); }catch(e){}
    setTimeout(()=>syncRange(MAIN.timeScale().getVisibleRange()),120);
  } else {
    const days = RANGE==='1y'?365:1095;
    const r = {from:now-days*86400, to:now};
    try{ MAIN.timeScale().setVisibleRange(r); }catch(e){}
    syncRange(r);
  }
}
window.addEventListener('resize', ()=>{ CHARTS.forEach(c=>{ try{ c.applyOptions({width:(c._hostEl&&c._hostEl.clientWidth)||560}); }catch(e){} });
  if(FOMC_DOTS){ const el=$('fomcDotsChart'); try{ FOMC_DOTS.applyOptions({width:(el&&el.clientWidth)||1047}); }catch(e){} renderFomcLabels(); } });

/* ---------- 取数 ---------- */
async function loadTicker(){
  const d = await jget(BIN+'/ticker/24hr?symbol=BTCUSDT');
  D.ticker = {price:+d.lastPrice, chg:+d.priceChangePercent, high:+d.highPrice, low:+d.lowPrice, quote:+d.quoteVolume};
  D.tickerAt = Date.now();
  cset('ticker', D.ticker, REFRESH.ticker);
  cset('tickerAt', D.tickerAt, REFRESH.ticker);
}
async function loadKlines(tf){
  let d = await jget(BIN+'/klines?symbol=BTCUSDT&interval='+tf+'&limit=1000');
  // 日线单次上限 1000 根（约 2.7 年），往前再翻一页补齐近 3 年；
  // 全历史另有 1周 1000 根（约 19 年）可用。
  if(tf==='1d'){
    try{ d = (await jget(BIN+'/klines?symbol=BTCUSDT&interval=1d&limit=1000&endTime='+(d[0][0]-1))).concat(d); }catch(e){}
  }
  const rows = d.map(k=>({time:Math.floor(k[0]/1000), open:+k[1], high:+k[2], low:+k[3], close:+k[4], volume:+k[5]}));
  D['k_'+tf] = rows; cset('k_'+tf, rows, REFRESH.kline); _lastKlineAt = Date.now();
}
async function loadKote(id, key, field, maxPoints){
  const a = await kote(id, maxPoints), k = key.replace(/^D\./,'');
  D[k] = a;
  if(field && a.length) D[k+'_last'] = {t:last(a).t, v:+last(a)[field]};
}
async function loadFomc(){
  const d = await jget('https://interestratedecision.com/api/v1/history?bank=fed&limit=200&since=2016-01-01');
  const rows = (d.data||[]).filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(x.date)&&isFinite(+x.change_bp))
    .sort((a,b)=>a.date<b.date?-1:1);
  if(rows.length<10) throw new Error('FOMC 序列过短');
  D.fomc = rows; cset('fomc', rows, 6*3600000);
}
async function loadFwd(){
  const hit = cgetAny('fwd'); D.fwdStale = false;
  if(hit && Date.now()-hit.at<3600000){ D.fwd = hit.v; return; }
  try{
    const d = await jget('https://api.helious.io/v1/rate-odds');
    const m = ((d.data&&d.data.meetings)||[]).filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(x.meeting_date)&&(x.outcomes||[]).length)
      .sort((a,b)=>a.meeting_date<b.meeting_date?-1:1)[0];
    if(!m) throw new Error('押注为空');
    D.fwd = {date:m.meeting_date, outs:m.outcomes.map(o=>({kind:o.outcome,bp:+o.bps||0,p:+o.probability_pct||0}))};
    cset('fwd', D.fwd, 3600000);
  }catch(e){ if(hit&&hit.v){ D.fwd=hit.v; D.fwdStale=true; return; } throw e; }
}
async function run(name, fn){
  try{ await fn(); }catch(e){ FAILS.push({name,msg:e.message}); console.warn('[btcPro] '+name+': '+e.message); }
}

/* ---------- 渲染：主图 ---------- */
function drawKline(){
  const rows = D['k_'+TF]; if(!rows) return;
  KLINE_CHARTS.forEach(c=>{ const i=CHARTS.indexOf(c); if(i>=0) CHARTS.splice(i,1); try{ c.remove(); }catch(e){} });
  KLINE_CHARTS = [];
  const el=$('klineChart');
  const ch = mk(el, 340); KLINE_CHARTS.push(ch);
  ch.addCandlestickSeries({upColor:'#c53a2b',downColor:'#197a52',wickUpColor:'#c53a2b',wickDownColor:'#197a52',
    borderVisible:false,priceScaleId:'right',lastValueVisible:false,priceLineVisible:false}).setData(rows.map(r=>({time:r.time,open:r.open,high:r.high,low:r.low,close:r.close})));
  ch.priceScale('right').applyOptions({mode: LOG?(L.PriceScaleMode?.Logarithmic??1):(L.PriceScaleMode?.Normal??0),
    scaleMargins:{top:0.06,bottom:0.20}});
  ch.addHistogramSeries({priceScaleId:'vol',priceLineVisible:false,lastValueVisible:false})
    .setData(rows.map(r=>({time:r.time,value:r.volume,color:r.close>=r.open?'rgba(197,58,43,.28)':'rgba(25,122,82,.28)'})));
  ch.priceScale('vol').applyOptions({visible:false,scaleMargins:{top:0.82,bottom:0}});
  addLine(ch, ema(rows,20,r=>r.close), '#2c6fbb', 1);
  addLine(ch, ema(rows,50,r=>r.close), '#c47f1c', 1);
  addLine(ch, ema(rows,200,r=>r.close), '#6b4fa8', 1);
  const b = LOG ? logBoll(rows,20,r=>r.close) : smaStd(rows,20,r=>r.close);
  addLine(ch, b.filter(x=>x.up>0).map(x=>({time:x.time,value:x.up})), '#b06b9c', 1, {lineStyle:L.LineStyle.Dashed});
  addLine(ch, b.filter(x=>x.dn>0).map(x=>({time:x.time,value:x.dn})), '#b06b9c', 1, {lineStyle:L.LineStyle.Dashed});
  MAIN = ch;
  ch.timeScale().subscribeVisibleTimeRangeChange(syncRange);

  const rsiChart = mk($('rsiChart'),150); KLINE_CHARTS.push(rsiChart);
  const rsi = addLine(rsiChart, rsi14(rows,r=>r.close), '#6b4fa8', 1);
  refLine(rsi, 70, '#c53a2b'); refLine(rsi, 30, '#197a52');
  const m = macd(rows,r=>r.close), mc = mk($('macdChart'),150); KLINE_CHARTS.push(mc);
  addHist(mc, m.hist, '#c53a2b', '#197a52');
  addLine(mc, m.dif, '#2c6fbb', 1); addLine(mc, m.dea, '#c47f1c', 1);
  applyRange();
}
function setTf(tf){
  if(TF===tf) return;
  TF=tf;
  document.querySelectorAll('[data-tf]').forEach(b=>b.classList.toggle('on',b.dataset.tf===tf));
  drawKline();
}
function setLog(){
  LOG=!LOG;
  try{ MAIN.priceScale('right').applyOptions({mode:LOG?(L.PriceScaleMode?.Logarithmic??1):(L.PriceScaleMode?.Normal??0)}); }catch(e){}
}

/* ---------- 渲染：各数据块 ---------- */
// 周期温度五档（沿用自用版红底蓝顶配色）：越往下越恐慌，越往上越亢奋
const NUPL_BANDS = [
  {lo:-1, hi:0,    name:'投降', color:'#e0433b'},
  {lo:0,   hi:0.25, name:'恐惧', color:'#e8952f'},
  {lo:0.25,hi:0.5,  name:'希望', color:'#d6ba35'},
  {lo:0.5, hi:0.75, name:'信念', color:'#5aa548'},
  {lo:0.75,hi:2,    name:'狂热', color:'#2f6fed'}
];
const nuplBand = v => NUPL_BANDS.find(b=>v>=b.lo && v<b.hi) || (v<0 ? NUPL_BANDS[0] : NUPL_BANDS[4]);

// 换手量按近 3 年分位分五档上色（Kote spent-volume 约每 3–8 天一个采样点，非严格日度）
function turnQuantiles(a){
  const cutoff = Date.parse(last(a).t+'T00:00:00Z') - 3*365*86400000;
  const w = a.filter(r=>Date.parse(r.t+'T00:00:00Z')>=cutoff && +r.spentBtc>0)
    .map(r=>+r.spentBtc).sort((x,y)=>x-y);
  if(w.length<120) return null;
  const q = f => w[Math.min(w.length-1, Math.floor(w.length*f))];
  return {p50:q(.5), p75:q(.75), p90:q(.9), p95:q(.95)};
}
function turnBand(v, q){
  if(!q) return '#b4621a';
  if(v>=q.p95) return '#c0392b';
  if(v>=q.p90) return '#e07b28';
  if(v>=q.p75) return '#d6ba35';
  if(v>=q.p50) return '#5aa548';
  return '#2f8fd6';
}
function drawNupl(){
  const a=D.nupl; if(!a) return;
  const ch=mk($('nuplChart'),260);
  ch.priceScale('left').applyOptions({visible:true,borderColor:'#d9dfd9',minimumWidth:38,
    scaleMargins:{top:0.10,bottom:0.10}});
  ch.priceScale('right').applyOptions({mode:L.PriceScaleMode?.Logarithmic??1,
    scaleMargins:{top:0.10,bottom:0.10}});
  const pMap=new Map((D.price||[]).map(r=>[t2sec(r.t),+r.usd]));
  const cMap=new Map((D.rp||[]).map(r=>[t2sec(r.t),+r.realizedPriceUsd]));
  // 灰线：BTC 价格 → 右轴（对数）；橙虚线：全网成本价 → 右轴，价格跌破即全网平均浮亏
  if(D.price) addLine(ch, lineData(a,r=>pMap.get(t2sec(r.t))), '#8b95a5', 2, {priceScaleId:'right'});
  if(D.rp) addLine(ch, lineData(a,r=>cMap.get(t2sec(r.t))).filter(p=>p.value>0),
    '#d98324', 2, {priceScaleId:'right',lineStyle:L.LineStyle.Dashed});
  // 彩线：LTH-NUPL 情绪温度 → 左轴，逐点按五档上色，纵轴锁 -0.8~1.0 跨周期可比
  const temp=lineData(a,r=>r.lthNupl).map(p=>Object.assign({},p,{color:nuplBand(p.value).color}));
  const s=addLine(ch, temp, '#e0433b', 2, {priceScaleId:'left',
    autoscaleInfoProvider:()=>({priceRange:{minValue:-0.8,maxValue:1.0}})});
  refLine(s, 0, '#c9ced6'); refLine(s, 0.75, '#d6ba35');
  $('cycleAsOf').textContent = '数据截至 '+last(a).t;
}
function drawTurn(){
  const a=D.turn; if(!a) return;
  const q=turnQuantiles(a);
  const ch=mk($('turnChart'),200);
  const bars=ch.addHistogramSeries({priceScaleId:'right',priceLineVisible:false,lastValueVisible:false,
    base:0,priceFormat:{type:'volume'}});
  const d=lineData(a,r=>r.spentBtc).map(p=>Object.assign({},p,{color:turnBand(p.value,q)}));
  try{ bars.setData(d); }catch(e){}
  markT(ch,d);
  // 30 天时间窗口均线（灰色压在柱上）
  const ma=[];
  for(let i=0;i<a.length;i++){
    const t=Date.parse(a[i].t+'T00:00:00Z'); let s=0,n=0;
    for(let j=i;j>=0;j--){ if(t-Date.parse(a[j].t+'T00:00:00Z')>30*86400000) break; s+=+a[j].spentBtc; n++; }
    if(n>=2) ma.push({time:t2sec(a[i].t),value:s/n});
  }
  addLine(ch, ma, '#4a5568', 2);
  if(q){
    [[q.p50,'中','#5aa548'],[q.p90,'高','#e07b28']].forEach(([v,lab,c])=>{
      try{ bars.createPriceLine({price:v,color:c,lineWidth:1,lineStyle:L.LineStyle.Dotted,
        axisLabelVisible:true,title:lab}); }catch(e){}
    });
  }
}
function drawEtf(){
  const a=D.etf; if(!a) return;
  const ch=mk($('etfChart'),260);
  ch.priceScale('left').applyOptions({visible:true,borderColor:'#d9dfd9',scaleMargins:{top:0.08,bottom:0.62}});
  ch.priceScale('right').applyOptions({scaleMargins:{top:0.55,bottom:0.05}});
  addHist(ch, lineData(a,r=>r.netFlowBtc), '#b4621a', '#7a8f9e', 'left');
  addLine(ch, lineData(a,r=>r.cumulativeHeldBtc), '#171c19', 2, {priceScaleId:'right'});
  const l=last(a), d30=a.slice(-30);
  const sum30=d30.reduce((s,r)=>s+(+r.netFlowBtc||0),0);
  $('etfAsOf').textContent = '数据截至 '+l.t;
  $('etfFacts').innerHTML =
    '<div class="fact"><span class="k">当日净流</span><span class="v num '+((+l.netFlowBtc)>=0?'copper':'')+'">'+btc(+l.netFlowBtc)+'</span></div>'+
    '<div class="fact"><span class="k">近 30 日累计净流</span><span class="v num '+((sum30)>=0?'copper':'')+'">'+btc(sum30)+'</span></div>'+
    '<div class="fact"><span class="k">ETF 累计持仓</span><span class="v num">'+Math.round(+l.cumulativeHeldBtc).toLocaleString('en-US')+' BTC</span></div>';
}
function drawFlow(){
  const a=D.netflow, w=D.whale, r=D.reserve; if(!a) return;
  const ch=mk($('flowChart'),260);
  ch.priceScale('left').applyOptions({visible:true,borderColor:'#d9dfd9',scaleMargins:{top:0.08,bottom:0.62}});
  ch.priceScale('right').applyOptions({scaleMargins:{top:0.55,bottom:0.05}});
  addHist(ch, lineData(a,r=>r.exNetBtc), '#b4621a', '#7a8f9e', 'left');
  if(w) addLine(ch, lineData(w,r=>r.whaleToExBtc), '#6b4fa8', 1, {priceScaleId:'right'});
  const l=last(a), wl=w?last(w):null, rl=r?last(r):null, d30=a.slice(-30);
  const sum30=d30.reduce((s,x)=>s+(+x.exNetBtc||0),0);
  $('flowAsOf').textContent = '数据截至 '+l.t;
  $('flowFacts').innerHTML =
    '<div class="fact"><span class="k">当日交易所净流</span><span class="v num '+((+l.exNetBtc)>=0?'up':'down')+'">'+btc(+l.exNetBtc)+'</span></div>'+
    '<div class="fact"><span class="k">近 30 日累计净流</span><span class="v num">'+btc(sum30)+'</span></div>'+
    (wl?'<div class="fact"><span class="k">鲸鱼转交易所</span><span class="v num">'+Math.round(+wl.whaleToExBtc).toLocaleString('en-US')+' BTC</span></div>':'')+
    (rl?'<div class="fact"><span class="k">交易所储备</span><span class="v num">'+Math.round(+rl.exReserveBtc).toLocaleString('en-US')+' BTC</span></div>':'');
}
function drawProfit(){
  const p=D.profit, sp=D.sopr, mz=D.mvrvz, st=D.sth;
  if(p){
    const ch=mk($('profitChart'),200);
    addLine(ch, lineData(p,r=>r.profitPct), '#c53a2b', 2);
    addLine(ch, lineData(p,r=>r.lossPct), '#197a52', 1);
    $('profitAsOf').textContent = '数据截至 '+last(p).t;
  }
  if(sp){ const s=addLine(mk($('soprChart'),200), lineData(sp,r=>r.sopr), '#b4621a', 2); refLine(s,1,'#8b958e'); }
  if(mz){ const ch=mk($('mvrvzChart'),200);
    addLine(ch, lineData(mz,r=>r.mvrvZ), '#171c19', 2);
    addLine(ch, lineData(mz,r=>r.mvrvZMa365), '#c47f1c', 1, {lineStyle:L.LineStyle.Dashed});
    refLine(ch.addLineSeries({color:'transparent',priceLineVisible:false,lastValueVisible:false}), 0, '#8b958e');
  }
  if(st){ const s=addLine(mk($('sthChart'),200), lineData(st,r=>r.sthMvrv), '#6b4fa8', 2); refLine(s,1,'#8b958e'); }
}
let MACRO_CHARTS=[];
function dropCharts(arr){
  arr.forEach(c=>{ const i=CHARTS.indexOf(c); if(i>=0) CHARTS.splice(i,1); try{ c.remove(); }catch(e){} });
  arr.length=0;
}
function mkM(el,h){ const c=mk(el,h); MACRO_CHARTS.push(c); return c; }
function drawMacro(){
  dropCharts(MACRO_CHARTS);
  if(D.dxy){
    const a=D.dxy, ch=mkM($('dxyChart'),200);
    ch.priceScale('left').applyOptions({visible:true,borderColor:'#d9dfd9'});
    addLine(ch, lineData(a,r=>r.dxy), '#2c6fbb', 1, {priceScaleId:'left'});
    addLine(ch, lineData(a,r=>r.btcUsd), '#b4621a', 2, {priceScaleId:'right'});
    $('sDxy').textContent = (+last(a).dxy).toFixed(2);
    $('sDxyDate').textContent = '数据截至 '+last(a).t;
  }
  if(D.ssr){
    const a=D.ssr;
    addLine(mkM($('stableChart'),200), lineData(a,r=>r.stablecoinMcapUsd), '#6b4fa8', 2);
    const l=last(a);
    $('sStable').textContent = compact(+l.stablecoinMcapUsd);
    $('sStableDate').textContent = '数据截至 '+l.t;
  }
  if(D.gold) addLine(mkM($('goldChart'),200), lineData(D.gold,r=>r.btcInGold), '#b4621a', 2);
  if(D.fomc){
    const rows=D.fomc, ch=mkM($('rateChart'),200);
    ch.priceScale('left').applyOptions({visible:true,borderColor:'#d9dfd9'});
    const rateData=lineData(rows,r=>r.target_high);
    addLine(ch, rateData, '#171c19', 2, {priceScaleId:'left'});
    // 价格只取 FOMC 历史区间起（2016），避免 2000 点全历史把右轴压到 2010 年的几分钱
    if(D.price) addLine(ch, lineData(D.price.filter(r=>r.t>=rows[0].date),r=>r.usd), '#b4621a', 1, {priceScaleId:'right'});
    markT(ch, rateData);
    const now=nowSec();
    try{ ch.timeScale().setVisibleRange({from:now-4*365*86400,to:now}); }catch(e){}
    const l=last(rows);
    $('macroAsOf').textContent = '决议截至 '+l.date;
    if(D.fwd){
      const outs=D.fwd.outs.slice().sort((a,b)=>b.p-a.p), top=outs[0];
      const cn=k=>String(k).toLowerCase().includes('cut')?'降息':(String(k).toLowerCase().includes('hike')||String(k).toLowerCase().includes('raise'))?'加息':'维持不变';
      $('odds').innerHTML = outs.slice(0,4).map(o=>'<span class="odd'+(o===top?' top':'')+'">'+cn(o.kind)+(Math.abs(o.bp)>0?' '+Math.abs(o.bp)+'BP':'')+' · '+o.p.toFixed(0)+'%</span>').join('');
    }
  }
  syncRange(MAIN && MAIN.timeScale().getVisibleRange());
}

/* ---------- 公布日效应：历史真实统计（沿用自用版口径，不写解读） ---------- */
function renderRateEffect(){
  const el=$('rateEffect'); if(!el) return;
  const fm=D.fomc, px=D.price;
  if(!fm || !px || px.length<100) return;
  const days=px.map(p=>p.t), byDate={}; px.forEach(p=>byDate[p.t]=+p.usd);
  function align(date){
    if(byDate[date]!=null) return date;
    const ts=Date.parse(date+'T00:00:00Z'); let cand=null;
    for(const x of days){ if(Date.parse(x+'T00:00:00Z')<=ts) cand=x; else break; }
    return cand;
  }
  function ret(t,n){
    const i=days.indexOf(t); if(i<1 || i+n>=days.length) return null;
    const base=byDate[days[i-1]], end=byDate[days[i+n-1]];
    return base>0 ? (end/base-1)*100 : null;
  }
  const G={cut:{d1:[],d3:[],d7:[]},hike:{d1:[],d3:[],d7:[]},hold:{d1:[],d3:[],d7:[]}};
  fm.forEach(r=>{
    const t=align(r.date); if(!t) return;
    const k=+r.change_bp<0?'cut':(+r.change_bp>0?'hike':'hold');
    [[1,'d1'],[3,'d3'],[7,'d7']].forEach(([n,key])=>{ const v=ret(t,n); if(v!=null&&isFinite(v)) G[k][key].push(v); });
  });
  const avg=a=>a.length?a.reduce((s,x)=>s+x,0)/a.length:NaN;
  const f=v=>isFinite(v)?((v>=0?'+':'')+v.toFixed(1)+'%'):'—';
  const row=(k,name)=>{
    const a=G[k], n=a.d1.length; if(!n) return '';
    return '<div class="re-row"><b>'+name+'</b>'
      +'<span class="v">当天 <em>'+f(avg(a.d1))+'</em></span>'
      +'<span class="v">3天 <em>'+f(avg(a.d3))+'</em></span>'
      +'<span class="v">7天 <em>'+f(avg(a.d7))+'</em></span>'
      +'<span class="n">'+n+' 次</span></div>';
  };
  const total=G.cut.d1.length+G.hike.d1.length+G.hold.d1.length;
  el.innerHTML='<div class="re-h"><span class="h">公布日效应 · 历史 '+total+' 次决议<button class="q" type="button" data-tip="统计 2016 年以来每次美联储决议日之后，BTC 当天 / 3 个交易日 / 7 个交易日的平均涨跌，只作历史事实，不预测这次。">?</button></span></div>'
    +'<div class="re-grid">'+row('cut','降息')+row('hike','加息')+row('hold','维持')+'</div>'
    +'<div class="re-foot">口径：决议日对齐最近交易日收盘 vs 前一交易日收盘；3天/7天为对应交易日窗口末累计涨跌。</div>';
}

/* ---------- FOMC 公布日点位：BTC 价格线 + 每次加息/降息锚点（沿用自用版口径） ---------- */
let FOMC_DOTS=null, FOMC_VLINES=[], FOMC_EVENTS=[];
function drawFomcDots(){
  const px=D.price, fm=D.fomc, el=$('fomcDotsChart');
  if(!px || !fm || !el) return;
  const since=fm[0].date;
  const series=px.filter(r=>r.t>=since).map(r=>({time:t2sec(r.t),value:+r.usd})).filter(p=>isFinite(p.value)&&p.value>0);
  if(!series.length) return;
  if(!FOMC_DOTS){
    FOMC_DOTS=L.createChart(el,{
      width:el.clientWidth||1047,height:280,
      layout:{background:{type:'solid',color:'rgba(0,0,0,0)'},textColor:'#626d66',fontSize:10,attributionLogo:false},
      grid:{vertLines:{color:'#eef1ee'},horzLines:{color:'#eef1ee'}},
      rightPriceScale:{borderColor:'#d9dfd9',minimumWidth:56,scaleMargins:{top:0.42,bottom:0.06}},
      timeScale:{borderColor:'#d9dfd9',timeVisible:false,minBarSpacing:0.05},
      localization:{timeFormatter:s=>sec2day(s)},
      crosshair:{mode:L.CrosshairMode.Normal,vertLine:{labelVisible:true,color:'#9aa8a0',width:1,style:L.LineStyle.Dashed},
        horzLine:{labelVisible:true,color:'#9aa8a0',width:1,style:L.LineStyle.Dashed}}
    });
    FOMC_DOTS._price=FOMC_DOTS.addLineSeries({color:'#8b95a5',lineWidth:2,priceScaleId:'right',
      priceLineVisible:false,lastValueVisible:true,crosshairMarkerVisible:false});
    FOMC_DOTS.timeScale().subscribeVisibleTimeRangeChange(renderFomcLabels);
  }
  FOMC_DOTS._price.setData(series);
  let hi=0; series.forEach(p=>{ if(p.value>hi) hi=p.value; });
  const topPx=hi*1.02;
  const need=fm.filter(d=>+d.change_bp!==0).length;
  while(FOMC_VLINES.length<need){
    FOMC_VLINES.push(FOMC_DOTS.addLineSeries({color:'#c53a2b',lineWidth:1,lineStyle:L.LineStyle.Dashed,
      priceScaleId:'right',priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false,
      autoscaleInfoProvider:()=>null}));
  }
  const days=px.map(p=>({t:p.t,usd:+p.usd}));
  const byDate={}; days.forEach(r=>byDate[r.t]=r.usd);
  function align(date){
    if(byDate[date]!=null) return date;
    const ts=Date.parse(date+'T00:00:00Z'); let cand=null;
    for(const x of days){ if(Date.parse(x.t+'T00:00:00Z')<=ts) cand=x.t; else break; }
    return cand;
  }
  FOMC_VLINES.forEach(s=>{ try{ s.setData([]); }catch(e){} });
  const events=[]; let vi=0;
  fm.forEach(d=>{
    const bp=+d.change_bp; if(!bp) return; // 维持不变不画，画面只留真实调息
    const t=align(d.date); if(!t) return;
    const u=byDate[t], i=days.findIndex(x=>x.t===t);
    const prev=i>=1?days[i-1].usd:null;
    const dayChg=(isFinite(u)&&isFinite(prev)&&prev>0)?(u/prev-1)*100:null;
    const up=bp>0, color=up?'#c53a2b':'#2c6fbb';
    if(isFinite(u)&&u>0&&vi<FOMC_VLINES.length){
      const d1=new Date(Date.parse(t+'T00:00:00Z')+86400000).toISOString().slice(0,10);
      const s=FOMC_VLINES[vi++];
      try{ s.applyOptions({color}); s.setData([{time:t2sec(t),value:u},{time:t2sec(d1),value:topPx}]); }catch(e){}
    }
    events.push({date:d.date,time:t2sec(t),usd:u,bp,lo:d.target_low,hi:d.target_high,dayChg,up});
  });
  FOMC_EVENTS=events;
  const now=nowSec();
  try{ FOMC_DOTS.timeScale().setVisibleRange({from:now-4*365*86400,to:now}); }catch(e){}
  renderFomcLabels();
}
function renderFomcLabels(){
  const box=$('fomcLabels'); if(!box||!FOMC_DOTS) return;
  const ts=FOMC_DOTS.timeScale(), w=box.clientWidth||1048;
  const items=FOMC_EVENTS.map(e=>({e,x:ts.timeToCoordinate(e.time)}))
    .filter(o=>o.x!=null&&o.x>=-40&&o.x<=w+40).sort((a,b)=>a.x-b.x);
  let lastX=-999,tier=0, labs='';
  items.forEach(({e,x})=>{
    const lx=Math.min(w-80,Math.max(80,x));
    if(lx-lastX<165) tier=(tier+1)%6; else tier=0;
    lastX=lx;
    // 单行标签：前半=调息幅度（含正负号，红涨=加息/蓝=降息由颜色区分），后半=BTC 当日涨跌
    const head=(e.bp>0?'+':'')+e.bp+'BP';
    const chg=(e.dayChg!=null&&isFinite(e.dayChg))?' · '+(e.dayChg>=0?'+':'')+e.dayChg.toFixed(1)+'%':'';
    const tip=e.date+' '+head+'\n当天 BTC '+money(e.usd)
      +(e.dayChg!=null&&isFinite(e.dayChg)?' · BTC 当日 '+(e.dayChg>=0?'+':'')+e.dayChg.toFixed(2)+'%':'')
      +(e.lo!=null?'\n目标利率 '+(+e.lo).toFixed(2)+'%–'+(+e.hi).toFixed(2)+'%':'');
    labs+='<div class="fomc-lab '+(e.up?'hike':'cut')+'" style="left:'+lx+'px;top:'+(3+tier*18)+'px" title="'+tip+'">'+head+chg+'</div>';
  });
  box.innerHTML=labs;
}

/* ---------- 减半周期：历史长相 / 同进度对比（浅色 folio 风，独立于上方缩放） ---------- */
const HV_KNOWN_DATES=['2012-11-28','2016-07-09','2020-05-11','2024-04-20'];
const HV4_MS=Date.UTC(2024,3,20,0,9,27), HV_STEP=210000*10*60*1000;
const HV_BASE=1000, HV_PX=2, HV_COLORS=['#8b958e','#2c6fbb','#b4621a','#c53a2b','#6b4fa8'];
const hvSecDay=s=>new Date(s*1000).toISOString().slice(0,10);
function hvDates(now){
  const ds=HV_KNOWN_DATES.slice(); let last=HV4_MS;
  while(last<=now+HV_STEP){ ds.push(new Date(last+HV_STEP).toISOString().slice(0,10)); last+=HV_STEP; }
  return ds;
}
function hvCycles(now){
  const ds=hvDates(now), out=[];
  for(let i=0;i<ds.length-1;i++){
    if(Date.parse(ds[i]+'T00:00:00Z')>now) break;
    out.push({n:i+1,label:'第'+(i+1)+'轮',start:ds[i],end:ds[i+1],color:HV_COLORS[i%HV_COLORS.length]});
  }
  return out;
}
const hvPct=now=>Math.max(0,Math.min(100,(now-HV4_MS)/HV_STEP*100));
function hvSnap(series, day){
  const hit=series.find(p=>p.t===day); if(hit) return hit.s;
  const t=Date.parse(day+'T00:00:00Z'); let best=null,bd=Infinity;
  series.forEach(p=>{ const d=Math.abs(Date.parse(p.t+'T00:00:00Z')-t)/86400000; if(d<bd){bd=d;best=p.s;} });
  return bd<=30?best:null;
}
function hvPriceOn(series, day){
  const t=Date.parse(day+'T00:00:00Z'); let best=null,bd=Infinity;
  series.forEach(p=>{ const d=Math.abs(Date.parse(p.t+'T00:00:00Z')-t)/86400000; if(d<bd){bd=d;best=p.usd;} });
  return bd<=30?best:null;
}
let HV_CLOCK=null, HV_ALIGN=null, HV_BANDS=[], HV_HALVS=[], HV_VIEW='clock', HV_SERIES=[], HV_CYCLES=[], HV_ALIGN_ROWS=[];
function hvClockOpts(el){
  return {width:el.clientWidth||1047,height:340,
    layout:{background:{type:'solid',color:'rgba(0,0,0,0)'},textColor:'#626d66',fontSize:10,attributionLogo:false},
    grid:{vertLines:{visible:false},horzLines:{visible:false}},
    rightPriceScale:{borderColor:'#d9dfd9',minimumWidth:58,scaleMargins:{top:0.09,bottom:0.08},
      mode:L.PriceScaleMode?.Logarithmic??1},
    timeScale:{borderColor:'#d9dfd9',timeVisible:false,minBarSpacing:0.05},
    localization:{timeFormatter:s=>hvSecDay(s)},
    crosshair:{mode:L.CrosshairMode.Normal,vertLine:{labelVisible:true,color:'#9aa8a0',width:1,style:L.LineStyle.Dashed},
      horzLine:{labelVisible:false,color:'#9aa8a0',width:1,style:L.LineStyle.Dashed}}};
}
function hvAlignOpts(el){
  return {width:el.clientWidth||1047,height:340,
    layout:{background:{type:'solid',color:'#ffffff'},textColor:'#626d66',fontSize:10,attributionLogo:false},
    grid:{vertLines:{color:'#eef1ee'},horzLines:{color:'#eef1ee'}},
    rightPriceScale:{borderColor:'#d9dfd9',minimumWidth:44,scaleMargins:{top:0.08,bottom:0.08}},
    timeScale:{borderColor:'#d9dfd9',timeVisible:false,minBarSpacing:0.5,
      tickMarkFormatter:t=>typeof t==='number'?((t-HV_BASE)/HV_PX).toFixed(0)+'%':''},
    localization:{timeFormatter:t=>'进度 '+((t-HV_BASE)/HV_PX).toFixed(0)+'%'},
    crosshair:{mode:L.CrosshairMode.Normal,vertLine:{labelVisible:true,color:'#9aa8a0',width:1,style:L.LineStyle.Dashed},
      horzLine:{labelVisible:false,color:'#9aa8a0',width:1,style:L.LineStyle.Dashed}}};
}
function renderHvOverlays(){
  const gridBox=$('hvGrid'), bandBox=$('hvBands'), labBox=$('hvLabels');
  if(!gridBox||!bandBox||!labBox||!HV_CLOCK||HV_VIEW!=='clock') return;
  const ts=HV_CLOCK.timeScale(), w=gridBox.clientWidth||0, h=gridBox.clientHeight||340;
  const parts=[], ticks=[];
  for(let e=-2;e<=6;e++){ const b=Math.pow(10,e); [1,2,5].forEach(m=>ticks.push(b*m)); }
  const ser0=HV_CLOCK._priceLine;
  ticks.forEach(p=>{ let y=null; try{ y=ser0.priceToCoordinate(p); }catch(e){}
    if(y!=null&&y>=0&&y<=h) parts.push('<div class="hv-gh" style="top:'+y.toFixed(1)+'px"></div>'); });
  let vr=null; try{ vr=ts.getVisibleRange(); }catch(e){}
  if(vr&&vr.from!=null&&vr.to!=null&&HV_SERIES.length){
    const y0=Number(hvSecDay(vr.from).slice(0,4)), y1=Number(hvSecDay(vr.to).slice(0,4));
    if(isFinite(y0)&&isFinite(y1)){
      for(let y=Math.max(2009,y0);y<=y1;y++){
        const plot=hvSnap(HV_SERIES,y+'-01-01'); if(plot==null) continue;
        const x=ts.timeToCoordinate(plot);
        if(x!=null&&x>=0&&x<=w) parts.push('<div class="hv-gv" style="left:'+x.toFixed(1)+'px"></div>');
      }
    }
  }
  HV_HALVS.forEach(h=>{
    const x=ts.timeToCoordinate(h.plot);
    if(x!=null&&x>=0&&x<=w) parts.push('<div class="hv-halv-line" style="left:'+x.toFixed(1)+'px"></div>');
  });
  gridBox.innerHTML=parts.join('');
  let bands='', dots='', lastCx=-999, btier=0;
  HV_BANDS.forEach(b=>{
    const x0=ts.timeToCoordinate(b.startPlot), x1=ts.timeToCoordinate(b.endPlot);
    if(x0==null&&x1==null) return;
    const l=Math.max(0,x0==null?0:x0), r=Math.min(w,x1==null?w:x1);
    if(r<=l) return;
    const cx=Math.min(w-72,Math.max(72,(l+r)/2));
    if(cx-lastCx<128) btier=(btier+1)%3; else btier=0;
    lastCx=cx;
    bands+='<div class="hv-band" style="left:'+l+'px;width:'+(r-l)+'px"></div>'
      +'<div class="hv-band-tag" style="left:'+cx+'px;top:'+(5+btier*40)+'px">'+b.label+' · '+b.pct.toFixed(1)+'%'
      +'<small>'+money(b.pa)+' → '+money(b.pb)+'</small></div>';
    if(b.pb!=null&&ser0){
      let y=null; try{ y=ser0.priceToCoordinate(b.pb); }catch(e){}
      if(y!=null&&y>=0&&y<=h&&r>=0&&r<=w)
        dots+='<div class="hv-prog-dot" style="left:'+r+'px;top:'+y.toFixed(1)+'px" title="'+b.label+' 同进度日 '+b.end+' · BTC '+money(b.pb)+'"></div>';
    }
  });
  bandBox.innerHTML=bands;
  const items=HV_HALVS.map(h=>({x:ts.timeToCoordinate(h.plot),h})).filter(o=>o.x!=null&&o.x>=-30&&o.x<=w+30).sort((a,b)=>a.x-b.x);
  let lastX=-999,tier=0;
  labBox.innerHTML=dots+items.map(({x,h})=>{
    if(x-lastX<48) tier=(tier+1)%3; else tier=0;
    lastX=x;
    return '<div class="hv-halv-tag" style="left:'+x+'px;bottom:'+(34+tier*30)+'px">减半<br>'+h.t.slice(0,4)+'</div>';
  }).join('');
}
function drawHalving(){
  const a=D.price; if(!a||a.length<100) return;
  const now=Date.now(), pct=hvPct(now);
  HV_SERIES=a.map(p=>({t:p.t,s:t2sec(p.t),usd:+p.usd})).filter(p=>isFinite(p.usd)&&p.usd>0).sort((x,y)=>x.s-y.s);
  const ds=hvDates(now), today=HV_SERIES[HV_SERIES.length-1].t;
  HV_CYCLES=hvCycles(now).filter(c=>c.start<=today);
  const mkBand=(label,start,end)=>{
    const s0=Date.parse(start+'T00:00:00Z'), s1=Date.parse(end+'T00:00:00Z');
    let e=new Date(s0+(s1-s0)*pct/100).toISOString().slice(0,10);
    if(e>today) e=today;
    return {label,start,end:e,pct,startPlot:hvSnap(HV_SERIES,start),endPlot:hvSnap(HV_SERIES,e),
      pa:hvPriceOn(HV_SERIES,start),pb:hvPriceOn(HV_SERIES,e)};
  };
  HV_BANDS=[];
  if(HV_SERIES[0].t<ds[0]) HV_BANDS.push(mkBand('创世期',HV_SERIES[0].t,ds[0]));
  HV_CYCLES.forEach(c=>HV_BANDS.push(mkBand(c.label,c.start,c.end)));
  HV_HALVS=ds.filter(d=>d<=today).map(d=>({t:d,plot:hvSnap(HV_SERIES,d)}));
  const money=v=>v==null?'—':(v>=1000?'$'+Math.round(v).toLocaleString():'$'+v.toFixed(2));
  const elC=$('hvClockChart');
  if(!HV_CLOCK){
    HV_CLOCK=L.createChart(elC,hvClockOpts(elC));
    HV_CLOCK._priceLine=HV_CLOCK.addLineSeries({color:'#171c19',lineWidth:2,priceScaleId:'right',
      priceLineVisible:false,lastValueVisible:true,crosshairMarkerVisible:false});
    HV_CLOCK.timeScale().subscribeVisibleTimeRangeChange(renderHvOverlays);
  }
  HV_CLOCK._priceLine.setData(HV_SERIES.map(p=>({time:p.s,value:p.usd})));
  try{ HV_CLOCK.timeScale().fitContent(); }catch(e){}
  // 同进度对比：各轮映射到自己的 0→100% 相对位置，横轴 0–100% 进度
  const elA=$('hvAlignChart');
  if(!HV_ALIGN) HV_ALIGN=L.createChart(elA,hvAlignOpts(elA));
  if(HV_ALIGN._lines) HV_ALIGN._lines.forEach(s=>{ try{ HV_ALIGN.removeSeries(s); }catch(e){} });
  HV_ALIGN._lines=[];
  const rows=[];
  HV_CYCLES.forEach((c,ci)=>{
    const startMs=Date.parse(c.start+'T00:00:00Z'), endMs=Date.parse(c.end+'T00:00:00Z');
    const span=endMs-startMs, pts=[];
    HV_SERIES.forEach(p=>{
      const t=Date.parse(p.t+'T00:00:00Z');
      if(t>=startMs&&t<=endMs&&t<=Date.now()) pts.push({prog:(t-startMs)/span*100,usd:p.usd});
    });
    if(pts.length<10) return;
    let lo=Infinity,hi=-Infinity;
    pts.forEach(p=>{ if(p.usd<lo)lo=p.usd; if(p.usd>hi)hi=p.usd; });
    if(hi===lo) hi=lo+1;
    const s=HV_ALIGN.addLineSeries({color:c.color,lineWidth:ci===HV_CYCLES.length-1?2.5:1.5,
      priceLineVisible:false,lastValueVisible:false,crosshairMarkerVisible:false});
    // 同一整数格可能落多个采样日：LWC 要求 time 严格递增、不可重复，先按 time 去重
    const seen=new Map();
    pts.forEach(p=>{ const tm=Math.round(HV_BASE+p.prog*HV_PX);
      seen.set(tm,+((p.usd-lo)/(hi-lo)*100).toFixed(2)); });
    s.setData([...seen.entries()].sort((a,b)=>a[0]-b[0]).map(([time,value])=>({time,value})));
    HV_ALIGN._lines.push(s);
    rows.push({label:c.label,start:c.start,lo,hi,color:c.color});
  });
  if(HV_ALIGN._lines.length){
    const s=HV_ALIGN._lines[0];
    [20,80].forEach(v=>{ try{ s.createPriceLine({price:v,color:'#c9ced6',lineWidth:1,lineStyle:L.LineStyle.Dotted,
      axisLabelVisible:true,title:''}); }catch(e){} });
  }
  try{ HV_ALIGN.timeScale().setVisibleRange({from:HV_BASE-8,to:HV_BASE+100*HV_PX+8}); }catch(e){}
  HV_ALIGN_ROWS=rows;
  setHvLegend(money);
  renderHvOverlays();
}
function setHvLegend(money){
  const el=$('hvLegend'); if(!el) return;
  const dot=c=>'<i style="background:'+c+'"></i>';
  if(HV_VIEW==='clock'){
    el.innerHTML='<span>'+dot('#bfe2cc')+'绿带=各轮从减半走到当前进度 · 绿点=该日 BTC 价 · 橙虚线=减半日</span>';
  }else{
    el.innerHTML='<span><i class="ln" style="color:#8b958e"></i>纵轴=各轮自身低点0%→高点100% · 横轴=距减半进度</span>'
      +HV_ALIGN_ROWS.map(r=>'<span>'+dot(r.color)+r.label+' '+r.start+' · 低 '+money(r.lo)+' → 高 '+money(r.hi)+'</span>').join('');
  }
}
function setHvView(v){
  HV_VIEW=v==='align'?'align':'clock';
  document.querySelectorAll('[data-hv]').forEach(b=>b.classList.toggle('on',b.dataset.hv===HV_VIEW));
  $('hvClockChart').style.display=HV_VIEW==='clock'?'':'none';
  $('hvAlignChart').style.display=HV_VIEW==='align'?'':'none';
  if(HV_VIEW==='align'){
    $('hvBands').innerHTML=''; $('hvGrid').innerHTML=''; $('hvLabels').innerHTML='';
    if(!HV_ALIGN) drawHalving(); // 容器已可见，此时再建图避免 0 宽度初始化
  }
  const tip=$('secHalving').querySelector('.q');
  if(tip) tip.dataset.tip=HV_VIEW==='clock'
    ? '横轴为真实时间、纵轴为 BTC 对数价格。每段绿色带从该轮减半日铺到「按本轮当前进度走到」那一天，带内直接写出该日 BTC 点位，末端圆点锚在当天价格线上；橙红虚线钉在减半日。本卡独立时间轴，不随上方缩放。'
    : '横轴=距减半的进度 0–100%，纵轴=各轮自己的相对位置（低点 0% → 高点 100%）。同一进度横向比各轮在自周期的高低；当前轮只画到今天。20%/80% 为位置参考线，不是牛熊分界。';
  if(HV_VIEW==='clock'&&HV_CLOCK){
    const el=$('hvClockChart'); HV_CLOCK.applyOptions({width:el.clientWidth||1047});
    renderHvOverlays();
  }else if(HV_ALIGN){
    const el=$('hvAlignChart'); HV_ALIGN.applyOptions({width:el.clientWidth||1047});
    try{ HV_ALIGN.timeScale().setVisibleRange({from:HV_BASE-8,to:HV_BASE+100*HV_PX+8}); }catch(e){}
  }
  setHvLegend(money);
}
document.querySelectorAll('[data-hv]').forEach(b=>b.onclick=()=>setHvView(b.dataset.hv));
window.addEventListener('resize',()=>{ if(HV_VIEW==='clock'&&HV_CLOCK) renderHvOverlays(); });

/* ---------- 刷新周期与时效标注 ---------- */
function renderLiveMeta(){
  const el=$('liveMeta'); if(!el) return;
  const px=D.ticker?money(D.ticker.price):(D.price?money(+last(D.price).usd):'—');
  const t=D.tickerAt?new Date(D.tickerAt).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false}):'—';
  el.innerHTML='BTC 最新价 <b>'+px+'</b> · '+t+' 更新 · 60 秒自动刷新'
    +'<br>K线 5 分钟 · 链上/宏观 6 小时缓存';
}
function startAutoRefresh(){
  const tick=async()=>{
    if(document.hidden) return;
    try{ await loadTicker(); renderLiveMeta(); renderScope(); }catch(e){}
    if(Date.now()-_lastKlineAt>=REFRESH.kline){
      try{ await loadKlines(TF); drawKline(); syncRange(MAIN&&MAIN.timeScale().getVisibleRange()); }catch(e){}
    }
  };
  setInterval(tick, REFRESH.ticker);
  document.addEventListener('visibilitychange',()=>{ if(!document.hidden) tick(); });
}

/* ---------- 顶部总览 ---------- */
function renderScope(){
  const t=D.ticker, px=t?t.price:(D.price?+last(D.price).usd:null);
  if(px!=null){ $('sPrice').textContent = money(px); }
  if(t){
    $('sChg').innerHTML = '24h <span class="'+(t.chg>=0?'up':'down')+'">'+(t.chg>=0?'+':'')+t.chg.toFixed(2)+'%</span> · 区间 '+money(t.low)+'–'+money(t.high);
  }
  const mined=Math.max(0,Math.floor((Date.now()-Date.UTC(2024,3,20,0,9,27))/600000));
  const pct=Math.min(100,mined/210000*100), next=new Date(Date.UTC(2024,3,20,0,9,27)+210000*600000).toISOString().slice(0,10);
  const days=Math.max(0,Math.round((Date.parse(next+'T00:00:00Z')-Date.now())/86400000));
  $('sCycle').textContent = pct.toFixed(1)+'%';
  $('sCycleEta').textContent = '第 4 轮 · 预计 '+next+'（'+days+' 天）';
  if(D.etf){ const l=last(D.etf), v=+l.netFlowBtc; $('sEtf').textContent=btc(v).replace(/^-/,'−'); $('sEtfDate').textContent='截至 '+l.t+' · '+(v>=0?'净流入':'净流出'); }
  if(D.profit){ const l=last(D.profit); $('sProfit').textContent=(+l.profitPct).toFixed(1)+'%'; $('sProfitDate').textContent='盈利供应 · 截至 '+l.t; }
  renderLiveMeta();
}

/* ---------- 启动 ---------- */
document.querySelectorAll('[data-tf]').forEach(b=>b.onclick=()=>setTf(b.dataset.tf));
function setVis(v){
  RANGE=v;
  document.querySelectorAll('[data-vis]').forEach(x=>x.classList.toggle('on',x.dataset.vis===v));
  // 日线接口最多回溯约 5.5 年，切「全历史」自动改用 1周 K 线（约 19 年），避免历史被截断
  if(v==='all' && TF==='1d') setTf('1w');
  else applyRange();
}
document.querySelectorAll('[data-vis]').forEach(b=>b.onclick=()=>setVis(b.dataset.vis));
const koteJobs = [
  ['price','D.price','usd',2000], ['lth-nupl','D.nupl','lthNupl',2000], ['realized-price','D.rp','realizedPriceUsd',2000],
  ['spent-volume','D.turn','spentBtc',2000],
  ['etf-flows','D.etf','netFlowBtc'], ['exchange-netflow','D.netflow','exNetBtc'],
  ['exchange-reserve','D.reserve','exReserveBtc'], ['whale-to-exchange','D.whale','whaleToExBtc'],
  ['supply-in-profit-history','D.profit','profitPct'], ['sopr','D.sopr','sopr'],
  ['mvrv-z-score','D.mvrvz','mvrvZ'], ['sth-mvrv','D.sth','sthMvrv'],
  ['dxy-vs-btc','D.dxy','dxy'], ['ssr','D.ssr','stablecoinMcapUsd'], ['btc-gold','D.gold','btcInGold']
];
(async () => {
  const jobs = [run('实时行情',loadTicker), ...['1d','1w'].map(tf=>run('K线 '+tf,()=>loadKlines(tf))),
    run('美联储决议',loadFomc), loadFwd().catch(()=>{}),
    ...koteJobs.map(([id,key,field,mp])=>run(id,()=>loadKote(id,key,field,mp)))];
  await Promise.allSettled(jobs);
  // 先画主图建立统一时间轴，再画全部账本并同步视野
  drawKline();
  drawNupl(); drawTurn(); drawHalving(); drawEtf(); drawFlow(); drawProfit(); drawMacro();
  renderRateEffect(); drawFomcDots();
  syncRange(MAIN && MAIN.timeScale().getVisibleRange());
  renderScope();
  startAutoRefresh();
  // 议息押注偶发限流：8 秒后静默补拉，取不到就一直不显示
  setTimeout(async()=>{ if(D.fwd) return; try{ await loadFwd(); drawMacro(); }catch(e){} }, 8000);
})();
})();
