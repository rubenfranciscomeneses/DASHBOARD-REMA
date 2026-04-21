// ── Ventas Tab ────────────────────────────────────────────────────────────────
const ventasState = {
  from:    null,   // 'YYYY-MM-DD'
  to:      null,   // 'YYYY-MM-DD'
  charts:  {},
  loading: false,
};

// ── Init ──────────────────────────────────────────────────────────────────────
function initVentasTab() {
  // Inicializar inputs con el mes actual
  const { from, to } = periodDates('month');
  setDateInputs(from, to);
  ventasState.from = from;
  ventasState.to   = to;

  // Period pills
  $$('.ventas-period-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      if (ventasState.loading) return;
      const { from, to } = periodDates(pill.dataset.period);
      setDateInputs(from, to);
      activatePill(pill);
      applyVentasFilter(from, to);
    });
  });

  // Apply button
  $('#ventas-apply-btn').addEventListener('click', () => {
    const from = $('#ventas-date-from').value;
    const to   = $('#ventas-date-to').value;
    if (!from || !to) { showToast('Elige una fecha de inicio y fin', 'error'); return; }
    if (from > to)    { showToast('La fecha de inicio debe ser anterior al fin', 'error'); return; }
    deactivateAllPills();
    applyVentasFilter(from, to);
  });

  // Deactivar pills si el usuario toca los inputs manualmente
  ['#ventas-date-from', '#ventas-date-to'].forEach(sel => {
    $(sel).addEventListener('change', deactivateAllPills);
  });
}

// ── Helpers de fechas ─────────────────────────────────────────────────────────
function periodDates(period) {
  const now   = new Date();
  const today = toISODate(now);
  let from;
  switch (period) {
    case 'day':
      return { from: today, to: today };
    case 'week':
      from = toISODate(new Date(now.getTime() - 6 * 86400000));
      return { from, to: today };
    case '15days':
      from = toISODate(new Date(now.getTime() - 14 * 86400000));
      return { from, to: today };
    case 'month':
    default:
      from = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
      return { from, to: today };
  }
}

function toISODate(d) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function setDateInputs(from, to) {
  $('#ventas-date-from').value = from;
  $('#ventas-date-to').value   = to;
}

function activatePill(pill) {
  $$('.ventas-period-pill').forEach(p => p.classList.remove('active'));
  pill.classList.add('active');
}

function deactivateAllPills() {
  $$('.ventas-period-pill').forEach(p => p.classList.remove('active'));
}

function updateRangeLabel(from, to) {
  const f = formatDateLong(from);
  const t = formatDateLong(to);
  const label = from === to ? `Mostrando: ${f}` : `Mostrando: ${f} → ${t}`;
  const el = $('#ventas-range-label');
  if (el) el.textContent = label;
}

// ── Cargar datos ──────────────────────────────────────────────────────────────
function applyVentasFilter(from, to) {
  ventasState.from = from;
  ventasState.to   = to;
  updateRangeLabel(from, to);
  loadVentasData();
}

async function loadVentasData() {
  if (ventasState.loading) return;
  ventasState.loading = true;
  setVentasLoading(true);
  setApplyBtnState(true);

  const { from, to } = ventasState;
  const qs = `from=${from}&to=${to}`;

  try {
    const [summary, byDay, topProducts] = await Promise.all([
      api(`/api/sales/summary?${qs}`),
      api(`/api/sales/by-day?${qs}`),
      api(`/api/sales/top-products?${qs}`),
    ]);
    renderVentasSummary(summary);
    renderSalesByDayChart(byDay, from === to);
    renderTopProducts(topProducts);
  } catch (e) {
    showToast('Error al cargar ventas: ' + e.message, 'error');
  } finally {
    ventasState.loading = false;
    setVentasLoading(false);
    setApplyBtnState(false);
  }
}

// ── Summary KPIs ──────────────────────────────────────────────────────────────
function renderVentasSummary(data) {
  const { total, confirmed, quotations, web } = data;
  setVKpi('vkpi-total',   'S/ ' + fmt(total.amount),      `${total.count} pedidos en total`);
  setVKpi('vkpi-confirm', 'S/ ' + fmt(confirmed.amount),  `${confirmed.count} confirmadas`);
  setVKpi('vkpi-budget',  'S/ ' + fmt(quotations.amount), `${quotations.count} presupuestos`);
  setVKpi('vkpi-web',     'S/ ' + fmt(web.amount),        `${web.count} pedidos web`);
}

// ── Chart ventas por día ──────────────────────────────────────────────────────
function renderSalesByDayChart(days, singleDay) {
  destroyVChart('lineChart');

  const empty = $('#ventas-chart-empty');
  const ctx   = $('#ventas-line-chart')?.getContext('2d');
  if (!ctx) return;

  if (!days.length) {
    if (empty) empty.style.display = 'flex';
    return;
  }
  if (empty) empty.style.display = 'none';

  const labels    = days.map(d => formatDate(d.date));
  const confirmed = days.map(d => d.confirmed);
  const quotes    = days.map(d => d.quotations);
  const web       = days.map(d => d.web);

  // Un solo día → barras; varios días → líneas
  const type = singleDay || days.length <= 2 ? 'bar' : 'line';

  ventasState.charts.lineChart = new Chart(ctx, {
    type,
    data: {
      labels,
      datasets: [
        {
          label: 'Confirmadas',
          data: confirmed,
          borderColor:     'rgba(63,185,80,.9)',
          backgroundColor: type === 'bar' ? 'rgba(63,185,80,.75)' : 'rgba(63,185,80,.1)',
          borderWidth: 2, pointRadius: 3, fill: type !== 'bar', tension: 0.3,
          borderRadius: type === 'bar' ? 4 : 0,
        },
        {
          label: 'Presupuestos',
          data: quotes,
          borderColor:     'rgba(79,142,247,.9)',
          backgroundColor: type === 'bar' ? 'rgba(79,142,247,.75)' : 'rgba(79,142,247,.08)',
          borderWidth: 2, pointRadius: 3, fill: false, tension: 0.3,
          borderRadius: type === 'bar' ? 4 : 0,
        },
        {
          label: 'Web',
          data: web,
          borderColor:     'rgba(163,113,247,.9)',
          backgroundColor: type === 'bar' ? 'rgba(163,113,247,.75)' : 'rgba(163,113,247,.08)',
          borderWidth: 2, pointRadius: 3, fill: false, tension: 0.3,
          borderRadius: type === 'bar' ? 4 : 0,
        },
      ],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { labels: { color: '#8b949e', font: { size: 12 }, boxWidth: 14 } },
        tooltip: {
          callbacks: { label: ctx => ` ${ctx.dataset.label}: S/ ${fmt(ctx.raw)}` },
        },
      },
      scales: {
        x: { ticks: { color: '#6e7681', font: { size: 11 } }, grid: { color: '#21262d' } },
        y: {
          ticks: { color: '#6e7681', font: { size: 11 }, callback: v => 'S/ ' + fmt(v) },
          grid: { color: '#21262d' },
        },
      },
    },
  });
}

// ── Top productos ─────────────────────────────────────────────────────────────
function renderTopProducts(products) {
  renderTopProductsChart(products.slice(0, 10));
  renderTopProductsTable(products);
}

function renderTopProductsChart(products) {
  destroyVChart('topBar');
  const ctx = $('#top-products-chart')?.getContext('2d');
  if (!ctx) return;
  if (!products.length) return;

  const colors = ['#4f8ef7','#3fb950','#d29922','#f85149','#a371f7','#39d353','#f0883e','#58a6ff','#e3b341','#ff7b72'];

  ventasState.charts.topBar = new Chart(ctx, {
    type: 'bar',
    data: {
      labels: products.map(p => truncate(p.name, 28)),
      datasets: [{
        label: 'Monto (S/)',
        data: products.map(p => p.amount),
        backgroundColor: colors.slice(0, products.length).map(c => c + 'cc'),
        borderColor: colors.slice(0, products.length),
        borderWidth: 1, borderRadius: 4,
      }],
    },
    options: {
      indexAxis: 'y',
      responsive: true, maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: ctx => ` S/ ${fmt(ctx.raw)}`,
            afterLabel: ctx => ` Cant: ${fmt(products[ctx.dataIndex]?.qty)}  ·  Pedidos: ${products[ctx.dataIndex]?.order_count}`,
          },
        },
      },
      scales: {
        x: { ticks: { color: '#6e7681', font: { size: 11 }, callback: v => 'S/ ' + fmt(v) }, grid: { color: '#21262d' } },
        y: { ticks: { color: '#c9d1d9', font: { size: 11 } }, grid: { color: 'transparent' } },
      },
    },
  });
}

function renderTopProductsTable(products) {
  const tbody = $('#top-products-tbody');
  $('#top-products-badge').textContent = products.length + ' productos';

  if (!products.length) {
    tbody.innerHTML = '<tr><td colspan="4" style="text-align:center;color:var(--text3);padding:30px">Sin ventas en este período</td></tr>';
    return;
  }

  const maxAmt = products[0]?.amount || 1;
  tbody.innerHTML = products.map((p, i) => `
    <tr>
      <td>
        <div style="display:flex;align-items:center;gap:10px">
          <span style="width:22px;height:22px;border-radius:50%;background:var(--bg3);border:1px solid var(--border);display:grid;place-items:center;font-size:11px;font-weight:700;color:var(--text3);flex-shrink:0">${i + 1}</span>
          <div>
            <div style="font-size:13px">${escHtml(p.name)}</div>
            <div style="margin-top:3px;height:4px;border-radius:2px;background:var(--border);width:140px">
              <div style="height:4px;border-radius:2px;background:var(--accent);width:${Math.round((p.amount/maxAmt)*100)}%"></div>
            </div>
          </div>
        </div>
      </td>
      <td class="num">S/ ${fmt(p.amount)}</td>
      <td class="num">${fmt(p.qty)}</td>
      <td class="num">${p.order_count}</td>
    </tr>
  `).join('');
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function setVKpi(id, value, sub) {
  const el = $(`#${id}`);
  if (!el) return;
  el.querySelector('.kpi-value').textContent = value;
  if (sub) el.querySelector('.kpi-sub').textContent = sub;
}

function destroyVChart(key) {
  if (ventasState.charts[key]) { ventasState.charts[key].destroy(); delete ventasState.charts[key]; }
}

function setVentasLoading(on) {
  const el = $('#ventas-loading');
  if (el) el.style.display = on ? 'flex' : 'none';
}

function setApplyBtnState(disabled) {
  const btn = $('#ventas-apply-btn');
  if (btn) btn.disabled = disabled;
}

function formatDate(dateStr) {
  if (!dateStr) return '';
  const [, m, d] = dateStr.split('-');
  return `${d}/${m}`;
}

function formatDateLong(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-');
  const months = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
  return `${parseInt(d)} ${months[parseInt(m)-1]} ${y}`;
}
