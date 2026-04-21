require('dotenv').config();
const express = require('express');
const axios   = require('axios');
const path    = require('path');

const app  = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// ── Odoo config ──────────────────────────────────────────────────────────────
const ODOO = {
  url:      process.env.ODOO_URL,
  db:       process.env.ODOO_DB,
  login:    process.env.ODOO_LOGIN,
  password: process.env.ODOO_PASSWORD,
};

// Mapeo conocido: location_id raíz → nombre de almacén
const WAREHOUSE_MAP = {
  8:  'MIROQUEZADA VERDE',
  24: 'CAUTIVAT SHOP',
  32: 'MIROQUEZADA AZUL',
  40: 'JR CUSCO',
  48: 'FABRICA ALMACEN',
  56: 'MIROQUEZADA COSTADO',
  64: 'LUCANAS PEQUEÑO',
  72: 'LUCANAS GRANDE',
};

// ── Sesión Odoo ───────────────────────────────────────────────────────────────
let sessionId  = null;
let sessionExp = 0;

async function getSession() {
  if (sessionId && Date.now() < sessionExp) return sessionId;

  const res = await axios.post(
    `${ODOO.url}/web/session/authenticate`,
    { jsonrpc: '2.0', method: 'call', params: { db: ODOO.db, login: ODOO.login, password: ODOO.password } },
    { headers: { 'Content-Type': 'application/json' } },
  );

  let sid = null;
  const cookies = res.headers['set-cookie'];
  const list = Array.isArray(cookies) ? cookies : cookies ? [cookies] : [];
  for (const c of list) {
    const m = c.match(/session_id=([^;]+)/);
    if (m) { sid = m[1]; break; }
  }
  if (!sid) throw new Error('Autenticación fallida – revisa usuario/contraseña');

  sessionId  = sid;
  sessionExp = Date.now() + 28 * 60 * 1000; // 28 min
  return sessionId;
}

async function odooRpc(model, method, args = [], kwargs = {}) {
  const sid = await getSession();
  const res = await axios.post(
    `${ODOO.url}/web/dataset/call_kw`,
    { jsonrpc: '2.0', method: 'call', params: { model, method, args, kwargs } },
    { headers: { 'Content-Type': 'application/json', Cookie: `session_id=${sid}` } },
  );

  if (res.data.error) {
    // Si la sesión expiró, reintentar una vez
    if (JSON.stringify(res.data.error).toLowerCase().includes('session')) {
      sessionId = null;
      return odooRpc(model, method, args, kwargs);
    }
    throw new Error(res.data.error.data?.message || res.data.error.message || 'Error RPC Odoo');
  }
  return res.data.result;
}

function resolveWarehouse(locId, locName) {
  if (WAREHOUSE_MAP[locId]) return WAREHOUSE_MAP[locId];

  // Intentar por nombre de segmento
  const segments = (locName || '').split('/').map(s => s.trim().toUpperCase());
  for (const [, name] of Object.entries(WAREHOUSE_MAP)) {
    const prefix = name.substring(0, 6).toUpperCase();
    if (segments.some(s => s.startsWith(prefix))) return name;
  }
  return locName || `Ubicación ${locId}`;
}

// ── API Routes ────────────────────────────────────────────────────────────────

// Buscar productos
app.get('/api/products/search', async (req, res) => {
  try {
    const q      = req.query.q || '';
    const domain = [];
    if (q) domain.push(['name', 'ilike', q]);

    const data = await odooRpc('product.template', 'search_read',
      [domain],
      { fields: ['id', 'name', 'default_code', 'type', 'uom_id'], limit: 25, order: 'name asc' },
    );
    res.json({ ok: true, data });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Stock por producto (tmpl_id)
app.get('/api/stock/product/:tmplId', async (req, res) => {
  try {
    const tmplId = parseInt(req.params.tmplId);
    if (isNaN(tmplId)) return res.status(400).json({ ok: false, error: 'ID inválido' });

    const quants = await odooRpc('stock.quant', 'search_read',
      [[
        ['product_id.product_tmpl_id', '=', tmplId],
        ['location_id.usage', '=', 'internal'],
      ]],
      { fields: ['product_id', 'location_id', 'quantity', 'reserved_quantity'] },
    );

    if (!quants || quants.length === 0) {
      return res.json({ ok: true, data: { warehouses: [], total: 0 } });
    }

    const productName = quants[0].product_id[1];
    const productId   = quants[0].product_id[0];
    const stock = {};

    for (const q of quants) {
      const wh = resolveWarehouse(q.location_id[0], q.location_id[1]);
      if (!stock[wh]) stock[wh] = { warehouse: wh, total: 0, reserved: 0, available: 0 };
      stock[wh].total    += q.quantity || 0;
      stock[wh].reserved += q.reserved_quantity || 0;
    }

    const warehouses = Object.values(stock).map(w => ({
      ...w,
      total:     Math.round(w.total    * 100) / 100,
      reserved:  Math.round(w.reserved * 100) / 100,
      available: Math.round((w.total - w.reserved) * 100) / 100,
    })).sort((a, b) => b.total - a.total);

    const total     = Math.round(warehouses.reduce((s, w) => s + w.total,     0) * 100) / 100;
    const reserved  = Math.round(warehouses.reduce((s, w) => s + w.reserved,  0) * 100) / 100;
    const available = Math.round(warehouses.reduce((s, w) => s + w.available, 0) * 100) / 100;

    res.json({ ok: true, data: { product_id: productId, product_name: productName, warehouses, total, reserved, available } });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Lista de almacenes desde Odoo
app.get('/api/warehouses', async (req, res) => {
  try {
    const data = await odooRpc('stock.warehouse', 'search_read',
      [[]],
      { fields: ['id', 'name', 'code'] },
    );
    res.json({ ok: true, data });
  } catch (e) {
    // Fallback al mapa conocido
    const data = Object.entries(WAREHOUSE_MAP).map(([id, name]) => ({ id: +id, name, code: '' }));
    res.json({ ok: true, data, fallback: true });
  }
});

// Resumen general de stock (top productos)
app.get('/api/stock/overview', async (req, res) => {
  try {
    const quants = await odooRpc('stock.quant', 'search_read',
      [[['location_id.usage', '=', 'internal'], ['quantity', '>', 0]]],
      { fields: ['product_id', 'location_id', 'quantity', 'reserved_quantity'], limit: 2000 },
    );

    // Obtener product_tmpl_id para cada product.product único
    const variantIds = [...new Set(quants.map(q => q.product_id[0]))];
    const variants = await odooRpc('product.product', 'search_read',
      [[['id', 'in', variantIds]]],
      { fields: ['id', 'product_tmpl_id'], limit: variantIds.length },
    );
    const tmplMap = {};
    for (const v of variants) tmplMap[v.id] = v.product_tmpl_id[0];

    // Agrupar por template ID + almacén
    const map = {};
    for (const q of quants) {
      const varId  = q.product_id[0];
      const tmplId = tmplMap[varId] || varId;
      const name   = q.product_id[1];
      const wh     = resolveWarehouse(q.location_id[0], q.location_id[1]);
      const qty    = q.quantity || 0;
      const res_   = q.reserved_quantity || 0;

      if (!map[tmplId]) map[tmplId] = { id: tmplId, name, total: 0, reserved: 0, by_warehouse: {} };
      map[tmplId].total    += qty;
      map[tmplId].reserved += res_;

      if (!map[tmplId].by_warehouse[wh]) map[tmplId].by_warehouse[wh] = { total: 0, reserved: 0 };
      map[tmplId].by_warehouse[wh].total    += qty;
      map[tmplId].by_warehouse[wh].reserved += res_;
    }

    const products = Object.values(map)
      .map(p => ({
        ...p,
        total:     Math.round(p.total    * 100) / 100,
        reserved:  Math.round(p.reserved * 100) / 100,
        available: Math.round((p.total - p.reserved) * 100) / 100,
      }))
      .sort((a, b) => b.total - a.total);

    const stats = {
      totalProducts:  products.length,
      totalQty:       Math.round(products.reduce((s, p) => s + p.total,     0) * 100) / 100,
      totalReserved:  Math.round(products.reduce((s, p) => s + p.reserved,  0) * 100) / 100,
      totalAvailable: Math.round(products.reduce((s, p) => s + p.available, 0) * 100) / 100,
    };

    res.json({ ok: true, data: { stats, products } });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// Stock de todos los productos para un almacén específico
app.get('/api/stock/warehouse/:warehouseName', async (req, res) => {
  try {
    const whName = decodeURIComponent(req.params.warehouseName);
    const quants = await odooRpc('stock.quant', 'search_read',
      [[['location_id.usage', '=', 'internal'], ['quantity', '>', 0]]],
      { fields: ['product_id', 'location_id', 'quantity', 'reserved_quantity'], limit: 2000 },
    );

    const filtered = quants.filter(q => resolveWarehouse(q.location_id[0], q.location_id[1]) === whName);
    const map = {};
    for (const q of filtered) {
      const id   = q.product_id[0];
      const name = q.product_id[1];
      if (!map[id]) map[id] = { id, name, total: 0, reserved: 0 };
      map[id].total    += q.quantity || 0;
      map[id].reserved += q.reserved_quantity || 0;
    }

    const products = Object.values(map)
      .map(p => ({ ...p, available: Math.round((p.total - p.reserved) * 100) / 100, total: Math.round(p.total * 100) / 100, reserved: Math.round(p.reserved * 100) / 100 }))
      .sort((a, b) => b.total - a.total);

    res.json({ ok: true, data: products });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ── Ventas helpers ────────────────────────────────────────────────────────────
function toOdooDate(d) { return d.toISOString().replace('T', ' ').split('.')[0]; }
const round2 = x => Math.round(x * 100) / 100;

// Resuelve el rango de fechas: acepta ?from=YYYY-MM-DD&to=YYYY-MM-DD  o  ?period=month|week|...
function resolveDateRange(query) {
  const now = new Date();
  if (query.from) {
    return {
      from: query.from + ' 00:00:00',
      to:   (query.to || toOdooDate(now).substring(0, 10)) + ' 23:59:59',
    };
  }
  const period = query.period || 'month';
  let fromDate;
  switch (period) {
    case 'day':    fromDate = new Date(now.getFullYear(), now.getMonth(), now.getDate()); break;
    case 'week':   fromDate = new Date(now.getTime() - 7  * 86400000); break;
    case '15days': fromDate = new Date(now.getTime() - 15 * 86400000); break;
    default:       fromDate = new Date(now.getFullYear(), now.getMonth(), 1);
  }
  return { from: toOdooDate(fromDate), to: toOdooDate(now) };
}

// Resumen de ventas por período
app.get('/api/sales/summary', async (req, res) => {
  try {
    const { from: fromStr, to: toStr } = resolveDateRange(req.query);
    const orders  = await odooRpc('sale.order', 'search_read',
      [[['date_order', '>=', fromStr], ['date_order', '<=', toStr], ['state', '!=', 'cancel']]],
      { fields: ['state', 'amount_total', 'date_order', 'website_id', 'team_id'] },
    );

    let quotations = { count: 0, amount: 0 };
    let confirmed  = { count: 0, amount: 0 };
    let web        = { count: 0, amount: 0 };

    for (const o of orders) {
      const amt = o.amount_total || 0;
      if (o.state === 'draft' || o.state === 'sent') {
        quotations.count++; quotations.amount += amt;
      } else if (o.state === 'sale' || o.state === 'done') {
        confirmed.count++; confirmed.amount += amt;
      }
      if (o.website_id) { web.count++; web.amount += amt; }
    }

    quotations.amount = round2(quotations.amount);
    confirmed.amount  = round2(confirmed.amount);
    web.amount        = round2(web.amount);

    res.json({ ok: true, data: {
      quotations, confirmed, web,
      total: { count: orders.length, amount: round2(quotations.amount + confirmed.amount) },
    }});
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// Ventas agrupadas por día
app.get('/api/sales/by-day', async (req, res) => {
  try {
    const { from: fromStr, to: toStr } = resolveDateRange(req.query);
    const orders  = await odooRpc('sale.order', 'search_read',
      [[['date_order', '>=', fromStr], ['date_order', '<=', toStr], ['state', '!=', 'cancel']]],
      { fields: ['state', 'amount_total', 'date_order', 'website_id'] },
    );

    const byDay = {};
    for (const o of orders) {
      const day = (o.date_order || '').substring(0, 10);
      if (!byDay[day]) byDay[day] = { date: day, confirmed: 0, quotations: 0, web: 0 };
      const amt = o.amount_total || 0;
      if (o.state === 'sale' || o.state === 'done')  byDay[day].confirmed  += amt;
      if (o.state === 'draft' || o.state === 'sent') byDay[day].quotations += amt;
      if (o.website_id)                              byDay[day].web        += amt;
    }

    const days = Object.values(byDay)
      .map(d => ({ ...d, confirmed: round2(d.confirmed), quotations: round2(d.quotations), web: round2(d.web) }))
      .sort((a, b) => a.date.localeCompare(b.date));

    res.json({ ok: true, data: days });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// Top productos vendidos por período
app.get('/api/sales/top-products', async (req, res) => {
  try {
    const { from: fromStr, to: toStr } = resolveDateRange(req.query);
    const limit   = Math.min(parseInt(req.query.limit) || 15, 50);

    const lines = await odooRpc('sale.order.line', 'search_read',
      [[
        ['order_id.state', 'in', ['sale', 'done']],
        ['order_id.date_order', '>=', fromStr],
        ['order_id.date_order', '<=', toStr],
      ]],
      { fields: ['product_id', 'product_uom_qty', 'price_subtotal', 'order_id'], limit: 3000 },
    );

    const map = {};
    for (const l of lines) {
      const pid  = l.product_id[0];
      const name = l.product_id[1];
      if (!map[pid]) map[pid] = { id: pid, name, qty: 0, amount: 0, orders: new Set() };
      map[pid].qty    += l.product_uom_qty || 0;
      map[pid].amount += l.price_subtotal  || 0;
      map[pid].orders.add(l.order_id[0]);
    }

    const products = Object.values(map)
      .map(p => ({ id: p.id, name: p.name, qty: round2(p.qty), amount: round2(p.amount), order_count: p.orders.size }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, limit);

    res.json({ ok: true, data: products });
  } catch (e) { res.status(500).json({ ok: false, error: e.message }); }
});

// ── Clientes ──────────────────────────────────────────────────────────────────
const RFM_COLORS = {
  'Campeones':          '#3fb950',
  'Clientes Leales':    '#58a6ff',
  'Leales Potenciales': '#79c0ff',
  'Clientes Nuevos':    '#a371f7',
  'Prometedores':       '#d2a8ff',
  'Necesitan Atención': '#d29922',
  'No Perder':          '#f0883e',
  'En Riesgo':          '#ffa657',
  'Hibernando':         '#8b949e',
  'Perdidos':           '#f85149',
};

function classifyRFM(r, f, m) {
  if (r >= 5 && f >= 4)           return 'Campeones';
  if (r >= 4 && f >= 4)           return 'Clientes Leales';
  if (r >= 4 && f >= 2 && m >= 2) return 'Leales Potenciales';
  if (r >= 4 && f === 1)          return 'Clientes Nuevos';
  if (r === 3 && f <= 2)          return 'Prometedores';
  if (r >= 3 && f >= 3)           return 'Necesitan Atención';
  if (r <= 2 && f >= 4)           return 'No Perder';
  if (r <= 2 && f >= 2)           return 'En Riesgo';
  return 'Hibernando';
}

// Un único endpoint que hace una sola consulta a Odoo y devuelve los 3 análisis
app.get('/api/clients/dashboard', async (req, res) => {
  try {
    const { from, to } = resolveDateRange(req.query);
    const toDate = new Date(to.substring(0, 10) + 'T23:59:59');

    const orders = await odooRpc('sale.order', 'search_read',
      [[['state', 'in', ['sale', 'done']], ['date_order', '>=', from], ['date_order', '<=', to]]],
      { fields: ['partner_id', 'amount_total', 'date_order'], limit: 5000 },
    );

    if (!orders.length) {
      return res.json({ ok: true, data: {
        stats: { totalCustomers: 0, totalOrders: 0, totalAmount: 0, avgOrderValue: 0 },
        topBuyers: [], volumeSegments: [],
        rfm: { customers: [], segments: [], total: 0 },
      }});
    }

    // Agrupar por cliente
    const map = {};
    for (const o of orders) {
      const pid  = o.partner_id[0];
      const name = o.partner_id[1];
      const dt   = new Date(o.date_order);
      if (!map[pid]) map[pid] = { id: pid, name, orderCount: 0, amount: 0, lastDate: null };
      map[pid].orderCount++;
      map[pid].amount += o.amount_total || 0;
      if (!map[pid].lastDate || dt > map[pid].lastDate) map[pid].lastDate = dt;
    }

    const customers = Object.values(map).map(c => ({
      id:          c.id,
      name:        c.name,
      orderCount:  c.orderCount,
      amount:      round2(c.amount),
      avgOrder:    round2(c.amount / c.orderCount),
      lastDate:    c.lastDate?.toISOString().substring(0, 10),
      recencyDays: Math.max(0, Math.round((toDate - c.lastDate) / 86400000)),
    }));

    // ── Stats globales ────────────────────────────────────────────────────────
    const stats = {
      totalCustomers: customers.length,
      totalOrders:    orders.length,
      totalAmount:    round2(customers.reduce((s, c) => s + c.amount, 0)),
      avgOrderValue:  round2(orders.reduce((s, o) => s + (o.amount_total || 0), 0) / orders.length),
    };

    // ── Top compradores ───────────────────────────────────────────────────────
    const topBuyers = [...customers].sort((a, b) => b.amount - a.amount).slice(0, 20);

    // ── Segmentación por volumen (cuartiles) ──────────────────────────────────
    const byAmt = [...customers].sort((a, b) => a.amount - b.amount);
    const p25   = byAmt[Math.floor(byAmt.length * 0.25)]?.amount || 0;
    const p75   = byAmt[Math.floor(byAmt.length * 0.75)]?.amount || 0;

    const altoList  = customers.filter(c => c.amount >= p75);
    const medioList = customers.filter(c => c.amount >= p25 && c.amount < p75);
    const bajoList  = customers.filter(c => c.amount < p25);

    const sumAmt = list => round2(list.reduce((s, c) => s + c.amount, 0));
    const pct    = n => Math.round(n / customers.length * 100);

    const volumeSegments = [
      { label: 'Alto',  count: altoList.length,  amount: sumAmt(altoList),  threshold: `≥ S/ ${round2(p75)}`,             color: '#3fb950', pct: pct(altoList.length) },
      { label: 'Medio', count: medioList.length, amount: sumAmt(medioList), threshold: `S/ ${round2(p25)} – S/ ${round2(p75)}`, color: '#d29922', pct: pct(medioList.length) },
      { label: 'Bajo',  count: bajoList.length,  amount: sumAmt(bajoList),  threshold: `< S/ ${round2(p25)}`,             color: '#f85149', pct: pct(bajoList.length) },
    ];

    // ── RFM scoring (quintiles) ───────────────────────────────────────────────
    function score(values, value, higherIsBetter) {
      const sorted = [...values].sort((a, b) => a - b);
      const rank   = sorted.filter(v => v < value).length / sorted.length;
      const s      = Math.min(5, Math.max(1, Math.ceil(rank * 5) || 1));
      return higherIsBetter ? s : 6 - s;
    }

    const rVals = customers.map(c => c.recencyDays);
    const fVals = customers.map(c => c.orderCount);
    const mVals = customers.map(c => c.amount);

    const rfmList = customers.map(c => {
      const r = score(rVals, c.recencyDays, false);
      const f = score(fVals, c.orderCount,  true);
      const m = score(mVals, c.amount,      true);
      return { ...c, r_score: r, f_score: f, m_score: m, rfm_total: r + f + m, segment: classifyRFM(r, f, m) };
    }).sort((a, b) => b.rfm_total - a.rfm_total);

    // Agrupar segmentos RFM
    const segMap = {};
    for (const c of rfmList) {
      if (!segMap[c.segment]) segMap[c.segment] = { label: c.segment, count: 0, amount: 0, rSum: 0, fSum: 0, color: RFM_COLORS[c.segment] || '#8b949e' };
      segMap[c.segment].count++;
      segMap[c.segment].amount += c.amount;
      segMap[c.segment].rSum   += c.r_score;
      segMap[c.segment].fSum   += c.f_score;
    }
    const rfmSegments = Object.values(segMap).map(s => ({
      ...s,
      amount: round2(s.amount),
      avgR:   round2(s.rSum / s.count),
      avgF:   round2(s.fSum / s.count),
    })).sort((a, b) => b.count - a.count);

    res.json({ ok: true, data: { stats, topBuyers, volumeSegments, rfm: { customers: rfmList.slice(0, 50), segments: rfmSegments, total: customers.length } } });
  } catch (e) {
    res.status(500).json({ ok: false, error: e.message });
  }
});

app.listen(PORT, () => {
  console.log(`\n  Dashboard REMA → http://localhost:${PORT}\n`);
});
