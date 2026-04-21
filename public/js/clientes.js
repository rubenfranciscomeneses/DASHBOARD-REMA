// ── Clientes Tab ──────────────────────────────────────────────────────────────
const clientesState = {
  from:    null,
  to:      null,
  charts:  {},
  loading: false,
  data:    null,
};

function initClientesTab() {
  const { from, to } = clientesPeriodDates('month');
  setClientesDateInputs(from, to);
  clientesState.from = from;
  clientesState.to   = to;

  $$('.clientes-period-pill').forEach(pill => {
    pill.addEventListener('click', () => {
      if (clientesState.loading) return;
      const { from, to } = clientesPeriodDates(pill.dataset.period);
      setClientesDateInputs(from, to);
      $$('.clientes-period-pill').forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
      applyClientesFilter(from, to);
    });
  });

  $('#clientes-apply-btn').addEventListener('click', () => {
    const from = $('#clientes-date-from').value;
    const to   = $('#clientes-date-to').value;
    if (!from || !to) { showToast('Elige fecha de inicio y fin', 'error'); return; }
    if (from > to)    { showToast('La fecha inicio debe ser anterior al fin', 'error'); return; }
    $$('.clientes-period-pill').forEach(p => p.classList.remove('active'));
    applyClientesFilter(from, to);
  });

  ['#clientes-date-from', '#clientes-date-to'].forEach(sel => {
    $(sel).addEventListener('change', () => $$('.clientes-period-pill').forEach(p => p.classList.remove('active')));
  });
}

function clientesPeriodDates(period) {
  const now   = new Date();
  const today = clientesToISODate(now);
  switch (period) {
    case 'day':    return { from: today, to: today };
    case 'week':   return { from: clientesToISODate(new Date(now.getTime() - 6 * 86400000)), to: today };
    case '15days': return { from: clientesToISODate(new Date(now.getTime() - 14 * 86400000)), to: today };
    default:
      return { from: `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,'0')}-01`, to: today };
  }
}

function clientesToISODate(d) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}

function setClientesDateInputs(from, to) {
  $('#clientes-date-from').value = from;
  $('#clientes-date-to').value   = to;
}

function applyClientesFilter(from, to) {
  clientesState.from = from;
  clientesState.to   = to;
  const el = $('#clientes-range-label');
  if (el) el.textContent = `Mostrando: ${fmtDateLong(from)}${from !== to ? ' → ' + fmtDateLong(to) : ''}`;
  loadClientesData();
}

async function loadClientesData() {
  if (clientesState.loading) return;
  clientesState.loading = true;
  setClientesLoading(true);
  $('#clientes-apply-btn').disabled = true;

  try {
    const qs   = `from=${clientesState.from}&to=${clientesState.to}`;
    const data = await api(`/api/clients/dashboard?${qs}`);
    clientesState.data = data;
    renderClientesDashboard(data);
  } catch (e) {
    showToast('Error al cargar clientes: ' + e.message, 'error');
  } finally {
    clientesState.loading = false;
    setClientesLoading(false);
    $('#clientes-apply-btn').disabled = false;
  }
}

// ── Render principal ──────────────────────────────────────────────────────────
function renderClientesDashboard(data) {
  const { stats, topBuyers, volumeSegments, rfm } = data;
  renderClientesKpis(stats);
  renderTopBuyers(topBuyers);
  renderVolume(volumeSegments, stats.totalCustomers);
  renderRFM(rfm);
}

// ── KPIs ──────────────────────────────────────────────────────────────────────
function renderClientesKpis(stats) {
  setCKpi('ckpi-customers', stats.totalCustomers,         'Clientes únicos');
  setCKpi('ckpi-orders',    stats.totalOrders,            'Órdenes confirmadas');
  setCKpi('ckpi-amount',   'S/ ' + fmt(stats.totalAmount), 'Volumen total');
  setCKpi('ckpi-avg',      'S/ ' + fmt(stats.avgOrderValue),'Ticket promedio');
}

// ── Top compradores ───────────────────────────────────────────────────────────
function renderTopBuyers(customers) {
  // Gráfico barras horizontal top 10
  destroyCChart('topBuyersBar');
  const ctx = $('#top-buyers-chart')?.getContext('2d');
  const top10 = customers.slice(0, 10);

  if (ctx && top10.length) {
    const colors = ['#4f8ef7','#3fb950','#d29922','#f85149','#a371f7','#39d353','#f0883e','#58a6ff','#e3b341','#ff7b72'];
    clientesState.charts.topBuyersBar = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: top10.map(c => truncate(c.name, 26)),
        datasets: [{
          label: 'Compras (S/)',
          data: top10.map(c => c.amount),
          backgroundColor: colors.map(c => c + 'cc'),
          borderColor: colors,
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
              afterLabel: ctx => ` Órdenes: ${top10[ctx.dataIndex]?.orderCount}  ·  Ticket prom.: S/ ${fmt(top10[ctx.dataIndex]?.avgOrder)}`,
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

  // Tabla top 20
  const tbody  = $('#top-buyers-tbody');
  const maxAmt = customers[0]?.amount || 1;
  $('#top-buyers-badge').textContent = customers.length + ' clientes';

  if (!customers.length) {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text3);padding:30px">Sin datos en este período</td></tr>';
    return;
  }

  tbody.innerHTML = customers.map((c, i) => `
    <tr>
      <td>
        <div style="display:flex;align-items:center;gap:10px">
          <span style="width:22px;height:22px;border-radius:50%;background:var(--bg3);border:1px solid var(--border);
            display:grid;place-items:center;font-size:11px;font-weight:700;color:var(--text3);flex-shrink:0">${i+1}</span>
          <div>
            <div>${escHtml(c.name)}</div>
            <div style="margin-top:3px;height:4px;border-radius:2px;background:var(--border);width:130px">
              <div style="height:4px;border-radius:2px;background:var(--accent);width:${Math.round(c.amount/maxAmt*100)}%"></div>
            </div>
          </div>
        </div>
      </td>
      <td class="num">S/ ${fmt(c.amount)}</td>
      <td class="num">${c.orderCount}</td>
      <td class="num">S/ ${fmt(c.avgOrder)}</td>
      <td class="num" style="color:var(--text3);font-size:12px">${c.lastDate || '–'}</td>
    </tr>
  `).join('');
}

// ── Segmentación por volumen ──────────────────────────────────────────────────
function renderVolume(segments, totalCustomers) {
  // Doughnut
  destroyCChart('volumeDoughnut');
  const ctx = $('#volume-doughnut')?.getContext('2d');
  if (ctx && segments.length) {
    clientesState.charts.volumeDoughnut = new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels: segments.map(s => s.label),
        datasets: [{
          data: segments.map(s => s.count),
          backgroundColor: segments.map(s => s.color + 'cc'),
          borderColor: segments.map(s => s.color),
          borderWidth: 2,
        }],
      },
      options: {
        responsive: true, maintainAspectRatio: false, cutout: '62%',
        plugins: {
          legend: { position: 'bottom', labels: { color: '#8b949e', font: { size: 12 }, padding: 14, boxWidth: 12 } },
          tooltip: {
            callbacks: {
              label: ctx => {
                const s = segments[ctx.dataIndex];
                const pct = Math.round(s.count / totalCustomers * 100);
                return ` ${s.count} clientes (${pct}%)`;
              },
              afterLabel: ctx => ` S/ ${fmt(segments[ctx.dataIndex].amount)} en compras`,
            },
          },
        },
      },
    });
  }

  // Cards de segmentos
  const wrap = $('#volume-cards');
  if (!wrap) return;
  wrap.innerHTML = segments.map(s => `
    <div style="background:var(--bg3);border:1px solid var(--border);border-left:3px solid ${s.color};border-radius:8px;padding:14px 16px">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
        <span style="font-size:13px;font-weight:700;color:${s.color}">${s.label}</span>
        <span style="font-size:11px;background:${s.color}22;color:${s.color};border-radius:99px;padding:2px 10px;font-weight:600">${s.pct}%</span>
      </div>
      <div style="font-size:22px;font-weight:700;margin-bottom:4px">${s.count} <span style="font-size:13px;font-weight:400;color:var(--text3)">clientes</span></div>
      <div style="font-size:12px;color:var(--text2)">S/ ${fmt(s.amount)} en compras</div>
      <div style="font-size:11px;color:var(--text3);margin-top:4px">${s.threshold}</div>
    </div>
  `).join('');
}

// ── RFM ───────────────────────────────────────────────────────────────────────
function renderRFM(rfm) {
  const { segments, customers, total } = rfm;

  // Bubble chart: R en X, F en Y, M = tamaño burbuja
  destroyCChart('rfmBubble');
  const ctx = $('#rfm-bubble')?.getContext('2d');
  if (ctx && customers.length) {
    const segColors = {
      'Campeones': '#3fb950', 'Clientes Leales': '#58a6ff', 'Leales Potenciales': '#79c0ff',
      'Clientes Nuevos': '#a371f7', 'Prometedores': '#d2a8ff', 'Necesitan Atención': '#d29922',
      'No Perder': '#f0883e', 'En Riesgo': '#ffa657', 'Hibernando': '#8b949e', 'Perdidos': '#f85149',
    };

    // Agrupar por segmento para un dataset por segmento (colores distintos)
    const bySegment = {};
    for (const c of customers) {
      if (!bySegment[c.segment]) bySegment[c.segment] = [];
      bySegment[c.segment].push({
        x: c.r_score + (Math.random() * 0.4 - 0.2),
        y: c.f_score + (Math.random() * 0.4 - 0.2),
        r: Math.max(4, Math.min(18, Math.sqrt(c.amount / 500))),
        raw: c,
      });
    }

    clientesState.charts.rfmBubble = new Chart(ctx, {
      type: 'bubble',
      data: {
        datasets: Object.entries(bySegment).map(([seg, pts]) => ({
          label: seg,
          data: pts,
          backgroundColor: (segColors[seg] || '#8b949e') + '99',
          borderColor:     segColors[seg] || '#8b949e',
          borderWidth: 1,
        })),
      },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: {
          legend: { position: 'bottom', labels: { color: '#8b949e', font: { size: 11 }, padding: 10, boxWidth: 10 } },
          tooltip: {
            callbacks: {
              label: ctx => {
                const c = ctx.raw.raw;
                return [
                  ` ${c.name}`,
                  ` Recencia: ${c.recencyDays}d  ·  Frecuencia: ${c.orderCount} órd.`,
                  ` Monetario: S/ ${fmt(c.amount)}`,
                  ` Score: R${c.r_score} F${c.f_score} M${c.m_score}`,
                ];
              },
            },
          },
        },
        scales: {
          x: {
            min: 0.5, max: 5.5,
            title: { display: true, text: 'Recencia (5 = más reciente)', color: '#6e7681', font: { size: 11 } },
            ticks: { color: '#6e7681', stepSize: 1 }, grid: { color: '#21262d' },
          },
          y: {
            min: 0.5, max: 5.5,
            title: { display: true, text: 'Frecuencia (5 = más frecuente)', color: '#6e7681', font: { size: 11 } },
            ticks: { color: '#6e7681', stepSize: 1 }, grid: { color: '#21262d' },
          },
        },
      },
    });
  }

  // Tabla de segmentos RFM
  const tbody = $('#rfm-segments-tbody');
  $('#rfm-total-badge').textContent = total + ' clientes';
  if (!segments.length) {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text3);padding:30px">Sin datos</td></tr>';
    return;
  }
  tbody.innerHTML = segments.map(s => `
    <tr>
      <td>
        <div style="display:flex;align-items:center;gap:8px">
          <span style="width:10px;height:10px;border-radius:50%;background:${s.color};flex-shrink:0"></span>
          <strong>${escHtml(s.label)}</strong>
        </div>
      </td>
      <td class="num">${s.count}</td>
      <td class="num">${Math.round(s.count / total * 100)}%</td>
      <td class="num">S/ ${fmt(s.amount)}</td>
      <td class="num">
        <span style="font-size:11px;font-family:monospace;background:var(--bg3);padding:2px 8px;border-radius:4px;border:1px solid var(--border)">
          R${fmt(s.avgR)} F${fmt(s.avgF)}
        </span>
      </td>
    </tr>
  `).join('');

  // Tabla detallada de clientes con RFM
  const dtbody = $('#rfm-clients-tbody');
  if (!dtbody) return;
  dtbody.innerHTML = customers.slice(0, 30).map(c => {
    const seg = rfm.segments.find(s => s.label === c.segment);
    return `
      <tr>
        <td>${escHtml(c.name)}</td>
        <td class="num">${c.recencyDays}d</td>
        <td class="num">${c.orderCount}</td>
        <td class="num">S/ ${fmt(c.amount)}</td>
        <td>
          <span style="display:inline-flex;align-items:center;gap:5px">
            <span style="width:8px;height:8px;border-radius:50%;background:${seg?.color || '#8b949e'};flex-shrink:0"></span>
            <span style="font-size:12px">${escHtml(c.segment)}</span>
          </span>
        </td>
        <td class="num" style="font-family:monospace;font-size:11px">R${c.r_score} F${c.f_score} M${c.m_score}</td>
      </tr>
    `;
  }).join('');
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function setCKpi(id, value, sub) {
  const el = $(`#${id}`);
  if (!el) return;
  el.querySelector('.kpi-value').textContent = value;
  if (sub) el.querySelector('.kpi-sub').textContent = sub;
}

function destroyCChart(key) {
  if (clientesState.charts[key]) { clientesState.charts[key].destroy(); delete clientesState.charts[key]; }
}

function setClientesLoading(on) {
  const el = $('#clientes-loading');
  if (el) el.style.display = on ? 'flex' : 'none';
}

function fmtDateLong(dateStr) {
  if (!dateStr) return '';
  const [y, m, d] = dateStr.split('-');
  const months = ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'];
  return `${parseInt(d)} ${months[parseInt(m)-1]} ${y}`;
}
