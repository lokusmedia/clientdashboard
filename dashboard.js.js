// ===== CONFIGURATION =====
const REGISTRY_URL = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vQL2f_sXBEqlYpC6_R40ot6nneA_5t_izBDTO-fDUVE49lVZZlIJ-UxTlDsQRIDQxl_CawgM3utvres/pub?gid=902655156&single=true&output=csv';
const CORS_PROXY = 'https://corsproxy.io/?';

// ===== STATE =====
let RAW = [], FILT = [];
let spendChart, roasChart, pieChart, sparkS, sparkR, sparkRo, sparkP;

// ===== HELPERS =====
const fmt2 = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const money = v => (v == null || isNaN(v)) ? '—' : '$' + fmt2.format(+v);
const num = v => (v == null || isNaN(v)) ? '—' : fmt2.format(+v);
function ymdLocal(d) {
    if (!(d instanceof Date) || isNaN(d)) return null;
    return d.toISOString().slice(0, 10);
}
function showOk(m) { const el = document.getElementById('ok'); el.textContent = m; el.style.display = 'block'; document.getElementById('err').style.display = 'none'; }
function showErr(m) { const el = document.getElementById('err'); el.textContent = m; el.style.display = 'block'; document.getElementById('ok').style.display = 'none'; }
function escapeHtml(s) { return String(s).replace(/[&<>"']/g, m => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[m])); }

function parseDateFlexible(s) {
    if (s == null) return null;
    const t = String(s).trim();
    const m = /^([0-9]{4})-([0-9]{2})-([0-9]{2})/.exec(t);
    if (m) { return new Date(+m[1], +m[2] - 1, +m[3]); }
    const d1 = new Date(t); if (!isNaN(d1)) return new Date(d1.getFullYear(), d1.getMonth(), d1.getDate());
    return null;
}
function parseNumFlexible(v) {
    if (v == null || v === '') return 0;
    if (typeof v === 'number' && isFinite(v)) return v;
    let s = String(v).trim().replace(/[^0-9.,\-]/g, '');
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    const n = Number(s); return isFinite(n) ? n : 0;
}

// ===== DATA FETCHING & PARSING =====
async function fetchCsv(url) {
    const finalUrl = CORS_PROXY + encodeURIComponent(url + '&cb=' + Date.now());
    const res = await fetch(finalUrl, { mode: 'cors' });
    if (!res.ok) throw new Error(`HTTP Error: ${res.status}`);
    return await res.text();
}

function parseCsv(text) {
    const res = Papa.parse(text, { header: true, dynamicTyping: false, skipEmptyLines: true });
    if (res.errors.length) console.warn("Parsing errors:", res.errors);
    
    return res.data.map(r => {
        const lower = Object.fromEntries(Object.entries(r).map(([k, v]) => [String(k).toLowerCase().trim(), v]));
        const d = parseDateFlexible(lower['date_start']);
        if (!d) return null;
        return {
            date: d,
            platform: String(lower['platform'] || 'N/A'),
            campaign_id: String(lower['campaign_id'] || ''),
            campaign_name: String(lower['campaign_name'] || 'Unknown Campaign'),
            spend: parseNumFlexible(lower['spend']),
            clicks: parseNumFlexible(lower['clicks']),
            purchases: parseNumFlexible(lower['purchase']),
            purchase_value: parseNumFlexible(lower['purchase_value']), // IMPORTANT: This column is needed for Revenue/ROAS
            reach: parseNumFlexible(lower['reach']),
            impressions: parseNumFlexible(lower['impressions']),
            creative_url: '', // Add this column to your sheet if you have creative URLs
        };
    }).filter(Boolean).sort((a, b) => a.date - b.date);
}


// ===== FILTERING & DATA PROCESSING =====
function setPreset(p) {
    const now = new Date();
    let start = null, end = new Date(now);
    now.setHours(0, 0, 0, 0); end.setHours(0, 0, 0, 0);
    
    if (p === 'today') { start = now; }
    else if (p === '7') { start = new Date(now); start.setDate(start.getDate() - 6); }
    else if (p === '30') { start = new Date(now); start.setDate(start.getDate() - 29); }
    else if (p === 'mtd') { start = new Date(now.getFullYear(), now.getMonth(), 1); }
    else if (p === 'lastmonth') {
        end = new Date(now.getFullYear(), now.getMonth(), 0);
        start = new Date(end.getFullYear(), end.getMonth(), 1);
    }
    if (start && end) {
        document.getElementById('fromDate').value = ymdLocal(start);
        document.getElementById('toDate').value = ymdLocal(end);
        applyFilters();
    }
}

function applyFilters() {
    const fromStr = document.getElementById('fromDate').value;
    const toStr = document.getElementById('toDate').value;
    const from = fromStr ? new Date(fromStr + 'T00:00:00') : null;
    const to = toStr ? new Date(toStr + 'T00:00:00') : null;
    const camp = document.getElementById('campaignFilter').value;
    
    FILT = RAW.filter(r => {
        const d = r.date;
        const fromMatch = !from || d >= from;
        const toMatch = !to || d <= to;
        const campMatch = camp === '__ALL__' || r.campaign_name === camp;
        return fromMatch && toMatch && campMatch;
    });
    updateAll();
}

function fillCampaignFilter(rows) {
    const sel = document.getElementById('campaignFilter');
    if (sel.dataset.filled === '1') return;
    const currentVal = sel.value;
    sel.innerHTML = '<option value="__ALL__">All campaigns</option>';
    const seen = new Set();
    rows.forEach(r => {
        const n = r.campaign_name || 'Unknown';
        if (!seen.has(n)) {
            seen.add(n);
            const o = document.createElement('option');
            o.value = n; o.textContent = n;
            sel.appendChild(o);
        }
    });
    sel.value = currentVal;
    sel.dataset.filled = '1';
}

function groupDaily(rows) {
    const map = new Map();
    rows.forEach(r => {
        const k = ymdLocal(r.date);
        if (!k) return;
        const cur = map.get(k) || { spend: 0, rev: 0, purch: 0, clicks: 0, impr: 0, reach: 0 };
        // This logic correctly sums unique campaign spend per day
        cur.spend += r.spend || 0;
        cur.rev += r.purchase_value || 0;
        cur.purch += r.purchases || 0;
        cur.clicks += r.clicks || 0;
        cur.impr += r.impressions || 0;
        cur.reach += r.reach || 0;
        map.set(k, cur);
    });

    const uniqueCampaigns = [...new Set(rows.map(r => r.campaign_name))];
    const dailyData = new Map();

    uniqueCampaigns.forEach(campaign => {
        const campaignRows = rows.filter(r => r.campaign_name === campaign);
        const dayMaxSpend = new Map();
        campaignRows.forEach(r => {
            const k = ymdLocal(r.date);
            const currentMax = dayMaxSpend.get(k) || 0;
            if(r.spend > currentMax) {
                dayMaxSpend.set(k, r.spend);
            }
        });

        dayMaxSpend.forEach((spend, date) => {
            const day = dailyData.get(date) || { spend: 0, rev: 0, purch: 0, clicks: 0 };
            day.spend += spend;
            
            // For other metrics, we sum them up for the day across all campaigns
            const dayRows = rows.filter(r => ymdLocal(r.date) === date);
            day.rev = dayRows.reduce((acc, row) => acc + (row.purchase_value || 0), 0);
            day.purch = dayRows.reduce((acc, row) => acc + (row.purchases || 0), 0);
            day.clicks = dayRows.reduce((acc, row) => acc + (row.clicks || 0), 0);

            dailyData.set(date, day);
        });
    });

    const labels = Array.from(dailyData.keys()).sort();
    const spendArr = labels.map(d => dailyData.get(d).spend);
    const revArr = labels.map(d => dailyData.get(d).rev);
    const purchArr = labels.map(d => dailyData.get(d).purch);
    const clicksArr = labels.map(d => dailyData.get(d).clicks);
    const roasArr = labels.map((d, i) => (spendArr[i] ? revArr[i] / spendArr[i] : 0));
    
    return { labels, spend: spendArr, rev: revArr, roas: roasArr, purch: purchArr };
}

function getPeriodTotals(rows) {
    const campaignTotals = new Map();
    rows.forEach(r => {
        const name = r.campaign_name;
        const current = campaignTotals.get(name) || { spend: 0, rev: 0, purch: 0 };
        
        // Find the latest entry for this campaign on this date to get the cumulative spend
        const latestOnDate = rows.filter(row => row.campaign_name === name && ymdLocal(row.date) === ymdLocal(r.date))
                                 .sort((a,b) => b.spend - a.spend)[0];

        campaignTotals.set(name, {
            spend: latestOnDate.spend, // This is now the latest cumulative value
            rev: (current.rev + r.purchase_value), // Sum revenue over time
            purch: (current.purch + r.purchases) // Sum purchases over time
        });
    });

    let totalSpend = 0;
    let totalRev = 0;
    let totalPurch = 0;

    for (const totals of campaignTotals.values()) {
        totalSpend += totals.spend;
        totalRev += totals.rev;
        totalPurch += totals.purch;
    }

    return { spend: totalSpend, rev: totalRev, purch: totalPurch };
}


function getPeriodDeltas() {
    if (!FILT.length) return { spend: { delta: 0, sign: 0 }, rev: { delta: 0, sign: 0 }, purch: { delta: 0, sign: 0 }, roas: { delta: 0, sign: 0 } };

    const dates = [...new Set(FILT.map(r => r.date.getTime()))].sort();
    const start = new Date(dates[0]);
    const end = new Date(dates[dates.length - 1]);
    const days = (end - start) / (1000 * 3600 * 24) + 1;

    const prevEnd = new Date(start); prevEnd.setDate(prevEnd.getDate() - 1);
    const prevStart = new Date(prevEnd); prevStart.setDate(prevStart.getDate() - (days - 1));

    const camp = document.getElementById('campaignFilter').value;
    const inCamp = r => (camp === '__ALL__' || r.campaign_name === camp);

    const curRows = RAW.filter(r => inCamp(r) && r.date >= start && r.date <= end);
    const prevRows = RAW.filter(r => inCamp(r) && r.date >= prevStart && r.date <= prevEnd);

    const curTotals = getPeriodTotals(curRows);
    const prevTotals = getPeriodTotals(prevRows);

    const calcDelta = (cur, prev) => {
        if (!prev || prev === 0) return { delta: 0, sign: 0 };
        const change = (cur - prev) / prev;
        return { delta: change, sign: change > 0 ? 1 : (change < 0 ? -1 : 0) };
    };
    
    const roasCur = curTotals.spend ? curTotals.rev / curTotals.spend : 0;
    const roasPrev = prevTotals.spend ? prevTotals.rev / prevTotals.spend : 0;

    return {
        spend: calcDelta(curTotals.spend, prevTotals.spend),
        rev: calcDelta(curTotals.rev, prevTotals.rev),
        purch: calcDelta(curTotals.purch, prevTotals.purch),
        roas: calcDelta(roasCur, roasPrev)
    };
}


// ===== UI RENDERING =====
function updatePlatformInfo(rows) {
    if (!rows.length) return;
    const platform = rows[0].platform || 'N/A';
    document.getElementById('platformName').textContent = `${platform} Campaign Dashboard`;
    
    const logoEl = document.getElementById('platformLogo');
    // Simple logic to pick a logo. You can expand this.
    if (platform.toLowerCase().includes('meta') || platform.toLowerCase().includes('facebook')) {
        logoEl.src = 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Meta-Logo.png';
        logoEl.style.display = 'inline';
    } else {
        logoEl.style.display = 'none';
    }
}

function updateBigBlocks() {
    const { rows: dayRows, key } = (() => {
        if (!FILT.length) return { rows: [], key: null };
        const lastDate = FILT.reduce((max, r) => r.date > max ? r.date : max, FILT[0].date);
        const key = ymdLocal(lastDate);
        return { rows: FILT.filter(r => ymdLocal(r.date) === key), key };
    })();
    
    const totalReach = dayRows.reduce((s, r) => s + (r.reach || 0), 0);
    const totalClicks = dayRows.reduce((s, r) => s + (r.clicks || 0), 0);
    const totalSpend = dayRows.reduce((s, r) => s + (r.spend || 0), 0);
    const cpc = totalClicks ? totalSpend / totalClicks : 0;

    document.getElementById('reachBig').textContent = num(totalReach);
    document.getElementById('visitorsBig').textContent = num(totalClicks);
    document.getElementById('cpcBig').textContent = money(cpc);
    const caption = key ? `as of ${key}` : '—';
    document.getElementById('reachCap').textContent = caption;
    document.getElementById('clicksCap').textContent = caption;
    document.getElementById('cpcCap').textContent = caption;
}

function updateKPIs() {
    const totals = getPeriodTotals(FILT);
    const roasAvg = totals.spend ? totals.rev / totals.spend : 0;

    document.getElementById('kSpend').textContent = money(totals.spend);
    document.getElementById('kRev').textContent = money(totals.rev);
    document.getElementById('kPurch').textContent = num(totals.purch);
    document.getElementById('kRoas').textContent = isFinite(roasAvg) ? fmt2.format(roasAvg) : '—';

    const deltas = getPeriodDeltas();
    const f = x => (x.sign === 0 ? '—' : (x.sign > 0 ? '+' : '') + fmt2.format(x.delta * 100) + '%');
    const cls = x => (x.sign >= 0 ? 'text-green-400' : 'text-red-400');
    
    document.getElementById('kSpendDelta').className = cls(deltas.spend); document.getElementById('kSpendDelta').textContent = f(deltas.spend);
    document.getElementById('kRevDelta').className = cls(deltas.rev); document.getElementById('kRevDelta').textContent = f(deltas.rev);
    document.getElementById('kPurchDelta').className = cls(deltas.purch); document.getElementById('kPurchDelta').textContent = f(deltas.purch);
    document.getElementById('kRoasDelta').className = cls(deltas.roas); document.getElementById('kRoasDelta').textContent = f(deltas.roas);
}

function updateCharts() {
    const g = groupDaily(FILT);
    document.getElementById('spendPts').textContent = g.labels.length + ' pts';
    document.getElementById('roasPts').textContent = g.labels.length + ' pts';

    const chartOptions = (title) => ({
        responsive: true, maintainAspectRatio: false,
        scales: { x: { ticks: { color: '#9fb3c8' } }, y: { beginAtZero: true, ticks: { color: '#9fb3c8' }, grid: { color: 'rgba(255,255,255,0.08)' } } },
        plugins: { legend: { labels: { color: '#d8ecff' } } }
    });

    if (spendChart) spendChart.destroy();
    if (g.labels.length) {
        spendChart = new Chart(document.getElementById('chartSpend').getContext('2d'), {
            type: 'bar',
            data: { labels: g.labels, datasets: [{ label: 'Spend', data: g.spend, backgroundColor: 'rgba(34,211,238,0.35)', borderColor: '#22d3ee' }] },
            options: chartOptions('Daily Spend')
        });
    }

    if (roasChart) roasChart.destroy();
    if (g.labels.length) {
        roasChart = new Chart(document.getElementById('chartRoas').getContext('2d'), {
            type: 'line',
            data: { labels: g.labels, datasets: [{ label: 'ROAS', data: g.roas, borderColor: '#22d3ee', backgroundColor: 'rgba(34,211,238,0.15)', tension: 0.3 }] },
            options: chartOptions('Daily ROAS')
        });
    }

    const byCamp = new Map();
    const campaignTotals = getPeriodTotals(FILT); // Using corrected totals
    FILT.forEach(r => {
        const name = r.campaign_name || 'Unknown';
        const spend = (byCamp.get(name) || 0) + r.spend;
        byCamp.set(name, spend);
    });

    const names = Array.from(byCamp.keys());
    const vals = Array.from(byCamp.values());
    document.getElementById('pieInfo').textContent = names.length ? `${names.length} campaigns` : 'No data';
    if (pieChart) pieChart.destroy();
    if (names.length) {
        const colors = ['#22d3ee', '#3b82f6', '#67e8f9', '#60a5fa', '#06b6d4', '#93c5fd'];
        pieChart = new Chart(document.getElementById('chartPie').getContext('2d'), {
            type: 'pie',
            data: { labels: names, datasets: [{ data: vals, backgroundColor: colors, borderColor: 'rgba(0,0,0,0)' }] },
            options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: 'bottom', labels: { color: '#d8ecff' } } } }
        });
    }
}

function updatePerfCards() {
    const wrap = document.getElementById('perfCards');
    wrap.innerHTML = '';
    const totals = getPeriodTotals(FILT); // This function gives us final numbers per campaign
    const campaignData = new Map();

    FILT.forEach(r => {
      const name = r.campaign_name;
      if (!campaignData.has(name)) {
        campaignData.set(name, { spend: 0, rev: 0, purch: 0, clicks: 0, impr: 0 });
      }
      const data = campaignData.get(name);
      data.rev += r.purchase_value || 0;
      data.purch += r.purchases || 0;
      data.clicks += r.clicks || 0;
      data.impr += r.impressions || 0;
    });

    // Get the final spend for each campaign
    const campaignSpend = new Map();
    [...new Set(FILT.map(r => r.campaign_name))].forEach(name => {
        const campaignRows = FILT.filter(r => r.campaign_name === name);
        const latestRow = campaignRows.sort((a,b) => b.date - a.date)[0];
        campaignSpend.set(name, latestRow ? latestRow.spend : 0);
    });

    const rows = Array.from(campaignData.entries()).map(([name, v]) => {
        const spend = campaignSpend.get(name) || 0;
        return {
            name,
            spend,
            rev: v.rev,
            purch: v.purch,
            clicks: v.clicks,
            impr: v.impr,
            roas: spend ? v.rev / spend : 0,
            cpc: v.clicks ? spend / v.clicks : 0,
            ctr: v.impr ? v.clicks / v.impr : 0,
        };
    }).filter(r => r.spend >= 50).sort((a, b) => b.roas - a.roas).slice(0, 20);

    rows.forEach(r => {
        const roasClass = r.roas >= 2 ? 'good' : (r.roas > 0 && r.roas < 1 ? 'bad' : '');
        const thumb = `<div class="thumb" style="display:flex;align-items:center;justify-content:center;color:#9fb3c8">—</div>`; // Simplified
        const el = document.createElement('div');
        el.className = 'card-row';
        el.innerHTML = `
            ${thumb}
            <div>
              <div class="title" title="${escapeHtml(r.name)}">${escapeHtml(r.name)}</div>
              <div class="pills">
                <span class="pill ${roasClass}">ROAS<strong>${isFinite(r.roas) ? fmt2.format(r.roas) : '—'}</strong></span>
                <span class="pill">Spend<strong>${money(r.spend)}</strong></span>
                <span class="pill">Rev<strong>${money(r.rev)}</strong></span>
                <span class="pill">Purch<strong>${num(r.purch)}</strong></span>
                <span class="pill">CTR<strong>${r.ctr ? fmt2.format(r.ctr * 100) + '%' : '—'}</strong></span>
                <span class="pill">CPC<strong>${r.cpc ? '$' + fmt2.format(r.cpc) : '—'}</strong></span>
              </div>
            </div>`;
        wrap.appendChild(el);
    });
}

function updateAll() {
    document.getElementById('rowCount').textContent = FILT.length + ' rows';
    updateBigBlocks();
    updateKPIs();
    updateCharts();
    updatePerfCards();
}

// ===== INITIALIZATION =====
async function initializeDashboard() {
    try {
        const urlParams = new URLSearchParams(window.location.search);
        const clientId = urlParams.get('client');
        if (!clientId) throw new Error('Client ID not found in URL. Please add "?client=your_client_id" to the link.');

        showOk('Fetching client registry...');
        const registryCsv = await fetchCsv(REGISTRY_URL);
        const registry = Papa.parse(registryCsv, { header: true }).data;
        
        const clientInfo = registry.find(r => r.ClientID === clientId);
        if (!clientInfo || !clientInfo.SheetURL) throw new Error(`Client "${clientId}" not found in the registry.`);

        showOk(`Loading data for ${clientId}...`);
        const dataCsv = await fetchCsv(clientInfo.SheetURL);
        RAW = parseCsv(dataCsv);

        document.getElementById('updatedAt').textContent = 'Updated ' + new Date().toLocaleTimeString();
        setPreset('30'); // Default to last 30 days
        fillCampaignFilter(RAW);
        applyFilters();
        updatePlatformInfo(RAW);
        showOk(`Loaded ${RAW.length} rows.`);

    } catch (e) {
        showErr('Failed to initialize dashboard: ' + (e?.message || e));
        console.error(e);
    }
}

// Event Listeners
document.getElementById('applyFilters').addEventListener('click', applyFilters);
document.querySelectorAll('[data-preset]').forEach(btn => btn.addEventListener('click', (e) => setPreset(e.currentTarget.getAttribute('data-preset'))));

// Start the app
document.addEventListener('DOMContentLoaded', initializeDashboard);