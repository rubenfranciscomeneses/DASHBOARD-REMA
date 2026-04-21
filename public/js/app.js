// ── State ─────────────────────────────────────────────────────────────────────
const state = {
  activeTab:          'stock',
  selectedProduct:    null,         // { id (tmplId), name }
  selectedWarehouses: new Set(),    // empty = todos
  warehouses:         [],
  stockData:          null,         // data from /api/stock/product/:id
  overviewData:       null,         // data from /api/stock/overview
  charts:             {},
};

// ── DOM helpers ───────────────────────────────────────────────────────────────
const $  = (sel, ctx = document) => ctx.querySelector(sel);
const $$ = (sel, ctx = document) => [...ctx.querySelectorAll(sel)];

function showToast(msg, type = 'info') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = msg;
  $('#toast-container').appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

// ── Navigation ────────────────────────────────────────────────────────────────
function initNav() {
  $$('.nav-item[data-tab]').forEach(item => {
    item.addEventListener('click', () => {
      if (item.classList.contains('soon')) return;
      switchTab(item.dataset.tab);
    });
  });
}

function switchTab(tab) {
  state.activeTab = tab;
  $$('.nav-item[data-tab]').forEach(item => item.classList.toggle('active', item.dataset.tab === tab));
  $$('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `tab-${tab}`));
  const titles = { stock: 'Stock', ventas: 'Ventas', productos: 'Productos', clientes: 'Clientes' };
  $('#topbar-title').textContent = titles[tab] || tab;

  if (tab === 'ventas' && !switchTab._ventasInit) {
    switchTab._ventasInit = true;
    initVentasTab();
    loadVentasData();
  }
  if (tab === 'clientes' && !switchTab._clientesInit) {
    switchTab._clientesInit = true;
    initClientesTab();
    applyClientesFilter(
      `${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,'0')}-01`,
      `${new Date().getFullYear()}-${String(new Date().getMonth()+1).padStart(2,'0')}-${String(new Date().getDate()).padStart(2,'0')}`
    );
  }
}

// ── API ───────────────────────────────────────────────────────────────────────
async function api(path) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  if (!json.ok) throw new Error(json.error || 'Error en servidor');
  return json.data;
}

// ── Stock Tab ─────────────────────────────────────────────────────────────────
let searchTimeout = null;

function initStockTab() {
  const input = $('#product-search');

  input.addEventListener('input', () => {
    clearTimeout(searchTimeout);
    const q = input.value.trim();
    if (q.length < 2) { hideAutocomplete(); return; }
    searchTimeout = setTimeout(() => searchProducts(q), 300);
  });

  document.addEventListener('click', e => {
    if (!e.target.closest('.search-wrap')) hideAutocomplete();
  });

  loadWarehouses();
  loadStockOverview();
}

// ── Product search ────────────────────────────────────────────────────────────
async function searchProducts(q) {
  const list = $('#autocomplete-list');
  list.innerHTML = '<div class="autocomplete-item"><div class="spinner" style="width:18px;height:18px;border-width:2px;margin:0"></div></div>';
  showAutocomplete();
  try {
    const products = await api(`/api/products/search?q=${encodeURIComponent(q)}`);
    renderAutocomplete(products);
  } catch (e) {
    list.innerHTML = `<div class="autocomplete-empty">Error: ${e.message}</div>`;
  }
}

function renderAutocomplete(products) {
  const list = $('#autocomplete-list');
  if (!products.length) { list.innerHTML = '<div class="autocomplete-empty">Sin resultados</div>'; return; }
  list.innerHTML = products.map(p => `
    <div class="autocomplete-item" data-id="${p.id}" data-name="${escHtml(p.name)}" data-ref="${escHtml(p.default_code || '')}">
      ${p.default_code ? `<span class="ref">[${escHtml(p.default_code)}]</span>` : ''}
      <span class="name">${escHtml(p.name)}</span>
    </div>
  `).join('');
  list.querySelectorAll('.autocomplete-item').forEach(item => {
    item.addEventListener('click', () => selectProduct({ id: +item.dataset.id, name: item.dataset.name, ref: item.dataset.ref }));
  });
}

function selectProduct(product) {
  state.selectedProduct = product;
  hideAutocomplete();
  $('#product-search').value = '';
  const chip = $('#selected-product-chip');
  chip.style.display = 'inline-flex';
  $('#chip-name').textContent = product.ref ? `[${product.ref}] ${product.name}` : product.name;
  chip.querySelector('.chip-remove').onclick = clearProduct;
  loadProductStock();
}

function clearProduct() {
  state.selectedProduct = null;
  state.stockData = null;
  $('#selected-product-chip').style.display = 'none';
  $('#product-search').value = '';
  applyCurrentFilters();
}

function showAutocomplete() { $('#autocomplete-list').style.display = 'block'; }
function hideAutocomplete() { $('#autocomplete-list').style.display = 'none'; }

// ── Warehouse filter ──────────────────────────────────────────────────────────
async function loadWarehouses() {
  try {
    const warehouses = await api('/api/warehouses');
    state.warehouses = warehouses;
    renderWarehouseFilter(warehouses);
  } catch (e) {
    console.warn('No se pudieron cargar almacenes:', e.message);
  }
}

function renderWarehouseFilter(warehouses) {
  const wrap = $('#wh-filter-wrap');
  // Preservar selección actual
  const prevSelected = new Set(state.selectedWarehouses);

  wrap.innerHTML = `<span class="wh-pill${prevSelected.size === 0 ? ' active' : ''}" data-wh="all">Todos</span>` +
    warehouses.map(w => `<span class="wh-pill${prevSelected.has(w.name) ? ' active' : ''}" data-wh="${escHtml(w.name)}">${escHtml(w.name)}</span>`).join('');

  wrap.querySelectorAll('.wh-pill').forEach(pill => {
    pill.addEventListener('click', () => toggleWarehousePill(pill));
  });
}

function toggleWarehousePill(pill) {
  const wh = pill.dataset.wh;

  if (wh === 'all') {
    state.selectedWarehouses.clear();
    $$('.wh-pill').forEach(p => p.classList.toggle('active', p.dataset.wh === 'all'));
  } else {
    $('[data-wh="all"]')?.classList.remove('active');
    if (state.selectedWarehouses.has(wh)) {
      state.selectedWarehouses.delete(wh);
      pill.classList.remove('active');
    } else {
      state.selectedWarehouses.add(wh);
      pill.classList.add('active');
    }
    if (state.selectedWarehouses.size === 0) {
      $('[data-wh="all"]')?.classList.add('active');
    }
  }

  applyCurrentFilters();
}

// ── Aplicar filtros activos ───────────────────────────────────────────────────
function applyCurrentFilters() {
  if (state.selectedProduct && state.stockData) {
    const filtered = filterProductData(state.stockData);
    renderProductStock(filtered);
  } else if (state.overviewData) {
    const filtered = filterOverviewData(state.overviewData);
    renderOverview(filtered);
  }
}

// Filtra el stock de un producto por los almacenes seleccionados y recalcula totales
function filterProductData(data) {
  if (state.selectedWarehouses.size === 0) return data;
  const warehouses = data.warehouses.filter(w => state.selectedWarehouses.has(w.warehouse));
  return {
    ...data,
    warehouses,
    total:     Math.round(warehouses.reduce((s, w) => s + w.total,     0) * 100) / 100,
    reserved:  Math.round(warehouses.reduce((s, w) => s + w.reserved,  0) * 100) / 100,
    available: Math.round(warehouses.reduce((s, w) => s + w.available, 0) * 100) / 100,
  };
}

// Filtra el overview usando by_warehouse y recalcula totales por producto
function filterOverviewData(data) {
  const { products } = data;
  const sel = state.selectedWarehouses;

  if (sel.size === 0) return data;

  const filtered = products
    .map(p => {
      let total = 0, reserved = 0;
      for (const wh of sel) {
        const bw = p.by_warehouse?.[wh];
        if (bw) { total += bw.total; reserved += bw.reserved; }
      }
      total    = Math.round(total    * 100) / 100;
      reserved = Math.round(reserved * 100) / 100;
      return { ...p, total, reserved, available: Math.round((total - reserved) * 100) / 100 };
    })
    .filter(p => p.total > 0)
    .sort((a, b) => b.total - a.total);

  const stats = {
    totalProducts:  filtered.length,
    totalQty:       Math.round(filtered.reduce((s, p) => s + p.total,     0) * 100) / 100,
    totalReserved:  Math.round(filtered.reduce((s, p) => s + p.reserved,  0) * 100) / 100,
    totalAvailable: Math.round(filtered.reduce((s, p) => s + p.available, 0) * 100) / 100,
  };

  return { stats, products: filtered };
}

// ── Stock Overview (sin producto seleccionado) ────────────────────────────────
async function loadStockOverview() {
  setStockLoading(true);
  try {
    const data = await api('/api/stock/overview');
    state.overviewData = data;
    const filtered = filterOverviewData(data);
    renderOverview(filtered);
  } catch (e) {
    showToast('Error al cargar overview: ' + e.message, 'error');
  } finally {
    setStockLoading(false);
  }
}

function renderOverview(data) {
  const { stats, products } = data;

  setKpi('kpi-total',     fmt(stats.totalQty),       'Unidades en stock');
  setKpi('kpi-available', fmt(stats.totalAvailable),  'Disponibles');
  setKpi('kpi-reserved',  fmt(stats.totalReserved),   'Reservadas');
  setKpi('kpi-products',  stats.totalProducts,        'Productos con stock');

  renderOverviewCharts(products.slice(0, 10));
  renderOverviewTable(products);
}

function renderOverviewCharts(products) {
  const labels = products.map(p => truncate(p.name, 22));

  destroyChart('barChart');
  const ctx = $('#bar-chart')?.getContext('2d');
  if (ctx) {
    state.charts.barChart = new Chart(ctx, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { label: 'Disponible', data: products.map(p => p.available), backgroundColor: 'rgba(63,185,80,.75)', borderRadius: 4 },
          { label: 'Reservado',  data: products.map(p => p.reserved),  backgroundColor: 'rgba(210,153,34,.75)', borderRadius: 4 },
        ],
      },
      options: barChartOptions(),
    });
  }

  destroyChart('pieChart');
  const ctx2 = $('#pie-chart')?.getContext('2d');
  if (ctx2) {
    const totalAv  = products.reduce((s, p) => s + p.available, 0);
    const totalRes = products.reduce((s, p) => s + p.reserved,  0);
    state.charts.pieChart = new Chart(ctx2, {
      type: 'doughnut',
      data: {
        labels: ['Disponible', 'Reservado'],
        datasets: [{ data: [totalAv, totalRes], backgroundColor: ['rgba(63,185,80,.8)', 'rgba(210,153,34,.8)'], borderColor: '#1c2129', borderWidth: 2 }],
      },
      options: doughnutOptions(),
    });
  }
}

function renderOverviewTable(products) {
  const tbody = $('#stock-tbody');
  $('#table-badge').textContent = products.length + ' productos';

  if (!products.length) {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text3);padding:30px">Sin datos</td></tr>';
    return;
  }
  // p.id aquí ya es el product.template id (corregido en server)
  tbody.innerHTML = products.map(p => `
    <tr>
      <td>
        <span style="color:var(--accent);cursor:pointer" onclick="selectProductFromTable(${p.id},'${escHtml(p.name)}')">${escHtml(p.name)}</span>
      </td>
      <td class="num">${fmt(p.total)}</td>
      <td class="num">${fmt(p.available)}</td>
      <td class="num">${fmt(p.reserved)}</td>
      <td class="num">${stockPill(p.available, p.total)}</td>
    </tr>
  `).join('');
}

window.selectProductFromTable = (id, name) => selectProduct({ id, name });

// ── Product Stock ─────────────────────────────────────────────────────────────
async function loadProductStock() {
  if (!state.selectedProduct) return;
  setStockLoading(true);
  try {
    const data = await api(`/api/stock/product/${state.selectedProduct.id}`);
    state.stockData = data;
    const filtered = filterProductData(data);
    renderProductStock(filtered);
  } catch (e) {
    showToast('Error al cargar stock: ' + e.message, 'error');
  } finally {
    setStockLoading(false);
  }
}

function renderProductStock(data) {
  const { warehouses, total, reserved, available } = data;

  // KPIs calculados desde los datos (ya filtrados)
  setKpi('kpi-total',     fmt(total),            'Total en stock');
  setKpi('kpi-available', fmt(available),         'Disponibles');
  setKpi('kpi-reserved',  fmt(reserved),          'Reservadas');
  setKpi('kpi-products',  warehouses.length,      'Almacenes con stock');

  renderStockCharts(warehouses);
  renderProductTable(warehouses);
}

function renderStockCharts(warehouses) {
  const labels = warehouses.map(w => truncate(w.warehouse, 20));

  destroyChart('barChart');
  const ctx = $('#bar-chart')?.getContext('2d');
  if (ctx) {
    state.charts.barChart = new Chart(ctx, {
      type: 'bar',
      data: {
        labels,
        datasets: [
          { label: 'Disponible', data: warehouses.map(w => w.available), backgroundColor: 'rgba(63,185,80,.75)', borderRadius: 4 },
          { label: 'Reservado',  data: warehouses.map(w => w.reserved),  backgroundColor: 'rgba(210,153,34,.75)', borderRadius: 4 },
        ],
      },
      options: barChartOptions(),
    });
  }

  destroyChart('pieChart');
  const ctx2 = $('#pie-chart')?.getContext('2d');
  if (ctx2) {
    const colors = ['#4f8ef7','#3fb950','#d29922','#f85149','#a371f7','#39d353','#f0883e','#58a6ff'];
    state.charts.pieChart = new Chart(ctx2, {
      type: 'doughnut',
      data: {
        labels,
        datasets: [{ data: warehouses.map(w => w.total), backgroundColor: colors.slice(0, warehouses.length), borderColor: '#1c2129', borderWidth: 2 }],
      },
      options: doughnutOptions(),
    });
  }
}

function renderProductTable(warehouses) {
  const tbody = $('#stock-tbody');
  $('#table-badge').textContent = warehouses.length + ' almacenes';

  if (!warehouses.length) {
    tbody.innerHTML = '<tr><td colspan="5" style="text-align:center;color:var(--text3);padding:30px">Sin stock para este producto en los almacenes seleccionados</td></tr>';
    return;
  }
  tbody.innerHTML = warehouses.map(w => `
    <tr>
      <td><strong>${escHtml(w.warehouse)}</strong></td>
      <td class="num">${fmt(w.total)}</td>
      <td class="num">${fmt(w.available)}</td>
      <td class="num">${fmt(w.reserved)}</td>
      <td class="num">${stockPill(w.available, w.total)}</td>
    </tr>
  `).join('');
}

// ── Chart options ─────────────────────────────────────────────────────────────
function barChartOptions() {
  return {
    responsive: true, maintainAspectRatio: false,
    plugins: {
      legend: { labels: { color: '#8b949e', font: { size: 12 } } },
      tooltip: { mode: 'index', intersect: false },
    },
    scales: {
      x: { ticks: { color: '#6e7681', font: { size: 11 } }, grid: { color: '#21262d' } },
      y: { ticks: { color: '#6e7681', font: { size: 11 } }, grid: { color: '#21262d' } },
    },
  };
}

function doughnutOptions() {
  return {
    responsive: true, maintainAspectRatio: false,
    plugins: {
      legend: { position: 'bottom', labels: { color: '#8b949e', font: { size: 11 }, padding: 14, boxWidth: 12 } },
      tooltip: {
        callbacks: {
          label: ctx => {
            const total = ctx.dataset.data.reduce((a, b) => a + b, 0);
            const pct   = total ? ((ctx.raw / total) * 100).toFixed(1) : 0;
            return ` ${fmt(ctx.raw)} (${pct}%)`;
          },
        },
      },
    },
    cutout: '62%',
  };
}

function destroyChart(key) {
  if (state.charts[key]) { state.charts[key].destroy(); delete state.charts[key]; }
}

// ── Loading state ─────────────────────────────────────────────────────────────
function setStockLoading(on) {
  const overlay = $('#loading-overlay');
  if (overlay) overlay.style.display = on ? 'flex' : 'none';
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function fmt(n) {
  if (n == null) return '–';
  return new Intl.NumberFormat('es-PE', { maximumFractionDigits: 2 }).format(n);
}
function truncate(s, n) { return s.length > n ? s.slice(0, n) + '…' : s; }
function escHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c])); }

function setKpi(id, value, sub) {
  const el = $(`#${id}`);
  if (!el) return;
  el.querySelector('.kpi-value').textContent = value;
  if (sub) el.querySelector('.kpi-sub').textContent = sub;
}

function stockPill(available, total) {
  if (total === 0) return '<span class="pill pill-red">Sin stock</span>';
  const pct = (available / total) * 100;
  if (pct >= 70) return `<span class="pill pill-green">${fmt(pct)}% disp.</span>`;
  if (pct >= 30) return `<span class="pill pill-orange">${fmt(pct)}% disp.</span>`;
  return `<span class="pill pill-red">${fmt(pct)}% disp.</span>`;
}

// ── Init ──────────────────────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', () => {
  Chart.defaults.color = '#8b949e';
  initNav();
  switchTab('stock');
  initStockTab();
});
