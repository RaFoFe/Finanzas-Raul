/* app.js - UI + lógica financiera (vanilla) */
(function(){
  "use strict";

  const $ = (sel, root=document) => root.querySelector(sel);
  const $$ = (sel, root=document) => Array.from(root.querySelectorAll(sel));

  const APP_VERSION = "1.0.0";

  const DEFAULT_DATA = {
    meta: { version: APP_VERSION, createdAt: new Date().toISOString() },
    settings: {
      nonEssentialCap: 200,
      essentialBase: 900,
      incomeBase: 1200,
      balancesInitial: { cuenta: 0, efectivo: 0, ahorro: 0 },
      card: { limit: 600, liquidationDay: 5 },
      friction: { enabled: false, seconds: 12 },
      ruleOfMonth: "Esta semana, no esenciales máximo 30 €",
      planMonthly: 150,
      goalsMini: 300,
      goalsCash: 80,
      aporteColchon: 80,
      aporteImprevistos: 30
    },
    categories: ["Alimentación", "Hogar", "Transporte", "Ocio", "Salud", "Suscripciones", "Otros", "Tarjeta"],
    methods: ["Cuenta", "Tarjeta", "Efectivo"],
    recurring: [],
    transactions: []
  };

  let data = null;
  let currentView = "dashboard";
  let currentMonth = "";
  let txEditId = null;
  let recEditId = null;

  function uid(){
    return Math.random().toString(16).slice(2) + "-" + Date.now().toString(16);
  }

  function clamp(n, a, b){ return Math.max(a, Math.min(b, n)); }

  function monthKey(dateStr){
    return String(dateStr).slice(0,7);
  }

  function todayISO(){
    const d = new Date();
    const pad = (x) => String(x).padStart(2,"0");
    return `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
  }

  function formatEUR(value){
    const v = Number(value || 0);
    return v.toLocaleString("es-ES", {style:"currency", currency:"EUR", minimumFractionDigits:2, maximumFractionDigits:2});
  }

  function round2(n){
    return Math.round((Number(n)||0) * 100) / 100;
  }

  function parseAmount(raw){
    if(raw == null) return NaN;
    const s = String(raw).trim().replace(/\s/g,"").replace(",",".");
    const x = Number(s);
    return Number.isFinite(x) ? round2(x) : NaN;
  }

  function lastDayOfMonth(ym){
    const [y,m] = ym.split("-").map(Number);
    return new Date(y, m, 0).getDate();
  }

  function safeRecurringDay(day, ym){
    const d = clamp(Number(day||1), 1, 31);
    const max = lastDayOfMonth(ym);
    if(d > max) return 28;
    return d;
  }

  function ensureDataShape(obj){
    const merged = JSON.parse(JSON.stringify(DEFAULT_DATA));
    try{
      if(!obj || typeof obj !== "object") return merged;
      merged.meta = {...merged.meta, ...(obj.meta||{})};
      merged.settings = {...merged.settings, ...(obj.settings||{})};
      merged.settings.balancesInitial = {...merged.settings.balancesInitial, ...((obj.settings||{}).balancesInitial||{})};
      merged.settings.card = {...merged.settings.card, ...((obj.settings||{}).card||{})};
      merged.settings.friction = {...merged.settings.friction, ...((obj.settings||{}).friction||{})};

      merged.categories = Array.isArray(obj.categories) ? obj.categories.slice() : merged.categories;
      merged.methods = Array.isArray(obj.methods) ? obj.methods.slice() : merged.methods;
      merged.recurring = Array.isArray(obj.recurring) ? obj.recurring.slice() : merged.recurring;
      merged.transactions = Array.isArray(obj.transactions) ? obj.transactions.slice() : merged.transactions;

      merged.categories = merged.categories.filter(Boolean);
      merged.methods = merged.methods.filter(Boolean);
      if(!merged.categories.includes("Otros")) merged.categories.push("Otros");
      if(!merged.categories.includes("Tarjeta")) merged.categories.push("Tarjeta");
      if(!merged.methods.includes("Cuenta")) merged.methods.unshift("Cuenta");
      return merged;
    }catch(e){
      return merged;
    }
  }

  function sortByDateDesc(a,b){
    const da = (a.date||"");
    const db = (b.date||"");
    if(da < db) return 1;
    if(da > db) return -1;
    return (b.createdAt||0) - (a.createdAt||0);
  }

  function escapeHtml(s){
    return String(s).replace(/[&<>"']/g, (c) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  }

  function computeBalances(allTx){
    const ini = data.settings.balancesInitial;
    let cuenta = round2(ini.cuenta);
    let efectivo = round2(ini.efectivo);
    let ahorro = round2(ini.ahorro);
    let cardPending = 0;

    for(const t of allTx){
      const amt = Number(t.amount||0);
      if(t.type === "income"){
        if(t.method === "Efectivo") efectivo = round2(efectivo + amt);
        else cuenta = round2(cuenta + amt);
      }else if(t.type === "expense"){
        if(t.method === "Efectivo") efectivo = round2(efectivo - amt);
        else if(t.method === "Tarjeta") cardPending = round2(cardPending + amt);
        else cuenta = round2(cuenta - amt);
      }else if(t.type === "card_payment"){
        cuenta = round2(cuenta - amt);
        cardPending = round2(cardPending - amt);
      }else if(t.type === "saving_move"){
        ahorro = round2(ahorro + amt);
      }
    }

    const cardPendingClamped = round2(Math.max(0, cardPending));
    const disponible = round2(cuenta + efectivo - cardPendingClamped);
    const patrimonio = round2((cuenta + efectivo + ahorro) - cardPendingClamped);

    return { cuenta, efectivo, ahorro, cardPending, cardPendingClamped, disponible, patrimonio };
  }

  function computeMonthKPIs(ym){
    const tx = data.transactions.filter(t => monthKey(t.date) === ym);
    let income = 0, expense = 0, nonEss = 0;

    for(const t of tx){
      const amt = Number(t.amount||0);
      if(t.type === "income") income += amt;
      if(t.type === "expense") {
        expense += amt;
        if(t.essential === false) nonEss += amt;
      }
      if(t.type === "card_payment") expense += amt;
    }
    income = round2(income); expense = round2(expense); nonEss = round2(nonEss);
    return { income, expense, balance: round2(income - expense), nonEss };
  }

  function computeYearSummary(year){
    const months = [];
    for(let m=1;m<=12;m++){
      const mm = String(m).padStart(2,"0");
      const ym = `${year}-${mm}`;
      const k = computeMonthKPIs(ym);
      months.push({ym, ...k});
    }
    const totalIncome = round2(months.reduce((s,x)=>s+x.income,0));
    const totalExpense = round2(months.reduce((s,x)=>s+x.expense,0));
    const totalNonEss = round2(months.reduce((s,x)=>s+x.nonEss,0));
    const balance = round2(totalIncome - totalExpense);
    const avgExpense = round2(totalExpense / 12);
    return { months, totalIncome, totalExpense, totalNonEss, balance, avgExpense };
  }

  let toastTimer = null;
  function toast(msg){
    const el = $("#toast");
    if(!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
  }

  function openDialog(id){
    const dlg = $(id);
    if(!dlg) return;
    if(typeof dlg.showModal === "function") dlg.showModal();
    else dlg.setAttribute("open","open");
  }
  function closeDialog(id){
    const dlg = $(id);
    if(!dlg) return;
    if(typeof dlg.close === "function") dlg.close();
    else dlg.removeAttribute("open");
  }

  function setView(name){
    currentView = name;
    $$(".view").forEach(v => v.hidden = v.dataset.view !== name);
    $$(".tab").forEach(b => b.classList.toggle("tab--active", b.dataset.nav === name));
    $("#content").focus();
    renderAll();
  }

  function fillMonthSelect(){
    const sel = $("#monthSelect");
    const now = new Date();
    const months = [];
    const start = new Date(now.getFullYear(), now.getMonth()-18, 1);
    for(let i=0;i<36;i++){
      const d = new Date(start.getFullYear(), start.getMonth()+i, 1);
      const ym = `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;
      months.push(ym);
    }
    sel.innerHTML = months.map(ym => {
      const [y,m] = ym.split("-");
      return `<option value="${ym}">${m}/${y}</option>`;
    }).join("");

    if(!currentMonth){
      currentMonth = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
    }
    sel.value = currentMonth;
  }

  function fillCategorySelects(){
    const opts = data.categories.map(c => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join("");
    $("#txCategory").innerHTML = opts;
    $("#recCategory").innerHTML = opts;
    $("#fCategory").innerHTML = `<option value="all" selected>Categoría: todas</option>` + opts;
  }

  function fillMethodSelects(){
    const opts = data.methods.map(m => `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`).join("");
    $("#txMethod").innerHTML = opts;
    $("#recMethod").innerHTML = opts;
    $("#fMethod").innerHTML = `<option value="all" selected>Método: todos</option>` + opts;
  }

  function renderPwaState(){
    const el = $("#pwaState");
    const isHttps = location.protocol === "https:";
    const isFile = location.protocol === "file:";
    const sw = "serviceWorker" in navigator;

    let txt = "Modo local";
    if(isFile) txt = "Local (sin SW)";
    else if(isHttps && sw) txt = "PWA lista";
    else if(sw) txt = "Web (SW posible)";
    el.textContent = txt;
  }

  function drawMonthlyChart(kpis, cardUsage, cardLimit){
    const c = $("#chartMonthly");
    if(!c) return;
    const ctx = c.getContext("2d");
    const w = c.width, h = c.height;
    ctx.clearRect(0,0,w,h);

    ctx.fillStyle = "rgba(255,255,255,0.02)";
    roundRect(ctx, 0, 0, w, h, 18, true, false);

    const pad = 44;
    const baseY = h - pad;
    const maxV = Math.max(1, kpis.income, kpis.expense, kpis.nonEss, cardUsage);
    const scale = (h - pad*2) / maxV;

    ctx.strokeStyle = "rgba(255,255,255,0.10)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad, baseY);
    ctx.lineTo(w-pad, baseY);
    ctx.stroke();

    const items = [
      {label:"Ingresos", value:kpis.income, tint:"good"},
      {label:"Gastos", value:kpis.expense, tint:"warn"},
      {label:"No esc.", value:kpis.nonEss, tint:"bad"},
      {label:"Tarjeta", value:cardUsage, tint:"blue"},
    ];

    const barW = 64;
    const gap = 34;
    const startX = pad + 10;
    const colors = {
      good: "rgba(41,211,155,0.95)",
      warn: "rgba(255,190,85,0.92)",
      bad: "rgba(255,91,107,0.92)",
      blue:"rgba(25,191,255,0.92)"
    };

    ctx.font = "12px system-ui, -apple-system, Segoe UI, Roboto";
    items.forEach((it, i) => {
      const x = startX + i*(barW+gap);
      const barH = Math.max(2, it.value * scale);
      const y = baseY - barH;

      ctx.fillStyle = colors[it.tint];
      roundRect(ctx, x, y, barW, barH, 14, true, false);

      ctx.fillStyle = "rgba(245,250,255,0.64)";
      ctx.fillText(it.label, x, baseY + 18);
      ctx.fillStyle = "rgba(245,250,255,0.80)";
      ctx.fillText(shortEUR(it.value), x, baseY + 34);
    });

    if(cardLimit > 0){
      const yLim = baseY - (cardLimit * scale);
      ctx.strokeStyle = "rgba(25,191,255,0.22)";
      ctx.setLineDash([6,6]);
      ctx.beginPath();
      ctx.moveTo(pad, yLim);
      ctx.lineTo(w-pad, yLim);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = "rgba(25,191,255,0.70)";
      ctx.fillText(`Límite tarjeta (${shortEUR(cardLimit)})`, pad, Math.max(14, yLim-10));
    }
  }

  function shortEUR(v){
    const n = Number(v||0);
    if(n >= 1000) return (Math.round(n/10)/100).toLocaleString("es-ES") + "k €";
    return formatEUR(n).replace(",00","").replace(".00","");
  }

  function roundRect(ctx, x, y, w, h, r, fill, stroke){
    const radius = Math.min(r, w/2, h/2);
    ctx.beginPath();
    ctx.moveTo(x+radius, y);
    ctx.arcTo(x+w, y, x+w, y+h, radius);
    ctx.arcTo(x+w, y+h, x, y+h, radius);
    ctx.arcTo(x, y+h, x, y, radius);
    ctx.arcTo(x, y, x+w, y, radius);
    ctx.closePath();
    if(fill) ctx.fill();
    if(stroke) ctx.stroke();
  }

  function renderDashboard(){
    fillMonthSelect();
    const balances = computeBalances(data.transactions);
    const k = computeMonthKPIs(currentMonth);

    $("#kpiIncome").textContent = formatEUR(k.income);
    $("#kpiExpense").textContent = formatEUR(k.expense);

    const balEl = $("#kpiBalance");
    balEl.textContent = formatEUR(k.balance);
    balEl.style.color = k.balance < 0 ? "rgba(255,91,107,0.95)" : "rgba(41,211,155,0.95)";

    $("#kpiNonEss").textContent = formatEUR(k.nonEss);
    $("#kpiNonEssCap").textContent = `Techo: ${formatEUR(data.settings.nonEssentialCap)}`;

    const cap = Math.max(1, Number(data.settings.nonEssentialCap||1));
    const nonPct = clamp((k.nonEss / cap) * 100, 0, 140);
    $("#meterNonEss").style.width = `${nonPct}%`;

    $("#balCuenta").textContent = formatEUR(balances.cuenta);
    $("#balEfectivo").textContent = formatEUR(balances.efectivo);
    $("#balTarjetaPendiente").textContent = formatEUR(balances.cardPendingClamped);
    $("#balDisponible").textContent = formatEUR(balances.disponible);
    $("#balPatrimonio").textContent = formatEUR(balances.patrimonio);

    const limit = Math.max(1, Number(data.settings.card.limit || 1));
    const usage = Math.max(0, Number(balances.cardPendingClamped||0));
    const pct = clamp((usage / limit) * 100, 0, 160);
    $("#meterCard").style.width = `${pct}%`;
    $("#cardUsage").textContent = formatEUR(usage);
    $("#cardMeta").textContent = `Límite: ${formatEUR(limit)} - Día de liquidación: ${data.settings.card.liquidationDay || 5}`;

    const alerts = [];
    if(k.nonEss > Number(data.settings.nonEssentialCap||0)){
      alerts.push(`Has superado el techo de no esenciales en ${formatEUR(k.nonEss - Number(data.settings.nonEssentialCap||0))}.`);
    }
    if(k.balance < 0){
      alerts.push(`Balance mensual negativo (${formatEUR(k.balance)}). Mira si falta un ingreso o si hay un pico de gasto.`);
    }
    if(usage > limit * 0.85 && usage <= limit){
      alerts.push(`Tarjeta alta: estás en el ${Math.round((usage/limit)*100)}% del límite.`);
    }
    if(usage > limit){
      alerts.push("Tarjeta por encima del límite. Revisa gastos recientes y valora liquidar una parte.");
    }
    if(balances.cardPending < 0){
      alerts.push("Ojo: has liquidado más de lo pendiente. He dejado el disponible sin tarjeta negativa, pero revisa el importe.");
    }

    const box = $("#alertsBox");
    if(alerts.length){
      box.hidden = false;
      box.classList.remove("notice--warn","notice--bad");
      if(usage > limit || k.balance < 0) box.classList.add("notice--bad");
      else box.classList.add("notice--warn");
      box.innerHTML = `<strong>Alertas útiles</strong><ul class="ul">${alerts.map(a=>`<li>${escapeHtml(a)}</li>`).join("")}</ul>`;
    }else{
      box.hidden = true;
      box.innerHTML = "";
    }

    renderPwaState();
    drawMonthlyChart(k, usage, limit);
  }

  function getFilters(){
    return {
      search: ($("#fSearch").value || "").trim(),
      category: $("#fCategory").value || "all",
      method: $("#fMethod").value || "all",
      essential: $("#fEssential").value || "all"
    };
  }

  function txCardHtml(t){
    const amt = Number(t.amount||0);
    let cls = "txItem__amount--out";
    if(t.type === "income") cls = "txItem__amount--in";
    if(t.type === "card_payment") cls = "txItem__amount--pay";

    const sign = (t.type === "income") ? "+" : "-";
    const typeLabel = (t.type === "income") ? "Ingreso" : (t.type === "card_payment" ? "Liquidación" : "Gasto");
    const ess = (t.type === "expense") ? (t.essential ? "Esencial":"No esencial") : "—";
    const tags = [
      `${typeLabel}`,
      t.category || "—",
      t.method || "—",
      (t.type === "expense") ? ess : null
    ].filter(Boolean);

    const dateTxt = (t.date||"").split("-").reverse().join("/");

    return `
      <div class="txItem">
        <div class="txItem__left">
          <div class="txItem__title" title="${escapeHtml(t.concept||"")}">${escapeHtml(t.concept||"(sin concepto)")}</div>
          <div class="txItem__meta">
            <span class="tag">${escapeHtml(dateTxt)}</span>
            ${tags.map(x=>`<span class="tag">${escapeHtml(x)}</span>`).join("")}
            ${t.note ? `<span class="tag">Nota</span>` : ""}
          </div>
        </div>

        <div class="txItem__right">
          <div class="txItem__amount ${cls}">${sign} ${formatEUR(amt)}</div>
          <div class="txItem__actions">
            <button class="iconBtn js-dupTx" data-id="${t.id}" type="button" title="Duplicar" aria-label="Duplicar">
              <svg viewBox="0 0 24 24" width="18" height="18"><path d="M8 8h11v11H8z" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M5 16H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h11a1 1 0 0 1 1 1v1" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>
            </button>
            <button class="iconBtn js-editTx" data-id="${t.id}" type="button" title="Editar" aria-label="Editar">
              <svg viewBox="0 0 24 24" width="18" height="18"><path d="M4 20h4l10.5-10.5a1.4 1.4 0 0 0 0-2L16.5 5a1.4 1.4 0 0 0-2 0L4 15.5V20Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="M13.5 6.5 17.5 10.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>
            </button>
            <button class="iconBtn js-delTx" data-id="${t.id}" type="button" title="Borrar" aria-label="Borrar">
              <svg viewBox="0 0 24 24" width="18" height="18"><path d="M6 7h12M9 7V5h6v2m-7 3v9m4-9v9m4-9v9M7 7l1 14h8l1-14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
            </button>
          </div>
        </div>
      </div>
    `;
  }

  function renderMovements(){
    fillCategorySelects();
    fillMethodSelects();

    const d = $("#txDate");
    if(!d.value) d.value = todayISO();

    const tType = $("#txType").value;
    const methodSel = $("#txMethod");
    const essentialSel = $("#txEssential");

    if(tType === "card_payment"){
      if(data.methods.includes("Cuenta")) methodSel.value = "Cuenta";
      methodSel.disabled = true;
      essentialSel.value = "yes";
      essentialSel.disabled = true;
    }else{
      methodSel.disabled = false;
      essentialSel.disabled = (tType === "income");
      if(tType === "income") essentialSel.value = "yes";
    }

    const f = getFilters();
    const ym = currentMonth;
    let list = data.transactions
      .filter(t => monthKey(t.date) === ym)
      .slice()
      .sort(sortByDateDesc);

    if(f.search){
      const s = f.search.toLowerCase();
      list = list.filter(t => (t.concept||"").toLowerCase().includes(s) || (t.note||"").toLowerCase().includes(s));
    }
    if(f.category !== "all") list = list.filter(t => t.category === f.category);
    if(f.method !== "all") list = list.filter(t => t.method === f.method);
    if(f.essential !== "all"){
      list = list.filter(t => t.type === "expense" && (t.essential ? "yes":"no") === f.essential);
    }

    const wrap = $("#txList");
    if(!list.length){
      wrap.innerHTML = `<div class="notice notice--soft">No hay movimientos para este mes con estos filtros.</div>`;
      return;
    }

    wrap.innerHTML = list.map(t => txCardHtml(t)).join("");
    $$(".js-editTx", wrap).forEach(b => b.addEventListener("click", () => openTxEdit(b.dataset.id)));
    $$(".js-delTx", wrap).forEach(b => b.addEventListener("click", () => deleteTx(b.dataset.id)));
    $$(".js-dupTx", wrap).forEach(b => b.addEventListener("click", () => duplicateTx(b.dataset.id)));
  }

  async function addTxFromForm(){
    const type = $("#txType").value;
    const date = $("#txDate").value;
    const amount = parseAmount($("#txAmount").value);
    const concept = ($("#txConcept").value || "").trim();
    const category = $("#txCategory").value || "Otros";
    let method = $("#txMethod").value || "Cuenta";
    const essential = ($("#txEssential").value === "yes");
    const note = ($("#txNote").value || "").trim();

    if(!date){ toast("Falta la fecha."); return; }
    if(!concept){ toast("El concepto es obligatorio."); return; }
    if(!Number.isFinite(amount) || amount <= 0){ toast("Importe inválido."); return; }

    const tx = {
      id: uid(),
      type,
      date,
      amount: round2(amount),
      concept,
      category,
      method,
      essential: (type === "expense") ? essential : true,
      note: note || "",
      createdAt: Date.now()
    };

    if(type === "card_payment"){
      tx.category = "Tarjeta";
      tx.method = "Cuenta";
      tx.essential = true;
    }

    if(type === "expense" && tx.essential === false && data.settings.friction.enabled){
      const ok = await frictionConfirm(data.settings.friction.seconds || 12);
      if(!ok){ toast("Cancelado."); return; }
    }

    data.transactions.push(tx);
    await persist();
    toast("Guardado.");
    resetTxFormKeepDate();
    renderAll();
  }

  function resetTxFormKeepDate(){
    const keep = $("#txDate").value;
    $("#txAmount").value = "";
    $("#txConcept").value = "";
    $("#txNote").value = "";
    $("#txType").value = "expense";
    $("#txEssential").value = "no";
    $("#txMethod").disabled = false;
    $("#txEssential").disabled = false;
    $("#txDate").value = keep || todayISO();
  }

  async function deleteTx(id){
    const t = data.transactions.find(x => x.id === id);
    if(!t) return;
    const ok = confirm(`¿Borrar "${t.concept}" (${formatEUR(t.amount)})?`);
    if(!ok) return;
    data.transactions = data.transactions.filter(x => x.id !== id);
    await persist();
    toast("Borrado.");
    renderAll();
  }

  async function duplicateTx(id){
    const t = data.transactions.find(x => x.id === id);
    if(!t) return;
    data.transactions.push({...t, id: uid(), createdAt: Date.now()});
    await persist();
    toast("Duplicado.");
    renderAll();
  }

  function openTxEdit(id){
    const t = data.transactions.find(x => x.id === id);
    if(!t) return;
    txEditId = id;

    const isExpense = t.type === "expense";
    const isIncome = t.type === "income";
    const isPay = t.type === "card_payment";

    const catOpts = data.categories.map(c => `<option value="${escapeHtml(c)}" ${t.category===c?"selected":""}>${escapeHtml(c)}</option>`).join("");
    const metOpts = data.methods.map(m => `<option value="${escapeHtml(m)}" ${t.method===m?"selected":""}>${escapeHtml(m)}</option>`).join("");

    $("#txEditBody").innerHTML = `
      <div class="form__grid">
        <div class="field">
          <label class="label">Tipo</label>
          <select class="input input--select" id="eType">
            <option value="expense" ${isExpense?"selected":""}>Gasto</option>
            <option value="income" ${isIncome?"selected":""}>Ingreso</option>
            <option value="card_payment" ${isPay?"selected":""}>Pago de tarjeta / Liquidación</option>
          </select>
        </div>

        <div class="field">
          <label class="label">Fecha</label>
          <input class="input" id="eDate" type="date" value="${escapeHtml(t.date)}" required />
        </div>

        <div class="field">
          <label class="label">Importe</label>
          <input class="input" id="eAmount" inputmode="decimal" value="${escapeHtml(String(t.amount))}" required />
        </div>

        <div class="field field--wide">
          <label class="label">Concepto</label>
          <input class="input" id="eConcept" value="${escapeHtml(t.concept||"")}" required />
        </div>

        <div class="field">
          <label class="label">Categoría</label>
          <select class="input input--select" id="eCategory">${catOpts}</select>
        </div>

        <div class="field">
          <label class="label">Método</label>
          <select class="input input--select" id="eMethod">${metOpts}</select>
        </div>

        <div class="field">
          <label class="label">Esencial</label>
          <select class="input input--select" id="eEssential" ${isExpense ? "" : "disabled"}>
            <option value="yes" ${t.essential ? "selected":""}>Sí</option>
            <option value="no" ${!t.essential ? "selected":""}>No</option>
          </select>
        </div>

        <div class="field field--wide">
          <label class="label">Nota</label>
          <input class="input" id="eNote" value="${escapeHtml(t.note||"")}" />
        </div>
      </div>
      <div class="notice notice--soft" style="margin-top:12px">
        Tip: "Pago de tarjeta" siempre mueve Cuenta y reduce Pendiente tarjeta.
      </div>
    `;

    const eType = $("#eType");
    eType.addEventListener("change", () => {
      const val = eType.value;
      const eMethod = $("#eMethod");
      const eEss = $("#eEssential");
      if(val === "card_payment"){
        eMethod.value = data.methods.includes("Cuenta") ? "Cuenta" : eMethod.value;
        eMethod.disabled = true;
        eEss.value = "yes";
        eEss.disabled = true;
      }else if(val === "income"){
        eMethod.disabled = false;
        eEss.value = "yes";
        eEss.disabled = true;
      }else{
        eMethod.disabled = false;
        eEss.disabled = false;
      }
    });
    eType.dispatchEvent(new Event("change"));

    openDialog("#dlgTxEdit");
  }

  async function saveTxEdit(){
    if(!txEditId) return;
    const t = data.transactions.find(x => x.id === txEditId);
    if(!t) return;

    const type = $("#eType").value;
    const date = $("#eDate").value;
    const amount = parseAmount($("#eAmount").value);
    const concept = ($("#eConcept").value || "").trim();
    const category = $("#eCategory").value || "Otros";
    const method = $("#eMethod").value || "Cuenta";
    const essential = ($("#eEssential").value === "yes");
    const note = ($("#eNote").value || "").trim();

    if(!date || !concept || !Number.isFinite(amount) || amount <= 0){
      toast("Revisa fecha, concepto e importe.");
      return;
    }

    t.type = type;
    t.date = date;
    t.amount = round2(amount);
    t.concept = concept;
    t.category = category;
    t.method = method;
    t.essential = (type === "expense") ? essential : true;
    t.note = note;

    if(type === "card_payment"){
      t.category = "Tarjeta";
      t.method = "Cuenta";
      t.essential = true;
    }

    await persist();
    toast("Actualizado.");
    closeDialog("#dlgTxEdit");
    renderAll();
  }

  function frictionConfirm(seconds){
    return new Promise((resolve) => {
      const dlg = $("#dlgFriction");
      const cd = $("#frictionCountdown");
      const slider = $("#frictionSlider");
      const btn = $("#btnFrictionOk");

      slider.value = 0;
      btn.disabled = true;

      let left = clamp(Number(seconds||12), 5, 20);
      cd.textContent = left + "s";

      const tick = () => {
        left -= 1;
        cd.textContent = left + "s";
        if(left <= 0){
          cd.textContent = "Ok";
          btn.disabled = Number(slider.value) < 95;
          return;
        }
        setTimeout(tick, 1000);
      };

      slider.oninput = () => {
        if(left <= 0 && Number(slider.value) >= 95) btn.disabled = false;
        else btn.disabled = true;
      };

      openDialog("#dlgFriction");
      setTimeout(tick, 1000);

      dlg.addEventListener("close", function handler(){
        dlg.removeEventListener("close", handler);
        resolve(dlg.returnValue === "ok");
      }, {once:true});
    });
  }

  function recurringHtml(r){
    const badgeOn = r.active ? `<span class="badge badge--on">Activo</span>` : `<span class="badge badge--off">Pausado</span>`;
    const badgeLock = r.locked ? `<span class="badge badge--lock">Bloqueado</span>` : "";
    const type = (r.type === "income") ? "Ingreso" : "Gasto";
    const ess = (r.type === "expense") ? (r.essential ? "Esencial":"No esencial") : "—";
    const meta = [
      `${type}`,
      `Día ${r.day}`,
      r.category || "—",
      r.method || "—",
      (r.type === "expense") ? ess : null
    ].filter(Boolean).map(x => `<span class="tag">${escapeHtml(x)}</span>`).join("");

    return `
      <div class="recItem">
        <div class="recItem__left">
          <div class="recItem__title">${escapeHtml(r.name||"Recurrente")}</div>
          <div class="recItem__meta">
            <span class="tag">${formatEUR(r.amount)}</span>
            ${meta}
          </div>
        </div>
        <div class="recItem__right">
          ${badgeOn}
          ${badgeLock}
          <button class="btn btn--small btn--ghost js-recToggle" data-id="${r.id}" type="button">${r.active ? "Pausar" : "Activar"}</button>
          <button class="btn btn--small btn--ghost js-recEdit" data-id="${r.id}" type="button">Editar</button>
          <button class="btn btn--small btn--ghost js-recDel" data-id="${r.id}" type="button">Borrar</button>
        </div>
      </div>
    `;
  }

  function renderRecurring(){
    fillCategorySelects();
    fillMethodSelects();

    const wrap = $("#recList");
    if(!data.recurring.length){
      wrap.innerHTML = `<div class="notice notice--soft">Aún no tienes recurrentes. Añade suscripciones o fijos y aplícalos cada mes.</div>`;
      return;
    }

    const list = data.recurring.slice().sort((a,b) => (a.name||"").localeCompare(b.name||"", "es"));
    wrap.innerHTML = list.map(r => recurringHtml(r)).join("");

    $$(".js-recEdit", wrap).forEach(b => b.addEventListener("click", () => openRecurringEdit(b.dataset.id)));
    $$(".js-recDel", wrap).forEach(b => b.addEventListener("click", () => deleteRecurring(b.dataset.id)));
    $$(".js-recToggle", wrap).forEach(b => b.addEventListener("click", () => toggleRecurring(b.dataset.id)));
  }

  function openRecurringEdit(id){
    const r = id ? data.recurring.find(x => x.id === id) : null;
    recEditId = id || null;

    $("#recTitle").textContent = r ? "Editar recurrente" : "Nuevo recurrente";
    $("#recName").value = r ? r.name : "";
    $("#recType").value = r ? r.type : "expense";
    $("#recAmount").value = r ? String(r.amount) : "";
    $("#recDay").value = r ? String(r.day || 1) : "1";
    $("#recCategory").value = r ? r.category : (data.categories[0] || "Otros");
    $("#recMethod").value = r ? r.method : (data.methods[0] || "Cuenta");
    $("#recEssential").value = r ? (r.essential ? "yes":"no") : "yes";
    $("#recActive").checked = r ? !!r.active : true;
    $("#recLocked").checked = r ? !!r.locked : false;

    openDialog("#dlgEditRecurring");
  }

  async function saveRecurring(){
    const name = ($("#recName").value || "").trim();
    const type = $("#recType").value;
    const amount = parseAmount($("#recAmount").value);
    const day = clamp(parseInt($("#recDay").value || "1", 10), 1, 31);
    const category = $("#recCategory").value || "Otros";
    const method = $("#recMethod").value || "Cuenta";
    const essential = ($("#recEssential").value === "yes");
    const active = $("#recActive").checked;
    const locked = $("#recLocked").checked;

    if(!name){ toast("Pon un nombre."); return; }
    if(!Number.isFinite(amount) || amount <= 0){ toast("Importe inválido."); return; }

    if(recEditId){
      const r = data.recurring.find(x => x.id === recEditId);
      if(!r) return;
      r.name = name;
      r.type = type;
      r.amount = round2(amount);
      r.day = day;
      r.category = category;
      r.method = method;
      r.essential = (type === "expense") ? essential : true;
      r.active = active;
      r.locked = locked;
    }else{
      data.recurring.push({
        id: uid(),
        name,
        type,
        amount: round2(amount),
        day,
        category,
        method,
        essential: (type === "expense") ? essential : true,
        active,
        locked,
        createdAt: Date.now()
      });
    }

    await persist();
    toast("Recurrente guardado.");
    closeDialog("#dlgEditRecurring");
    renderAll();
  }

  async function deleteRecurring(id){
    const r = data.recurring.find(x => x.id === id);
    if(!r) return;
    if(r.locked){ toast("Está bloqueado. Desactiva 'Bloqueado' para borrarlo."); return; }
    const ok = confirm(`¿Borrar recurrente "${r.name}"?`);
    if(!ok) return;
    data.recurring = data.recurring.filter(x => x.id !== id);
    await persist();
    toast("Borrado.");
    renderAll();
  }

  async function toggleRecurring(id){
    const r = data.recurring.find(x => x.id === id);
    if(!r) return;
    if(r.locked && r.active){ toast("Está bloqueado. No puedo pausarlo."); return; }
    r.active = !r.active;
    await persist();
    renderAll();
  }

  async function pauseAllRecurring(){
    let changed = 0;
    for(const r of data.recurring){
      if(r.locked) continue;
      if(r.active){ r.active = false; changed += 1; }
    }
    await persist();
    toast(changed ? `Pausados: ${changed}.` : "Nada que pausar.");
    renderAll();
  }

  async function applyRecurringToMonth(ym){
    const actives = data.recurring.filter(r => r.active);
    if(!actives.length){ toast("No hay recurrentes activos."); return; }

    let added = 0;
    for(const r of actives){
      const exists = data.transactions.some(t => t.recurringId === r.id && t.recurringMonth === ym);
      if(exists) continue;

      const day = safeRecurringDay(r.day, ym);
      const date = `${ym}-${String(day).padStart(2,"0")}`;

      data.transactions.push({
        id: uid(),
        type: r.type,
        date,
        amount: round2(r.amount),
        concept: r.name,
        category: r.category,
        method: r.method,
        essential: (r.type === "expense") ? !!r.essential : true,
        note: "Recurrente",
        recurringId: r.id,
        recurringMonth: ym,
        createdAt: Date.now()
      });
      added += 1;
    }

    if(added){ await persist(); toast(`Recurrentes aplicados: ${added}.`); }
    else toast("Ya estaban aplicados (sin duplicados).");
    renderAll();
  }

  function prettyMonth(ym){
    const [y,m] = ym.split("-").map(Number);
    const names = ["Ene","Feb","Mar","Abr","May","Jun","Jul","Ago","Sep","Oct","Nov","Dic"];
    return `${names[m-1]} ${y}`;
  }

  function addMonths(ym, add){
    const [y,m] = ym.split("-").map(Number);
    const d = new Date(y, m-1 + add, 1);
    return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;
  }

  function renderPlan(){
    const start = $("#planStart").value || currentMonth;
    const months = parseInt($("#planMonths").value, 10) || 12;
    const totalMonthly = parseAmount($("#planMonthly").value || data.settings.planMonthly || "150");
    const aporte = Number.isFinite(totalMonthly) && totalMonthly > 0 ? round2(totalMonthly) : 150;
    data.settings.planMonthly = aporte;

    const essBase = Number(data.settings.essentialBase || 0);
    const mini = Number(data.settings.goalsMini || 300);
    const targetEmergency = round2(essBase * 4);

    let miniLeft = mini;
    let emerLeft = targetEmergency;

    const rows = [];
    let ym = start;

    for(let i=0;i<months;i++){
      let toMini = 0, toEmer = 0;
      if(miniLeft > 0){
        toMini = Math.min(aporte, miniLeft);
        miniLeft = round2(miniLeft - toMini);
        toEmer = round2(aporte - toMini);
        emerLeft = round2(emerLeft - toEmer);
      }else{
        toEmer = Math.min(aporte, emerLeft);
        emerLeft = round2(emerLeft - toEmer);
      }

      rows.push({ym, label: prettyMonth(ym), toMini, toEmer});
      ym = addMonths(ym, 1);
    }

    const head = `
      <div class="planRow planHead">
        <div class="planRow__m">Mes</div>
        <div class="planRow__a">Mini-colchón</div>
        <div class="planRow__b">Emergencia (4 meses)</div>
      </div>
    `;
    const body = rows.map(r => `
      <div class="planRow">
        <div class="planRow__m">${escapeHtml(r.label)}</div>
        <div class="planRow__a">${formatEUR(r.toMini)}</div>
        <div class="planRow__b">${formatEUR(r.toEmer)}</div>
      </div>
    `).join("");

    $("#planTable").innerHTML = head + body;
  }

  function renderPlanTips(){
    const tips = [];
    const k = computeMonthKPIs(currentMonth);
    const balances = computeBalances(data.transactions);
    const limit = Number(data.settings.card.limit || 0);

    if(data.transactions.filter(t => monthKey(t.date) === currentMonth).length === 0){
      tips.push(`Mes vacío: puedes meter tu ingreso base (${formatEUR(data.settings.incomeBase)}) con un toque: crea un "Ingreso".`);
    }
    if(k.nonEss > Number(data.settings.nonEssentialCap||0)){
      const diff = round2(k.nonEss - Number(data.settings.nonEssentialCap||0));
      tips.push(`Te has pasado en no esenciales. Idea rápida: esta semana recorta ${formatEUR(diff)} repartido en 3-4 días.`);
    }
    if(limit > 0 && balances.cardPendingClamped > limit * 0.75){
      const sug = round2(Math.max(0, balances.cardPendingClamped - limit * 0.60));
      tips.push(`Tarjeta subiendo: si puedes, liquida ${formatEUR(sug)} para volver a zona cómoda (60%).`);
    }
    if(k.balance < 0){
      tips.push("Balance negativo: revisa si falta un ingreso o si hay un gasto grande puntal.");
    }

    const box = $("#planTips");
    if(tips.length){
      box.hidden = false;
      box.innerHTML = `<strong>Consejos accionables</strong><ul class="ul">${tips.map(t=>`<li>${escapeHtml(t)}</li>`).join("")}</ul>`;
    }else{
      box.hidden = true;
      box.innerHTML = "";
    }
  }

  function renderGoals(){
    const balances = computeBalances(data.transactions);
    const s = data.settings;
    const mini = Number(s.goalsMini || 300);
    const cashRec = Number(s.goalsCash || 80);
    const essBase = Number(s.essentialBase || 0);

    const e3 = round2(essBase * 3);
    const e4 = round2(essBase * 4);
    const e6 = round2(essBase * 6);

    const saved = round2(balances.ahorro);

    const goals = [
      {name:"Mini-colchón", target: mini, current: saved, foot:`Te faltan ${formatEUR(Math.max(0, mini - saved))}.`},
      {name:"Fondo emergencia (3 meses)", target: e3, current: saved, foot:`Objetivo: ${formatEUR(e3)}.`},
      {name:"Fondo emergencia (4 meses)", target: e4, current: saved, foot:`Objetivo: ${formatEUR(e4)}.`},
      {name:"Fondo emergencia (6 meses)", target: e6, current: saved, foot:`Objetivo: ${formatEUR(e6)}.`},
      {name:"Efectivo recomendado", target: cashRec, current: balances.efectivo, foot:`Te faltan ${formatEUR(Math.max(0, cashRec - balances.efectivo))}.`}
    ];

    $("#goalsBox").innerHTML = goals.map(g => {
      const pct = g.target > 0 ? clamp((g.current / g.target) * 100, 0, 140) : 0;
      return `
        <div class="goal">
          <div class="goal__top">
            <div class="goal__name">${escapeHtml(g.name)}</div>
            <div class="goal__vals">${formatEUR(g.current)} / ${formatEUR(g.target)}</div>
          </div>
          <div class="meter goal__bar"><div class="meter__bar" style="width:${pct}%"></div></div>
          <div class="goal__foot">${escapeHtml(g.foot)}</div>
        </div>
      `;
    }).join("");

    renderPlan();
    renderPlanTips();
  }

  function renderChips(){
    const catWrap = $("#catChips");
    catWrap.innerHTML = data.categories.map(c => `
      <span class="chip">
        <span class="chip__name">${escapeHtml(c)}</span>
        <button class="chip__btn js-catRen" data-name="${escapeHtml(c)}" type="button" title="Renombrar">R</button>
        <button class="chip__btn js-catDel" data-name="${escapeHtml(c)}" type="button" title="Eliminar">X</button>
      </span>
    `).join("");

    const payWrap = $("#payChips");
    payWrap.innerHTML = data.methods.map(m => `
      <span class="chip">
        <span class="chip__name">${escapeHtml(m)}</span>
        <button class="chip__btn js-payRen" data-name="${escapeHtml(m)}" type="button" title="Renombrar">R</button>
        <button class="chip__btn js-payDel" data-name="${escapeHtml(m)}" type="button" title="Eliminar">X</button>
      </span>
    `).join("");

    $$(".js-catRen").forEach(b => b.addEventListener("click", () => renameCategory(b.dataset.name)));
    $$(".js-catDel").forEach(b => b.addEventListener("click", () => deleteCategory(b.dataset.name)));
    $$(".js-payRen").forEach(b => b.addEventListener("click", () => renameMethod(b.dataset.name)));
    $$(".js-payDel").forEach(b => b.addEventListener("click", () => deleteMethod(b.dataset.name)));
  }

  function renderTips(){
    const k = computeMonthKPIs(currentMonth);
    const balances = computeBalances(data.transactions);
    const limit = Number(data.settings.card.limit || 0);
    const tips = [];

    tips.push("Regla rápida: si no esenciales suben, baja el siguiente gasto impulsivo 48h.");
    if(k.nonEss > Number(data.settings.nonEssentialCap||0)){
      tips.push(`No esenciales por encima del techo. Mini-tope semanal sugerido: ${formatEUR(round2(Number(data.settings.nonEssentialCap||0)/4))}.`);
    }else{
      tips.push(`No esenciales bajo control. Tu techo actual es ${formatEUR(data.settings.nonEssentialCap)}.`);
    }

    if(k.balance < 0) tips.push("Balance negativo. Revisa si falta registrar una liquidación de tarjeta.");
    else tips.push("Balance ok. Si quieres apretar, sube el aporte mensual del plan aunque sea 10-20 €.");

    if(limit > 0 && balances.cardPendingClamped > limit * 0.8){
      tips.push("Tarjeta cerca del límite. Acción concreta: liquidación parcial + semana sin caprichos.");
    }
    if(balances.disponible < 0){
      tips.push("Disponible real en negativo. Prioriza pagar tarjeta y recortar no esenciales hasta salir a positivo.");
    }

    $("#tipsList").innerHTML = tips.map(t => `<div class="notice notice--soft">${escapeHtml(t)}</div>`).join("");
  }

  function renderSettings(){
    const s = data.settings;

    $("#setNonEssCap").value = String(s.nonEssentialCap ?? 200);
    $("#setEssBase").value = String(s.essentialBase ?? 900);
    $("#setIncomeBase").value = String(s.incomeBase ?? 1200);

    $("#setCuenta").value = String(s.balancesInitial.cuenta ?? 0);
    $("#setEfectivo").value = String(s.balancesInitial.efectivo ?? 0);
    $("#setAhorro").value = String(s.balancesInitial.ahorro ?? 0);

    $("#setCardLimit").value = String(s.card.limit ?? 600);
    $("#setCardDay").value = String(s.card.liquidationDay ?? 5);

    $("#setFrictionOn").checked = !!s.friction.enabled;
    $("#setFrictionSec").value = String(s.friction.seconds ?? 12);

    $("#ruleOfMonth").value = s.ruleOfMonth || "";

    renderChips();
    renderTips();
  }

  async function saveSettings(){
    const s = data.settings;

    const nonEss = parseAmount($("#setNonEssCap").value);
    const essBase = parseAmount($("#setEssBase").value);
    const incomeBase = parseAmount($("#setIncomeBase").value);

    const cuenta = parseAmount($("#setCuenta").value);
    const efectivo = parseAmount($("#setEfectivo").value);
    const ahorro = parseAmount($("#setAhorro").value);

    const cardLimit = parseAmount($("#setCardLimit").value);
    const cardDay = clamp(parseInt($("#setCardDay").value||"5",10), 1, 31);

    const frOn = $("#setFrictionOn").checked;
    const frSec = clamp(parseInt($("#setFrictionSec").value||"12",10), 5, 20);

    if(!Number.isFinite(nonEss) || nonEss < 0){ toast("Techo no esenciales inválido."); return; }
    if(!Number.isFinite(essBase) || essBase < 0){ toast("Esenciales base inválidos."); return; }
    if(!Number.isFinite(incomeBase) || incomeBase < 0){ toast("Ingreso base inválido."); return; }

    if(!Number.isFinite(cuenta)) { toast("Saldo Cuenta inválido."); return; }
    if(!Number.isFinite(efectivo)) { toast("Saldo Efectivo inválido."); return; }
    if(!Number.isFinite(ahorro)) { toast("Saldo Ahorro inválido."); return; }

    if(!Number.isFinite(cardLimit) || cardLimit <= 0){ toast("Límite tarjeta inválido."); return; }

    s.nonEssentialCap = round2(nonEss);
    s.essentialBase = round2(essBase);
    s.incomeBase = round2(incomeBase);

    s.balancesInitial.cuenta = round2(cuenta);
    s.balancesInitial.efectivo = round2(efectivo);
    s.balancesInitial.ahorro = round2(ahorro);

    s.card.limit = round2(cardLimit);
    s.card.liquidationDay = cardDay;

    s.friction.enabled = frOn;
    s.friction.seconds = frSec;

    s.ruleOfMonth = ($("#ruleOfMonth").value || "").trim();

    await persist();
    toast("Ajustes guardados.");
    renderAll();
  }

  async function addCategory(){
    const name = ($("#catNew").value || "").trim();
    if(!name){ toast("Escribe una categoría."); return; }
    if(data.categories.includes(name)){ toast("Ya existe."); return; }
    data.categories.push(name);
    $("#catNew").value = "";
    await persist();
    toast("Categoría añadida.");
    renderAll();
  }

  async function renameCategory(oldName){
    const nu = prompt(`Renombrar categoría: "${oldName}"`, oldName);
    if(nu == null) return;
    const name = nu.trim();
    if(!name){ toast("Nombre vacío."); return; }
    if(name !== oldName && data.categories.includes(name)){ toast("Ya existe."); return; }

    data.categories = data.categories.map(c => c === oldName ? name : c);
    for(const t of data.transactions){ if(t.category === oldName) t.category = name; }
    for(const r of data.recurring){ if(r.category === oldName) r.category = name; }

    await persist();
    toast("Categoría renombrada.");
    renderAll();
  }

  async function deleteCategory(name){
    if(data.categories.length <= 1){ toast("Deja al menos una."); return; }
    const ok = confirm(`¿Eliminar categoría "${name}"?\nLos movimientos pasarán a "Otros".`);
    if(!ok) return;

    data.categories = data.categories.filter(c => c !== name);
    for(const t of data.transactions){ if(t.category === name) t.category = "Otros"; }
    for(const r of data.recurring){ if(r.category === name) r.category = "Otros"; }
    if(!data.categories.includes("Otros")) data.categories.push("Otros");

    await persist();
    toast("Categoría eliminada.");
    renderAll();
  }

  async function addMethod(){
    const name = ($("#payNew").value || "").trim();
    if(!name){ toast("Escribe un método."); return; }
    if(data.methods.includes(name)){ toast("Ya existe."); return; }
    data.methods.push(name);
    $("#payNew").value = "";
    await persist();
    toast("Método añadido.");
    renderAll();
  }

  async function renameMethod(oldName){
    const nu = prompt(`Renombrar método: "${oldName}"`, oldName);
    if(nu == null) return;
    const name = nu.trim();
    if(!name){ toast("Nombre vacío."); return; }
    if(name !== oldName && data.methods.includes(name)){ toast("Ya existe."); return; }

    data.methods = data.methods.map(m => m === oldName ? name : m);
    for(const t of data.transactions){ if(t.method === oldName) t.method = name; }
    for(const r of data.recurring){ if(r.method === oldName) r.method = name; }

    await persist();
    toast("Método renombrado.");
    renderAll();
  }

  async function deleteMethod(name){
    const ok = confirm(`¿Eliminar método "${name}"?\nLos movimientos pasarán a "Cuenta".`);
    if(!ok) return;
    if(data.methods.length <= 1){ toast("Deja al menos uno."); return; }

    data.methods = data.methods.filter(m => m !== name);
    for(const t of data.transactions){ if(t.method === name) t.method = "Cuenta"; }
    for(const r of data.recurring){ if(r.method === name) r.method = "Cuenta"; }
    if(!data.methods.includes("Cuenta")) data.methods.unshift("Cuenta");

    await persist();
    toast("Método eliminado.");
    renderAll();
  }

  function openAnnual(){
    const year = Number(currentMonth.slice(0,4));
    const y = computeYearSummary(year);

    const rows = y.months.map(m => {
      const label = prettyMonth(m.ym);
      return `
        <div class="planRow">
          <div class="planRow__m">${escapeHtml(label)}</div>
          <div class="planRow__a">${formatEUR(m.income)} / ${formatEUR(m.expense)}</div>
          <div class="planRow__b">${formatEUR(m.balance)}</div>
        </div>
      `;
    }).join("");

    $("#annualBody").innerHTML = `
      <div class="notice notice--soft">
        <strong>${year}</strong><br>
        Ingresos: ${formatEUR(y.totalIncome)} - Gastos: ${formatEUR(y.totalExpense)} - Balance: ${formatEUR(y.balance)}<br>
        Media mensual de gastos: ${formatEUR(y.avgExpense)} - No esenciales del año: ${formatEUR(y.totalNonEss)}
      </div>
      <div class="planTable">
        <div class="planRow planHead">
          <div class="planRow__m">Mes</div>
          <div class="planRow__a">Ingresos / Gastos</div>
          <div class="planRow__b">Balance</div>
        </div>
        ${rows}
      </div>
    `;
    openDialog("#dlgAnnual");
  }

  async function exportJSON(){
    const blob = new Blob([JSON.stringify(data, null, 2)], {type:"application/json"});
    const a = document.createElement("a");
    const dt = new Date();
    const stamp = `${dt.getFullYear()}${String(dt.getMonth()+1).padStart(2,"0")}${String(dt.getDate()).padStart(2,"0")}`;
    a.href = URL.createObjectURL(blob);
    a.download = `finanzas-raul-backup-${stamp}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast("Exportado.");
  }

  function requestImport(){ $("#fileImport").click(); }

  async function handleImportFile(file){
    try{
      const txt = await file.text();
      const obj = JSON.parse(txt);
      data = ensureDataShape(obj);
      await persist();
      toast("Importado.");
      renderAll();
      setView("dashboard");
    }catch(e){
      toast("JSON inválido.");
    }
  }

  async function resetAll(){
    const ok = confirm("Esto borra TODOS los datos locales. ¿Seguro?");
    if(!ok) return;
    const ok2 = confirm("Último aviso: ¿reset total?");
    if(!ok2) return;
    data = ensureDataShape(null);
    await DB.clear();
    await persist();
    toast("Reset completo.");
    renderAll();
    setView("dashboard");
  }

  async function loadExampleData(){
    const ok = confirm("Cargar datos de ejemplo reemplaza tus datos actuales. ¿Seguir?");
    if(!ok) return;

    const now = new Date();
    const ym = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
    currentMonth = ym;

    const example = ensureDataShape(null);
    example.settings.balancesInitial.cuenta = 650;
    example.settings.balancesInitial.efectivo = 60;
    example.settings.balancesInitial.ahorro = 220;
    example.settings.nonEssentialCap = 180;
    example.settings.essentialBase = 880;
    example.settings.incomeBase = 1250;
    example.settings.card.limit = 600;
    example.settings.friction.enabled = true;

    const rec1 = uid(), rec2 = uid(), rec3 = uid();
    example.recurring = [
      {id: rec1, name:"Netflix", type:"expense", amount: 12.99, day: 5, category:"Suscripciones", method:"Tarjeta", essential:false, active:true, locked:true, createdAt:Date.now()},
      {id: rec2, name:"Gimnasio", type:"expense", amount: 29.90, day: 2, category:"Salud", method:"Cuenta", essential:true, active:true, locked:false, createdAt:Date.now()},
      {id: rec3, name:"Nómina", type:"income", amount: 1250.00, day: 28, category:"Otros", method:"Cuenta", essential:true, active:true, locked:true, createdAt:Date.now()}
    ];

    const day = (d) => `${ym}-${String(d).padStart(2,"0")}`;
    example.transactions = [
      {id: uid(), type:"income", date: day(28), amount: 1250, concept:"Nómina", category:"Otros", method:"Cuenta", essential:true, note:"Ejemplo", createdAt:Date.now()-500000},
      {id: uid(), type:"expense", date: day(2), amount: 29.90, concept:"Gimnasio", category:"Salud", method:"Cuenta", essential:true, note:"Recurrente", createdAt:Date.now()-400000, recurringId: rec2, recurringMonth: ym},
      {id: uid(), type:"expense", date: day(5), amount: 12.99, concept:"Netflix", category:"Suscripciones", method:"Tarjeta", essential:false, note:"Recurrente", createdAt:Date.now()-390000, recurringId: rec1, recurringMonth: ym},
      {id: uid(), type:"expense", date: day(7), amount: 46.20, concept:"Supermercado", category:"Alimentación", method:"Cuenta", essential:true, note:"Compra semanal", createdAt:Date.now()-370000},
      {id: uid(), type:"expense", date: day(10), amount: 14.50, concept:"Café con colegas", category:"Ocio", method:"Efectivo", essential:false, note:"", createdAt:Date.now()-330000},
      {id: uid(), type:"expense", date: day(12), amount: 38.00, concept:"Gasolina", category:"Transporte", method:"Tarjeta", essential:true, note:"", createdAt:Date.now()-310000},
      {id: uid(), type:"card_payment", date: day(15), amount: 30.00, concept:"Liquidación parcial", category:"Tarjeta", method:"Cuenta", essential:true, note:"Ejemplo", createdAt:Date.now()-280000}
    ];

    data = example;
    await persist();
    toast("Datos de ejemplo cargados.");
    renderAll();
    setView("dashboard");
  }

  function quickAdd(){
    setView("movements");
    $("#txType").value = "expense";
    $("#txEssential").value = "no";
    $("#txAmount").focus();
    toast("Listo: mete importe y concepto.");
  }

  async function persist(){
    data.meta.version = APP_VERSION;
    data.meta.updatedAt = new Date().toISOString();
    return DB.save(data);
  }

  function renderAll(){
    if(currentView === "dashboard") renderDashboard();
    if(currentView === "movements") renderMovements();
    if(currentView === "recurring") renderRecurring();
    if(currentView === "goals") renderGoals();
    if(currentView === "settings") renderSettings();
  }

  function registerSW(){
    if(!("serviceWorker" in navigator)) return;
    if(location.protocol !== "https:" && location.hostname !== "localhost") return;

    navigator.serviceWorker.register("./sw.js").then((reg) => {
      if(reg.waiting) showUpdateDialog(reg);

      reg.addEventListener("updatefound", () => {
        const nw = reg.installing;
        if(!nw) return;
        nw.addEventListener("statechange", () => {
          if(nw.state === "installed" && navigator.serviceWorker.controller){
            showUpdateDialog(reg);
          }
        });
      });

      navigator.serviceWorker.addEventListener("controllerchange", () => {
        window.location.reload();
      });
    }).catch(() => {});
  }

  function showUpdateDialog(reg){
    openDialog("#dlgUpdate");
    $("#btnDoUpdate").onclick = () => {
      if(reg.waiting) reg.waiting.postMessage({type:"SKIP_WAITING"});
      closeDialog("#dlgUpdate");
    };
  }

  function bindEvents(){
    $$(".tab").forEach(b => b.addEventListener("click", () => setView(b.dataset.nav)));

    $("#monthSelect").addEventListener("change", (e) => {
      currentMonth = e.target.value;
      $("#planStart").value = currentMonth;
      renderAll();
    });

    $("#btnHowTo").addEventListener("click", () => openDialog("#dlgHowTo"));
    $("#btnExport").addEventListener("click", exportJSON);

    $("#btnQuickAdd").addEventListener("click", quickAdd);
    $("#btnApplyRecurring").addEventListener("click", () => applyRecurringToMonth(currentMonth));
    $("#btnAnnual").addEventListener("click", openAnnual);
    $("#btnGoSettingsFromCard").addEventListener("click", () => setView("settings"));

    $("#txForm").addEventListener("submit", (e) => { e.preventDefault(); addTxFromForm(); });
    $("#btnResetTx").addEventListener("click", resetTxFormKeepDate);
    $("#txType").addEventListener("change", renderMovements);

    ["fSearch","fCategory","fMethod","fEssential"].forEach(id => {
      $("#"+id).addEventListener("input", renderMovements);
      $("#"+id).addEventListener("change", renderMovements);
    });
    $("#btnClearFilters").addEventListener("click", () => {
      $("#fSearch").value = "";
      $("#fCategory").value = "all";
      $("#fMethod").value = "all";
      $("#fEssential").value = "all";
      renderMovements();
    });

    $("#btnAddRecurring").addEventListener("click", () => openRecurringEdit(null));
    $("#btnPauseAll").addEventListener("click", pauseAllRecurring);
    $("#btnApplyRecurring2").addEventListener("click", () => applyRecurringToMonth(currentMonth));
    $("#recForm").addEventListener("submit", (e) => { e.preventDefault(); saveRecurring(); });
    $("#btnRecSave").addEventListener("click", (e) => { e.preventDefault(); saveRecurring(); });

    $("#btnEditGoals").addEventListener("click", () => {
      const s = data.settings;
      $("#gMini").value = String(s.goalsMini ?? 300);
      $("#gCash").value = String(s.goalsCash ?? 80);
      $("#gAporteColchon").value = String(s.aporteColchon ?? 80);
      $("#gAporteImp").value = String(s.aporteImprevistos ?? 30);
      openDialog("#dlgEditGoals");
    });
    $("#btnGoalsSave").addEventListener("click", async (e) => {
      e.preventDefault();
      data.settings.goalsMini = parseAmount($("#gMini").value) || 300;
      data.settings.goalsCash = parseAmount($("#gCash").value) || 80;
      data.settings.aporteColchon = parseAmount($("#gAporteColchon").value) || 80;
      data.settings.aporteImprevistos = parseAmount($("#gAporteImp").value) || 30;
      await persist();
      toast("Objetivos guardados.");
      closeDialog("#dlgEditGoals");
      renderAll();
    });

    $("#btnRebuildPlan").addEventListener("click", () => {
      renderPlan();
      renderPlanTips();
      toast("Plan generado.");
    });

    $("#btnSaveSettings").addEventListener("click", saveSettings);
    $("#btnAddCat").addEventListener("click", addCategory);
    $("#btnAddPay").addEventListener("click", addMethod);
    $("#btnRefreshTips").addEventListener("click", () => { renderTips(); toast("Consejos actualizados."); });

    $("#btnImport").addEventListener("click", requestImport);
    $("#fileImport").addEventListener("change", (e) => {
      const f = e.target.files && e.target.files[0];
      if(f) handleImportFile(f);
      e.target.value = "";
    });

    $("#btnResetAll").addEventListener("click", resetAll);
    $("#btnLoadExample").addEventListener("click", loadExampleData);

    $("#btnTxEditSave").addEventListener("click", (e) => { e.preventDefault(); saveTxEdit(); });
  }

  async function init(){
    const stored = await DB.load();
    data = ensureDataShape(stored);

    const now = new Date();
    currentMonth = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;

    if(data.transactions.length){
      const last = data.transactions.slice().sort(sortByDateDesc)[0];
      currentMonth = monthKey(last.date);
    }

    $("#txDate").value = todayISO();

    fillMonthSelect();
    fillCategorySelects();
    fillMethodSelects();

    $("#planStart").value = currentMonth;
    $("#planMonthly").value = String(data.settings.planMonthly || 150);

    bindEvents();
    renderAll();
    registerSW();
  }

  document.addEventListener("DOMContentLoaded", init);
})();
