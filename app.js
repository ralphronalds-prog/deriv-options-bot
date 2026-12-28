const $ = (id) => document.getElementById(id);
let ws = null;
let scanning = false;
let ticks = [];
let tickSubscription = null;

function setStatus(id, text, good=false) {
  const el = $(id); el.textContent = text;
  el.style.color = good ? "var(--green)" : "var(--muted)";
}
function lastDigit(quote) {
  const s = String(quote);
  const digits = s.replace(/\D/g, "");
  return Number(digits.at(-1));
}
function ema(values, period) {
  if (values.length < period) return null;
  const k = 2/(period+1);
  let result = values.slice(0,period).reduce((a,b)=>a+b,0)/period;
  for (const v of values.slice(period)) result = v*k + result*(1-k);
  return result;
}
function updateSignals() {
  if (ticks.length < 30) return;
  const digits = ticks.slice(-500).map(t=>lastDigit(t.quote));
  const counts = Array(10).fill(0);
  digits.forEach(d=>counts[d]++);
  const most = counts.indexOf(Math.max(...counts));
  $("digitSignal").textContent = `Most seen: ${most} (${counts[most]})`;
  $("barrierSignal").textContent = `Under 5: ${counts.slice(0,5).reduce((a,b)=>a+b,0)} / ${digits.length}`;
  const prices = ticks.map(t=>Number(t.quote));
  const fast = ema(prices.slice(-100),9);
  const slow = ema(prices.slice(-100),21);
  $("trendSignal").textContent = fast && slow ? (fast>slow ? "EMA bullish" : fast<slow ? "EMA bearish" : "Neutral") : "Collecting";
}
function renderTicks() {
  $("tickCount").textContent = `${ticks.length} ticks`;
  $("tickList").innerHTML = ticks.slice(-15).reverse().map(t =>
    `<div class="tick"><span>${new Date(t.epoch*1000).toLocaleTimeString()}</span><b>${Number(t.quote).toFixed(4)}</b></div>`
  ).join("") || '<p class="muted">Waiting for ticks.</p>';
}
function stopFeed() {
  scanning = false;
  if (ws && ws.readyState === WebSocket.OPEN) {
    if (tickSubscription) ws.send(JSON.stringify({forget: tickSubscription}));
    ws.close();
  }
  ws = null; tickSubscription = null;
  $("scanBtn").disabled = false; $("stopBtn").disabled = true;
  setStatus("feedStatus","Offline"); setStatus("marketStatus","Stopped");
}
async function startFeed() {
  stopFeed();
  const symbol = $("symbolSelect").value;
  ticks = []; renderTicks();
  $("scanBtn").disabled = true; $("stopBtn").disabled = false;
  setStatus("marketStatus","Connecting");
  ws = new WebSocket("wss://api.derivws.com/trading/v1/options/ws/public");
  ws.onopen = () => {
    scanning = true;
    setStatus("feedStatus","Connected",true);
    setStatus("marketStatus","Live",true);
    ws.send(JSON.stringify({ticks: symbol, subscribe: 1}));
  };
  ws.onmessage = (event) => {
    const data = JSON.parse(event.data);
    if (data.error) {
      setStatus("marketStatus",data.error.message);
      return;
    }
    if (data.msg_type === "tick" && data.tick) {
      const tick = data.tick;
      tickSubscription = data.subscription?.id || tickSubscription;
      ticks.push({quote:tick.quote,epoch:tick.epoch});
      if (ticks.length > 1000) ticks.shift();
      $("quote").textContent = String(tick.quote);
      $("tickTime").textContent = new Date(tick.epoch*1000).toLocaleString();
      updateSignals(); renderTicks();
    }
  };
  ws.onerror = () => { setStatus("feedStatus","Connection error"); setStatus("marketStatus","Error"); };
  ws.onclose = () => {
    if (scanning) {
      scanning = false;
      $("scanBtn").disabled = false; $("stopBtn").disabled = true;
      setStatus("feedStatus","Offline"); setStatus("marketStatus","Disconnected");
    }
  };
}
async function refreshSession() {
  try {
    const r = await fetch("/api/session");
    const d = await r.json();
    $("authStatus").textContent = d.authenticated ? "Signed in" : "Not connected";
    $("loginBtn").hidden = d.authenticated;
    $("logoutBtn").hidden = !d.authenticated;
    if (d.authenticated) await loadAccounts();
  } catch {}
}
async function loadAccounts() {
  const r = await fetch("/api/accounts");
  if (!r.ok) throw new Error("Could not load accounts");
  const data = await r.json();
  const accounts = data?.data?.accounts || data?.accounts || (Array.isArray(data?.data) ? data.data : []);
  const demo = accounts.filter(a => {
    const type = `${a.account_type||""} ${a.account_type_name||""} ${a.landing_company_name||""}`.toLowerCase();
    return a.is_virtual === true || a.is_demo === true || type.includes("demo") || type.includes("virtual");
  });
  $("accountSelect").innerHTML = demo.map(a => {
    const id = a.account_id || a.id;
    const label = `${a.account_name || a.account_type_name || "Demo"} · ${id} · ${a.currency || ""}`;
    return `<option value="${id}">${label}</option>`;
  }).join("");
  $("accountArea").hidden = demo.length === 0;
  if (!demo.length) setStatus("authStatus","No demo account found");
}
$("loginBtn").addEventListener("click",()=>location.href="/auth/start");
$("logoutBtn").addEventListener("click",async()=>{stopFeed();await fetch("/api/logout",{method:"POST"});location.reload();});
$("wsBtn").addEventListener("click",async()=>{
  const accountId=$("accountSelect").value;
  if(!accountId) return alert("Select a demo account first.");
  const r=await fetch("/api/ws-url",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({accountId})});
  const d=await r.json();
  if(!r.ok) return alert(d.error||"Could not connect demo account.");
  alert("Demo account session URL created. The next development stage will connect authenticated account data and contract monitoring. Automatic purchases remain disabled.");
});
$("scanBtn").addEventListener("click",startFeed);
$("stopBtn").addEventListener("click",stopFeed);
document.addEventListener("visibilitychange",()=>{if(document.hidden && scanning) stopFeed();});
window.addEventListener("pagehide",stopFeed);
if("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(()=>{});
refreshSession();
