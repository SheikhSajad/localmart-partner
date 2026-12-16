/* LocalMart Partner — store owner & admin web panel
   Plain JS + Supabase. No build step: host the folder as-is (GitHub Pages). */
{
const CFG = window.LM_CONFIG || {};
const DEMO = !CFG.supabaseUrl || !CFG.supabaseAnonKey;

/* ---------------- helpers ---------------- */
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const inr = v => '₹' + Number(v || 0).toLocaleString('en-IN', {maximumFractionDigits: 2});
const num = v => v === '' || v == null ? null : Number(v);
const ago = d => { const s = (Date.now() - new Date(d)) / 1000;
  if (s < 60) return 'just now'; if (s < 3600) return Math.floor(s / 60) + ' min ago';
  if (s < 86400) return Math.floor(s / 3600) + ' h ago';
  return new Date(d).toLocaleDateString('en-IN', {day: 'numeric', month: 'short'}); };
const clock = d => new Date(d).toLocaleTimeString('en-IN', {hour: 'numeric', minute: '2-digit'});
const isToday = d => new Date(d).toDateString() === new Date().toDateString();
const initials = s => String(s || '?').split(/\s+/).map(w => w.replace(/[^\p{L}\p{N}]/gu, '')).filter(Boolean).slice(0, 2).map(w => w[0]).join('').toUpperCase();
const hue = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
const errMsg = e => e?.message || String(e);

const IC = {
  orders: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  box: '<path d="M3 7l9-4 9 4-9 4-9-4z"/><path d="M3 7v10l9 4 9-4V7M12 11v10"/>',
  store: '<path d="M4 9l1.2-5h13.6L20 9M4 9v11h16V9M4 9h16M9.5 20v-6h5v6"/>',
  shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>', plus: '<path d="M12 5v14M5 12h14"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2"/>',
  copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 012-2h10"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/>', upload: '<path d="M12 16V4M7 9l5-5 5 5M4 20h16"/>',
  out: '<path d="M15 4h3a2 2 0 012 2v12a2 2 0 01-2 2h-3M10 17l5-5-5-5M15 12H3"/>',
  pin: '<path d="M12 21s-7-6.4-7-11.8a7 7 0 0114 0C19 14.6 12 21 12 21z"/><circle cx="12" cy="9.3" r="2.5"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', bike: '<circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M6 17l4-7h5l3 7M10 10L9 7H7M15 10l2-3h2"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>', bell: '<path d="M6 16V11a6 6 0 0112 0v5l2 2H4zM10 20a2 2 0 004 0"/>'
};
const ic = (n, s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${IC[n]}</svg>`;
const thumb = (url, name, cls = 'th') => url
  ? `<img class="${cls}" src="${esc(url)}" alt="" loading="lazy">`
  : `<div class="${cls}" style="background:hsl(${hue(name)} 55% 52%)">${esc(initials(name))}</div>`;

const STATUS = {placed: 'New', accepted: 'Accepted', packed: 'Packed', out_for_delivery: 'Out for delivery', delivered: 'Delivered', cancelled: 'Cancelled'};
const FLOW = ['placed', 'accepted', 'packed', 'out_for_delivery', 'delivered'];
const NEXT = {placed: ['accepted', 'Accept order'], accepted: ['packed', 'Mark packed'], packed: ['out_for_delivery', 'Send for delivery'], out_for_delivery: ['delivered', 'Mark delivered']};
const TABS = [
  ['new', 'New', o => o.status === 'placed'],
  ['prep', 'Preparing', o => o.status === 'accepted' || o.status === 'packed'],
  ['way', 'Out for delivery', o => o.status === 'out_for_delivery'],
  ['done', 'Delivered', o => o.status === 'delivered'],
  ['cx', 'Cancelled', o => o.status === 'cancelled'],
];

/* ---------------- data layer: Supabase ---------------- */
function supaApi() {
  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {db: {schema: CFG.schema || 'public'}});
  const q = async p => { const {data, error} = await p; if (error) throw error; return data; };
  return {
    async user() { return (await sb.auth.getSession()).data.session?.user || null; },
    async signIn(email, password) { const {error} = await sb.auth.signInWithPassword({email, password}); if (error) throw error; },
    async signOut() { await sb.auth.signOut(); },
    async signUp(email, password, meta) {
      const {data, error} = await sb.auth.signUp({email, password, options: {data: meta}});
      if (error) throw error;
      if (data.session) await sb.from('profiles').update({full_name: meta.full_name, phone: meta.phone}).eq('id', data.user.id);
      return !!data.session;
    },
    registerStore: d => q(sb.rpc('register_store', {p_name: d.name, p_locality: d.locality || '', p_address: d.address || '', p_phone: d.phone || ''})),
    async me() {
      const u = (await sb.auth.getUser()).data.user;
      const prof = await q(sb.from('profiles').select('role').eq('id', u.id).maybeSingle());
      const mem = await q(sb.from('store_members').select('role, stores(*)').eq('user_id', u.id).in('role', ['owner', 'staff']));
      return {email: u.email, role: prof?.role || 'customer', meta: u.user_metadata || {}, stores: mem.map(m => m.stores).filter(Boolean)};
    },
    allStores: () => q(sb.from('stores').select('*').order('created_at')),
    createStore: s => q(sb.from('stores').insert(s).select().single()),
    updateStore: (id, patch) => q(sb.from('stores').update(patch).eq('id', id).select().single()),
    categories: () => q(sb.from('categories').select('*').eq('is_active', true).order('sort_order')),
    products: sid => q(sb.from('products').select('*').eq('store_id', sid).order('name').limit(5000)),
    saveProduct(p) { const {id, ...r} = p;
      return id ? q(sb.from('products').update(r).eq('id', id).select().single())
                : q(sb.from('products').insert(r).select().single()); },
    deleteProduct: id => q(sb.from('products').delete().eq('id', id)),
    bulkProducts: rows => q(sb.from('products').insert(rows).select()),
    async upload(sid, file) {
      const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '');
      const path = `${sid}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
      const {error} = await sb.storage.from(CFG.bucket || 'product-images').upload(path, file, {contentType: file.type, cacheControl: '31536000'});
      if (error) throw error;
      return sb.storage.from(CFG.bucket || 'product-images').getPublicUrl(path).data.publicUrl;
    },
    orders(sid, days = 30) {
      let r = sb.from('orders').select('*, stores(name), order_items(*), order_events(status, created_at)')
        .gte('created_at', new Date(Date.now() - days * 864e5).toISOString())
        .order('created_at', {ascending: false}).limit(1000);
      if (sid) r = r.eq('store_id', sid);
      return q(r);
    },
    order: id => q(sb.from('orders').select('*, stores(name), order_items(*), order_events(status, created_at)').eq('id', id).single()),
    setStatus: (id, s) => q(sb.rpc('update_order_status', {p_order_id: id, p_status: s})),
    cancel: (id, reason) => q(sb.rpc('cancel_order', {p_order_id: id, p_reason: reason})),
    subscribe(sid, cb) {
      const opt = {event: '*', schema: CFG.schema || 'public', table: 'orders'};
      if (sid) opt.filter = `store_id=eq.${sid}`;
      const ch = sb.channel('orders-' + (sid || 'all')).on('postgres_changes', opt, p => cb(p.eventType, p.new)).subscribe();
      return () => sb.removeChannel(ch);
    },
    addMember: (sid, email) => q(sb.rpc('admin_add_store_member', {p_store_id: sid, p_email: email})),
    members: () => q(sb.rpc('admin_store_members')),
    riders: sid => q(sb.rpc('store_riders', {p_store_id: sid})),
    addRider: (sid, email) => q(sb.rpc('store_add_rider', {p_store_id: sid, p_email: email})),
    removeRider: (sid, uid) => q(sb.rpc('store_remove_rider', {p_store_id: sid, p_user_id: uid})),
    assignRider: (oid, uid) => q(sb.rpc('assign_rider', {p_order_id: oid, p_rider_id: uid})),
    settle: (sid, uid) => q(sb.rpc('settle_rider_cash', {p_store_id: sid, p_rider_id: uid})),
  };
}

/* ---------------- data layer: demo (in memory) ---------------- */
function demoApi() {
  const id = () => Math.random().toString(36).slice(2, 10);
  const now = Date.now(), min = 6e4;
  const cats = ['Atta, Rice & Dal', 'Oil & Ghee', 'Masala & Spices', 'Dairy & Bread', 'Snacks & Biscuits', 'Tea & Kahwa', 'Cleaning', 'Personal Care']
    .map((n, i) => ({id: 'c' + (i + 1), name: n, sort_order: i}));
  const S1 = {id: 's1', name: 'Needs Store', description: 'Your neighbourhood departmental store', phone: '9906000000', address: 'Main Market', locality: 'Kreeri',
    is_open: true, is_active: true, min_order: 100, delivery_fee: 20, free_delivery_above: 499, delivery_eta_minutes: 30, commission_percent: 0, logo_url: null};
  const stores = [S1,
    {id: 's2', name: 'Al-Noor Provision Store', locality: 'Wagoora', phone: '', is_open: false, is_active: false, min_order: 150, delivery_fee: 25, free_delivery_above: 599, delivery_eta_minutes: 40, commission_percent: 0},
    {id: 's3', name: 'Kreeri Fresh Bakery', locality: 'Kreeri', phone: '', is_open: false, is_active: false, min_order: 80, delivery_fee: 15, free_delivery_above: null, delivery_eta_minutes: 25, commission_percent: 0}];
  const P = [['c1','Aashirvaad Whole Wheat Atta','5 kg',310,289,25],['c1','Basmati Rice','1 kg',140,125,40],['c1','Rajma (Kidney Beans)','1 kg',180,165,null],['c1','Moong Dal','1 kg',160,149,3],
    ['c2','Mustard Oil','1 L',185,170,30],['c2','Desi Ghee','500 ml',330,315,2],['c2','Refined Sunflower Oil','1 L',165,152,18],['c3','Turmeric Powder','200 g',60,55,null],
    ['c3','Kashmiri Red Chilli Powder','200 g',110,99,null],['c3','Fennel Powder (Saunf)','100 g',45,45,0],['c4','Bread (White)','400 g',45,45,20],['c4','Butter','100 g',60,58,12],
    ['c5','Parle-G Biscuits','800 g',100,95,null],['c5','Kashmiri Kulcha (6 pc)','6 pc',60,55,15],['c6','Lipton Green Label Tea','500 g',290,270,18],['c6','Kahwa Mix','100 g',150,135,9],
    ['c7','Surf Excel Detergent','1 kg',145,138,null],['c7','Vim Dishwash Bar (3 pc)','3 pc',30,28,40],['c8','Lifebuoy Soap (pack of 4)','4 pc',150,139,null],['c8','Colgate Toothpaste','200 g',120,110,22]];
  const products = P.map(p => ({id: id(), store_id: 's1', category_id: p[0], name: p[1], unit: p[2], mrp: p[3], price: p[4], stock: p[5], is_available: p[1] !== 'Fennel Powder (Saunf)', image_url: null, description: null}));
  const people = [['Sheikh Sajad', 'Ward 4, Main Road', 'Jamia Masjid', 'Kreeri'], ['Mir Aadil', 'House 22, Gund Mohalla', 'Govt School', 'Kreeri'], ['Rubeena Akhter', 'Near Bus Stand', '', 'Kreeri'],
    ['Bilal Ahmad', 'Lane 3, Nowpora', 'Apple orchard gate', 'Wagoora'], ['Insha Jan', 'Shah Colony', 'Ziyarat', 'Kreeri'], ['Tariq Hussain', 'Bagh-e-Mehtab', '', 'Kreeri'], ['Asif Lone', 'Hanjiwera road', 'Petrol pump', 'Kreeri']];
  let no = 1018;
  const mk = (pi, minsAgo, status, picks, note) => {
    const items = picks.map(([i, q]) => { const p = products[i]; return {name: p.name, unit: p.unit, image_url: null, price: p.price, mrp: p.mrp, qty: q, line_total: p.price * q}; });
    const it = items.reduce((s, i) => s + i.line_total, 0), fee = it >= 499 ? 0 : 20, t0 = now - minsAgo * min;
    const ev = FLOW.slice(0, status === 'cancelled' ? 1 : FLOW.indexOf(status) + 1).map((s, k) => ({status: s, created_at: new Date(t0 + k * 4 * min).toISOString()}));
    if (status === 'cancelled') ev.push({status: 'cancelled', created_at: new Date(t0 + 3 * min).toISOString()});
    const [n, l, lm, loc] = people[pi];
    return {id: id(), order_no: ++no, store_id: 's1', stores: {name: 'Needs Store'}, status, created_at: new Date(t0).toISOString(),
      address: {full_name: n, phone: '99060' + String(10000 + pi * 7311).slice(0, 5), line1: l, landmark: lm, locality: loc},
      items_total: it, delivery_fee: fee, grand_total: it + fee, commission_amount: 0, payment_method: 'cod', note: note || null,
      cancel_reason: status === 'cancelled' ? 'Customer not reachable' : null, order_items: items, order_events: ev};
  };
  const orders = [
    mk(3, 60 * 26, 'delivered', [[0, 1], [4, 1]]), mk(5, 60 * 24, 'delivered', [[12, 2], [14, 1]]), mk(6, 60 * 22, 'cancelled', [[1, 2]]),
    mk(2, 190, 'delivered', [[10, 2], [11, 1], [3, 1]]), mk(4, 95, 'delivered', [[18, 1], [19, 1], [16, 1]]),
    mk(1, 34, 'out_for_delivery', [[0, 1], [5, 1], [14, 1]], 'Call before coming'), mk(5, 18, 'packed', [[13, 2], [10, 1]]),
    mk(0, 9, 'accepted', [[1, 2], [8, 1], [7, 1]]), mk(2, 2, 'placed', [[0, 2], [4, 1], [5, 1], [14, 1], [1, 1]], 'Please send fresh bread if available'),
  ].reverse();
  const riders = [{user_id: 'r1', email: 'bilal.delivery@gmail.com', full_name: 'Bilal Ahmad', phone: '9906011111'},
    {user_id: 'r2', email: 'faisal.kreeri@gmail.com', full_name: 'Faisal Mir', phone: '9906022222'}];
  orders.forEach(o => {
    if (o.status === 'delivered') { o.rider_id = 'r1'; o.cash_collected = o.grand_total; o.cash_settled = !isToday(o.created_at); o.delivered_at = o.created_at; }
    if (o.status === 'out_for_delivery') o.rider_id = 'r1';
    if (o.status === 'packed') o.rider_id = 'r2';
  });
  let listener = null;
  const wait = (ms = 220) => new Promise(r => setTimeout(r, ms));
  const findOrder = oid => { const o = orders.find(x => x.id === oid); if (!o) throw new Error('Order not found'); return o; };
  const push = o => listener && listener('UPDATE', o);
  return {
    demo: true,
    async user() { try { return sessionStorage.getItem('lm_demo') ? {email: 'needs@sbnapps.com'} : null; } catch (_) { return null; } },
    async signIn(email) { await wait(400); try { sessionStorage.setItem('lm_demo', email || '1'); } catch (_) {} },
    async signOut() { try { sessionStorage.removeItem('lm_demo'); } catch (_) {} },
    async signUp() { try { sessionStorage.setItem('lm_demo', '1'); } catch (_) {} return true; },
    async registerStore(d) { await wait(400); const n = {...S1, id: id(), name: d.name, locality: d.locality, phone: d.phone, is_active: false, is_open: false}; stores.push(n); return n.id; },
    async me() { return {email: 'needs@sbnapps.com', role: 'admin', stores: [S1]}; },
    async allStores() { return stores.map(s => ({...s})); },
    async createStore(s) { const n = {id: id(), is_open: false, is_active: false, min_order: 0, delivery_fee: 0, delivery_eta_minutes: 30, commission_percent: 0, ...s}; stores.push(n); return n; },
    async updateStore(sid, patch) { const s = stores.find(x => x.id === sid); Object.assign(s, patch); await wait(); return {...s}; },
    async categories() { return cats; },
    async products(sid) { return products.filter(p => p.store_id === sid).sort((a, b) => a.name.localeCompare(b.name)).map(p => ({...p})); },
    async saveProduct(p) { await wait(); if (p.id) { const x = products.find(y => y.id === p.id); Object.assign(x, p); return {...x}; } const n = {...p, id: id()}; products.push(n); return n; },
    async deleteProduct(pid) { const i = products.findIndex(x => x.id === pid); if (i >= 0) products.splice(i, 1); },
    async bulkProducts(rows) { await wait(600); const out = rows.map(r => ({...r, id: id()})); products.push(...out); return out; },
    async upload(_, file) { return await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(file); }); },
    async orders(sid) { return orders.filter(o => !sid || o.store_id === sid).map(o => structuredClone(o)); },
    async order(oid) { return structuredClone(findOrder(oid)); },
    async setStatus(oid, s) { await wait(); const o = findOrder(oid); o.status = s; if (s === 'delivered') { o.delivered_at = new Date().toISOString(); o.cash_collected = o.grand_total; } o.order_events.push({status: s, created_at: new Date().toISOString()}); push(o); },
    async cancel(oid, reason) { await wait(); const o = findOrder(oid); o.status = 'cancelled'; o.cancel_reason = reason; o.order_events.push({status: 'cancelled', created_at: new Date().toISOString()}); push(o); },
    subscribe(sid, cb) {
      listener = cb;
      const t = setTimeout(() => { const o = mk(6, 0, 'placed', [[2, 1], [6, 1], [15, 1], [17, 2]], 'Ring the bell twice'); orders.unshift(o); cb('INSERT', o); }, 14000);
      return () => { clearTimeout(t); listener = null; };
    },
    async addMember(sid, email) { await wait(); if (!/@/.test(email)) throw new Error('Enter a valid email'); },
    async members() { return [{store_id: 's1', email: 'needs@sbnapps.com', role: 'owner'}]; },
    async riders() { return riders.map(r => ({...r})); },
    async addRider(sid, email) { await wait(); if (!/@/.test(email)) throw new Error('Enter a valid email'); riders.push({user_id: id(), email, full_name: email.split('@')[0], phone: null}); },
    async removeRider(sid, uid) { const i = riders.findIndex(r => r.user_id === uid); if (i >= 0) riders.splice(i, 1); },
    async assignRider(oid, uid) { await wait(); const o = findOrder(oid); o.rider_id = uid; push(o); },
    async settle(sid, uid) { await wait(); let t = 0; orders.forEach(o => { if (o.rider_id === uid && o.status === 'delivered' && !o.cash_settled) { o.cash_settled = true; t += Number(o.cash_collected ?? o.grand_total); } }); return t; },
  };
}

const api = DEMO ? demoApi() : supaApi();

/* ---------------- state ---------------- */
const S = {me: null, store: null, page: 'orders', orders: [], products: [], cats: [], tab: 'new', q: '', cat: '', avail: '',
  overlay: null, freshIds: new Set(), unsub: null, adminStores: [], members: [], adminOrders: [], riders: []};

function toast(msg, kind = '', onClick) {
  const t = document.createElement('div'); t.className = 'toast ' + kind; t.innerHTML = msg;
  if (onClick) t.onclick = () => { onClick(); t.remove(); };
  $('#toasts').appendChild(t); setTimeout(() => t.remove(), kind === 'neworder' ? 9000 : 3200);
}
let actx;
function ding() {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    [880, 1175, 1568].forEach((f, i) => { const o = actx.createOscillator(), g = actx.createGain(); o.type = 'sine'; o.frequency.value = f;
      const t = actx.currentTime + i * .14; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.25, t + .01); g.gain.exponentialRampToValueAtTime(.001, t + .6);
      o.connect(g).connect(actx.destination); o.start(t); o.stop(t + .65); });
  } catch (_) {}
}
function setTitle() { const n = S.orders.filter(o => o.status === 'placed').length; document.title = (n ? `(${n}) ` : '') + 'LocalMart Partner'; }

/* ---------------- boot & auth ---------------- */
async function boot() {
  try {
    const u = await api.user();
    if (!u) return renderLogin();
    S.me = await api.me();
    if (!S.me.stores.length && S.me.role !== 'admin') {
      if (S.me.meta?.shop_name && !api.demo) { await api.registerStore({name: S.me.meta.shop_name, locality: S.me.meta.locality, phone: S.me.meta.phone}); S.me = await api.me(); }
      if (!S.me.stores.length) return renderNoStore();
    }
    S.cats = await api.categories();
    if (S.me.stores[0]) await openStore(S.me.stores[0]);
    else { S.page = 'admin'; }
    const want = location.hash.slice(1);
    if (['orders', 'products', 'riders', 'store', 'admin'].includes(want) && (want !== 'admin' || S.me.role === 'admin') && (S.store || want === 'admin')) S.page = want;
    await loadPage(); render();
  } catch (e) { $('#root').innerHTML = `<div class="boot"><div style="text-align:center;max-width:420px"><b>Could not load the panel</b><p class="muted">${esc(errMsg(e))}</p><button class="btn" onclick="location.reload()">Try again</button></div></div>`; }
}
async function openStore(store) {
  S.store = store;
  S.unsub && S.unsub();
  S.orders = await api.orders(store.id);
  S.riders = await api.riders(store.id).catch(() => []);
  S.unsub = api.subscribe(store.id, onOrderEvent);
  setTitle();
}
async function onOrderEvent(type, row) {
  if (!row || !S.store || row.store_id !== S.store.id) return;
  let full; try { full = await api.order(row.id); } catch (_) { return; }
  const i = S.orders.findIndex(o => o.id === full.id);
  if (i >= 0) S.orders[i] = full; else S.orders.unshift(full);
  if (type === 'INSERT') {
    S.freshIds.add(full.id); ding();
    toast(`${ic('bell', 18).replace('<svg', '<svg style="display:inline;vertical-align:-3px;margin-right:6px"')}New order #${full.order_no} · ${inr(full.grand_total)} — tap to open`, 'neworder', () => { go('orders'); openOrder(full.id); });
  }
  setTitle();
  if (S.page === 'orders') renderPage();
  if (S.overlay?.type === 'order' && S.overlay.id === full.id) renderOverlay();
  renderNavCounts();
}

let AUTH_MODE = location.hash === '#register' ? 'register' : 'login';
function renderLogin() {
  const reg = AUTH_MODE === 'register';
  $('#root').innerHTML = `<div class="login">
    <div class="art"><div class="brand"><span class="lg">${ic('store', 22)}</span><span>Local<em>Mart</em> Partner</span></div>
      <div><h1>${reg ? 'Bring your shop online — free to start' : "Run your store's home delivery from one screen"}</h1><p>${reg ? 'Customers in your area order from your shop on the LocalMart app. You pack, your delivery boy delivers, you get paid in cash.' : 'See new orders the moment they come in, keep prices and stock right, and get customers their groceries fast.'}</p>
      <div class="pts"><div class="pt">${ic('bell')} Live orders with a sound alert</div><div class="pt">${ic('box')} Products, prices, stock and photos</div><div class="pt">${ic('bike')} Your own delivery boys, cash tracked</div></div></div>
      <div style="opacity:.85;font-size:13px;position:relative;z-index:1">mart.sbnapps.com</div></div>
    <div class="form"><form class="box" id="lf">
      <div class="brand"><span class="lg">${ic('store', 22)}</span><span>Local<em>Mart</em></span></div>
      <div class="tabs" style="margin:18px 0 6px"><button type="button" class="tab ${reg ? '' : 'on'}" data-am="login">Log in</button><button type="button" class="tab ${reg ? 'on' : ''}" data-am="register">Register your store</button></div>
      <p class="muted" style="margin:8px 0 18px">${reg ? 'Takes 2 minutes. Your shop goes live after LocalMart checks it.' : 'Use your store email and password.'}</p>
      ${DEMO ? `<div class="demo-note"><b>Demo mode.</b> Sample data for Needs Store — any details work.</div>` : ''}
      ${reg ? `<div class="row2"><label class="f"><span>Your name</span><input class="in" name="owner" required autocomplete="name"></label>
        <label class="f"><span>Mobile number</span><input class="in" name="phone" required inputmode="tel" pattern="[0-9+ ]{10,14}" autocomplete="tel"></label></div>
        <label class="f"><span>Shop name</span><input class="in" name="shop" required placeholder="e.g. Needs Store"></label>
        <label class="f"><span>Area / village</span><input class="in" name="locality" required placeholder="e.g. Kreeri"></label>` : ''}
      <label class="f"><span>Email</span><input class="in" id="em" name="email" type="email" autocomplete="username" required value="${DEMO && !reg ? 'needs@sbnapps.com' : ''}"></label>
      <label class="f"><span>Password</span><input class="in" id="pw" name="password" type="password" minlength="6" autocomplete="${reg ? 'new-password' : 'current-password'}" required value="${DEMO && !reg ? 'demo1234' : ''}"></label>
      <button class="btn block" id="lb">${reg ? 'Register my store' : 'Log in'}</button>
      <p class="muted" style="font-size:13px;margin-top:14px">${reg ? 'Delivery boy? Use <a href="rider/">mart.sbnapps.com/rider</a> instead.' : 'Forgot your password? Message LocalMart support on WhatsApp.'}</p>
      <div class="by">A product by <b>SBN<i>Apps</i></b> · sbnapps.com</div>
    </form></div></div>`;
  document.querySelectorAll('[data-am]').forEach(b => b.onclick = () => { AUTH_MODE = b.dataset.am; history.replaceState(null, '', AUTH_MODE === 'register' ? '#register' : '#'); renderLogin(); });
  $('#lf').onsubmit = async e => {
    e.preventDefault(); const d = new FormData(e.target), b = $('#lb'); b.disabled = true; b.textContent = reg ? 'Registering…' : 'Logging in…';
    try {
      if (reg) {
        const meta = {full_name: d.get('owner').trim(), phone: d.get('phone').trim(), shop_name: d.get('shop').trim(), locality: d.get('locality').trim()};
        const live = await api.signUp(d.get('email').trim(), d.get('password'), meta);
        if (!live) { toast('Account created. Open the confirmation email we sent, then log in here.'); AUTH_MODE = 'login'; return renderLogin(); }
        await api.registerStore({name: meta.shop_name, locality: meta.locality, phone: meta.phone});
        toast('Store registered! Add your products while LocalMart reviews it.');
      } else await api.signIn(d.get('email').trim(), d.get('password'));
      ding(); history.replaceState(null, '', '#'); await boot();
    } catch (er) { toast(esc(errMsg(er) === 'Invalid login credentials' ? 'Wrong email or password' : errMsg(er)), 'err'); b.disabled = false; b.textContent = reg ? 'Register my store' : 'Log in'; }
  };
}
function renderNoStore() {
  $('#root').innerHTML = `<div class="boot"><form class="card" id="nsr" style="width:min(420px,92vw);padding:22px">
    <div class="brand"><span class="lg">${ic('store', 22)}</span><span>Local<em>Mart</em></span></div>
    <h2 style="margin:16px 0 4px;font-size:22px">Register your store</h2><p class="muted" style="margin:0 0 16px">Logged in as ${esc(S.me.email)}. Tell us about your shop.</p>
    <label class="f"><span>Shop name</span><input class="in" name="shop" required></label>
    <label class="f"><span>Area / village</span><input class="in" name="locality" required></label>
    <label class="f"><span>Shop phone</span><input class="in" name="phone" inputmode="tel" required></label>
    <button class="btn block">Register my store</button>
    <button type="button" class="btn ghost block mt" id="so">Log out</button></form></div>`;
  $('#so').onclick = async () => { await api.signOut(); location.reload(); };
  $('#nsr').onsubmit = async e => { e.preventDefault(); const d = new FormData(e.target);
    try { await api.registerStore({name: d.get('shop').trim(), locality: d.get('locality').trim(), phone: d.get('phone').trim()}); toast('Store registered!'); await boot(); }
    catch (er) { toast(esc(errMsg(er)), 'err'); } };
}

/* ---------------- shell ---------------- */
const NAV = [['orders', 'Orders', 'orders'], ['products', 'Products', 'box'], ['riders', 'Delivery boys', 'bike'], ['store', 'Store settings', 'store'], ['admin', 'Admin', 'shield']];
function navItems() { return NAV.filter(([k]) => (k !== 'admin' || S.me.role === 'admin') && (k === 'admin' || S.store)); }
function go(p) { if (S.page === p) return; S.page = p; history.replaceState(null, '', '#' + p); loadPage().then(render); }
async function loadPage() {
  try {
    if (S.page === 'products' && S.store) S.products = await api.products(S.store.id);
    if (S.page === 'riders' && S.store) S.riders = await api.riders(S.store.id);
    if (S.page === 'admin') { [S.adminStores, S.members, S.adminOrders] = await Promise.all([api.allStores(), api.members(), api.orders(null, 30)]); }
  } catch (e) { toast(esc(errMsg(e)), 'err'); }
}
function render() {
  const items = navItems();
  $('#root').innerHTML = `<div class="app">
    <aside class="side"><div class="brand"><span class="lg">${ic('store', 20)}</span><span>Local<em>Mart</em></span></div>
      ${items.map(([k, l, i]) => `<a href="#${k}" class="nav ${S.page === k ? 'on' : ''}" data-go="${k}">${ic(i)}${l}<span class="ct" data-ct="${k}" hidden></span></a>`).join('')}
      <div class="foot">${S.me.role === 'admin' && S.me.stores.length > 0 ? '' : ''}<div class="em">${esc(S.me.email)}</div>
        <div style="display:flex;align-items:center;justify-content:space-between;margin-top:6px"><span>${DEMO ? 'Demo mode' : esc(S.me.role === 'admin' ? 'Admin' : 'Store owner')}</span>
        <button class="ibtn" id="so" title="Log out" aria-label="Log out">${ic('out', 18)}</button></div>
        <div class="by" style="margin-top:12px">by <b>SBN<i>Apps</i></b></div></div></aside>
    <main><header class="top"><div style="flex:1"><h1>${esc(items.find(i => i[0] === S.page)?.[1] || '')}</h1>${S.store && S.page !== 'admin' ? `<div class="sname">${esc(S.store.name)}${S.store.locality ? ' · ' + esc(S.store.locality) : ''}</div>` : ''}</div>
      ${S.store && S.page !== 'admin' ? `<button class="openbox ${S.store.is_open ? 'on' : ''}" id="openT" aria-pressed="${S.store.is_open}"><span class="dot"></span><span class="lbl">${S.store.is_open ? 'Open for orders' : 'Closed'}</span><span class="shl">${S.store.is_open ? 'Open' : 'Closed'}</span><span class="sw ${S.store.is_open ? 'on' : ''}"></span></button>` : ''}
      <button class="ibtn" id="so2" title="Log out" aria-label="Log out" style="display:none">${ic('out', 18)}</button></header>
      ${S.store && !S.store.is_active && S.page !== 'admin' ? `<div class="pg" style="padding-bottom:0"><div class="note" style="display:flex;gap:10px;align-items:center">${ic('shield', 18)}<span><b>Waiting for LocalMart approval.</b> Add your products and settings now — your shop appears in the customer app once approved.</span></div></div>` : ''}
      <div class="pg" id="page"></div></main>
    <nav class="bnav">${items.map(([k, l, i]) => `<a href="#${k}" class="${S.page === k ? 'on' : ''}" data-go="${k}">${ic(i, 22)}${l.split(' ')[0]}<span class="ct" data-ct="${k}" hidden></span></a>`).join('')}</nav>
  </div>`;
  document.querySelectorAll('[data-go]').forEach(a => a.onclick = e => { e.preventDefault(); go(a.dataset.go); });
  $('#so').onclick = signOut;
  if (matchMedia('(max-width:860px)').matches) { $('#so2').style.display = 'grid'; $('#so2').onclick = signOut; }
  const ot = $('#openT'); if (ot) ot.onclick = toggleOpen;
  renderPage(); renderNavCounts(); renderOverlay();
}
async function signOut() { S.unsub && S.unsub(); await api.signOut(); location.hash = ''; location.reload(); }
function renderNavCounts() {
  const n = S.orders.filter(o => o.status === 'placed').length;
  document.querySelectorAll('[data-ct=orders]').forEach(c => { c.hidden = !n; c.textContent = n; });
}
async function toggleOpen() {
  const v = !S.store.is_open;
  try { S.store = await api.updateStore(S.store.id, {is_open: v}); toast(v ? 'Store is open — customers can order now' : 'Store closed — customers can browse but not order'); render(); }
  catch (e) { toast(esc(errMsg(e)), 'err'); }
}
function renderPage() {
  const el = $('#page'); if (!el) return;
  ({orders: pageOrders, products: pageProducts, riders: pageRiders, store: pageStore, admin: pageAdmin})[S.page](el);
}

/* ---------------- orders ---------------- */
function pageOrders(el) {
  const today = S.orders.filter(o => isToday(o.created_at) && o.status !== 'cancelled');
  const sales = today.reduce((s, o) => s + Number(o.grand_total), 0);
  const active = S.orders.filter(o => ['placed', 'accepted', 'packed', 'out_for_delivery'].includes(o.status)).length;
  const done = today.filter(o => o.status === 'delivered');
  const tab = TABS.find(t => t[0] === S.tab), list = S.orders.filter(tab[2]);
  el.innerHTML = `<div class="stats">
      <div class="card stat hl"><small>Today's sales</small><b>${inr(sales)}</b></div>
      <div class="card stat"><small>Orders today</small><b>${today.length}</b></div>
      <div class="card stat"><small>In progress</small><b>${active}</b></div>
      <div class="card stat"><small>Avg. order (delivered)</small><b>${done.length ? inr(Math.round(done.reduce((s, o) => s + Number(o.grand_total), 0) / done.length)) : '—'}</b></div></div>
    <div class="tabs" role="tablist">${TABS.map(([k, l, f]) => { const c = S.orders.filter(f).length; return `<button class="tab ${S.tab === k ? 'on' : ''}" data-tab="${k}" role="tab" aria-selected="${S.tab === k}">${l}${c && k !== 'done' && k !== 'cx' ? `<i>${c}</i>` : ''}</button>`; }).join('')}</div>
    <div class="olist">${list.length ? list.map(orderCard).join('') : `<div class="card empty"><b>${S.tab === 'new' ? 'No new orders right now' : 'Nothing here'}</b>${S.tab === 'new' ? (S.store.is_open ? 'New orders appear here instantly, with a sound.' : 'Your store is closed. Switch it on at the top to take orders.') : 'Orders from the last 30 days show here.'}</div>`}</div>`;
  el.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => { S.tab = b.dataset.tab; renderPage(); });
  el.querySelectorAll('[data-open]').forEach(b => b.onclick = () => openOrder(b.dataset.open));
  el.querySelectorAll('[data-next]').forEach(b => b.onclick = e => { e.stopPropagation(); advance(b.dataset.next, b); });
}
const riderName = id => { const r = S.riders.find(x => x.user_id === id); return r ? (r.full_name || r.email.split('@')[0]) : (id ? 'Delivery boy' : ''); };
function riderTag(o) {
  if (['accepted', 'packed', 'out_for_delivery'].includes(o.status))
    return o.rider_id ? ` · <span style="color:var(--blu);font-weight:600">${esc(riderName(o.rider_id))}</span>` : (S.riders.length ? ' · <span style="color:var(--red);font-weight:600">No delivery boy</span>' : '');
  return o.status === 'delivered' && o.rider_id ? ` · by ${esc(riderName(o.rider_id))}` : '';
}
function orderCard(o) {
  const n = NEXT[o.status], items = o.order_items.reduce((s, i) => s + i.qty, 0);
  return `<div class="card oc ${o.status === 'placed' ? 'new' : ''} ${S.freshIds.has(o.id) ? 'fresh' : ''}" data-open="${o.id}" role="button" tabindex="0">
    <div class="c1"><div class="no">#${o.order_no}</div><div class="tm">${clock(o.created_at)} · ${ago(o.created_at)}</div></div>
    <div><div class="who">${esc(o.address.full_name)} · <span class="muted" style="font-weight:500">${esc(o.address.locality)}</span></div>
      <div class="meta">${items} item${items > 1 ? 's' : ''} · <b style="color:var(--ink)">${inr(o.grand_total)}</b> · Cash${o.note ? ' · has note' : ''}${riderTag(o)}</div></div>
    <div class="act"><span class="pill s-${o.status}">${STATUS[o.status]}</span>${n ? `<button class="btn sm ${o.status === 'out_for_delivery' ? 'ok' : ''}" data-next="${o.id}">${n[1]}</button>` : ''}</div></div>`;
}
async function advance(oid, btn) {
  const o = S.orders.find(x => x.id === oid), n = NEXT[o.status]; if (!n) return;
  if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
  try {
    await api.setStatus(oid, n[0]);
    Object.assign(o, await api.order(oid)); S.freshIds.delete(oid);
    toast(`#${o.order_no}: ${STATUS[o.status]}${o.status === 'accepted' ? ' — customer notified' : ''}`);
    if (o.status !== 'placed' && S.tab === 'new' && !S.orders.some(x => x.status === 'placed')) S.tab = 'prep';
  } catch (e) { toast(esc(errMsg(e)), 'err'); }
  setTitle(); renderPage(); renderNavCounts(); if (S.overlay?.type === 'order') renderOverlay();
}
function openOrder(oid) { S.freshIds.delete(oid); S.overlay = {type: 'order', id: oid}; renderOverlay(); }
function closeOverlay() { S.overlay = null; renderOverlay(); }
function waText(o) {
  const a = o.address;
  return `*Order #${o.order_no}* — ${S.store.name}\n${o.order_items.map(i => `• ${i.qty} × ${i.name}${i.unit ? ' (' + i.unit + ')' : ''} = ${inr(i.line_total)}`).join('\n')}\nTotal: *${inr(o.grand_total)}* (cash on delivery)\n\n${a.full_name}, ${a.phone}\n${a.line1}${a.landmark ? ', near ' + a.landmark : ''}, ${a.locality}${o.note ? '\nNote: ' + o.note : ''}`;
}
function riderSection(o) {
  if (o.status === 'cancelled') return '';
  if (o.status === 'delivered') return o.rider_id ? `<div class="sec"><h4>Delivery</h4><div class="muted" style="font-size:14px">Delivered by <b style="color:var(--ink)">${esc(riderName(o.rider_id))}</b> · collected ${inr(o.cash_collected ?? o.grand_total)} · ${o.cash_settled ? '<span style="color:var(--ok);font-weight:600">cash received</span>' : '<span style="color:var(--amb);font-weight:600">cash with delivery boy</span>'}</div></div>` : '';
  if (!S.riders.length) return `<div class="sec"><h4>Delivery boy</h4><div class="muted" style="font-size:14px">No delivery boys yet. <a href="#riders" data-gor>Add one</a> to assign orders and track cash.</div></div>`;
  return `<div class="sec"><h4>Delivery boy</h4><select class="sel" id="rsel" aria-label="Delivery boy"><option value="">Not assigned</option>${S.riders.map(r => `<option value="${esc(r.user_id)}" ${o.rider_id === r.user_id ? 'selected' : ''}>${esc(r.full_name || r.email)}${r.phone ? ' · ' + esc(r.phone) : ''}</option>`).join('')}</select>
    <div class="muted" style="font-size:12.5px;margin-top:6px">They see this order on their phone at mart.sbnapps.com/rider and mark it picked up and delivered.</div></div>`;
}
function overlayOrder() {
  const o = S.orders.find(x => x.id === S.overlay.id); if (!o) return '';
  const n = NEXT[o.status], a = o.address, step = FLOW.indexOf(o.status);
  return `<div class="scrim" data-close></div><aside class="drawer" role="dialog" aria-label="Order ${o.order_no}">
    <div class="dh"><h3>Order #${o.order_no}</h3><span class="pill s-${o.status}">${STATUS[o.status]}</span><button class="ibtn" data-close aria-label="Close">${ic('x')}</button></div>
    <div class="db">
      <div class="steps ${o.status === 'cancelled' ? 'x' : ''}">${FLOW.map((_, i) => `<div class="${i <= step ? 'd' : ''}"></div>`).join('')}</div>
      <div class="sec"><h4>Customer</h4><div class="cust"><div class="av">${esc(initials(a.full_name))}</div><div style="flex:1">
        <b>${esc(a.full_name)}</b><div class="muted" style="font-size:14px">${esc(a.line1)}${a.landmark ? ', near ' + esc(a.landmark) : ''}, ${esc(a.locality)}</div>
        <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap"><a class="btn sm ghost" href="tel:+91${esc(String(a.phone).slice(-10))}">${ic('phone', 16)} ${esc(a.phone)}</a>
        <button class="btn sm ghost" id="cpa">${ic('copy', 16)} Copy address</button></div></div></div></div>
      ${riderSection(o)}
      ${o.note ? `<div class="sec"><h4>Note from customer</h4><div class="note">${esc(o.note)}</div></div>` : ''}
      <div class="sec"><h4>${o.order_items.length} items to pack</h4>${o.order_items.map(i => `<div class="li"><span class="q">${i.qty}×</span>${thumb(i.image_url, i.name)}<div class="n">${esc(i.name)}<small>${esc(i.unit || '')} · ${inr(i.price)} each</small></div><b>${inr(i.line_total)}</b></div>`).join('')}</div>
      <div class="sec"><div class="bl"><span>Items total</span><span>${inr(o.items_total)}</span></div><div class="bl"><span>Delivery fee</span><span>${Number(o.delivery_fee) ? inr(o.delivery_fee) : 'Free'}</span></div>
        <div class="bl t"><span>Collect in cash</span><span>${inr(o.grand_total)}</span></div></div>
      <div class="sec"><h4>Timeline</h4><div class="tl">${o.order_events.map(e => `<div>${clock(e.created_at)} — ${STATUS[e.status]}</div>`).join('')}${o.cancel_reason ? `<div style="color:var(--red)">Reason: ${esc(o.cancel_reason)}</div>` : ''}</div></div>
    </div>
    <div class="df">${n ? `<button class="btn block ${o.status === 'out_for_delivery' ? 'ok' : ''}" id="nx">${ic(o.status === 'packed' ? 'bike' : 'check', 18)} ${n[1]}</button>` : ''}
      <div style="display:flex;gap:8px"><button class="btn ghost" style="flex:1" id="cpw">${ic('copy', 16)} Copy for WhatsApp</button>
      ${['delivered', 'cancelled'].includes(o.status) ? '' : `<button class="btn danger" id="cx">Cancel</button>`}</div></div></aside>`;
}
async function copy(text, msg) { try { await navigator.clipboard.writeText(text); toast(msg); } catch (_) { toast('Copy not allowed here — select and copy manually', 'err'); } }

/* ---------------- overlays (drawer / modals) ---------------- */
function renderOverlay() {
  let host = $('#ov'); if (!host) { host = document.createElement('div'); host.id = 'ov'; document.body.appendChild(host); }
  if (!S.overlay) { host.innerHTML = ''; return; }
  const t = S.overlay.type;
  host.innerHTML = t === 'order' ? overlayOrder() : t === 'product' ? overlayProduct() : t === 'import' ? overlayImport() : t === 'confirm' ? overlayConfirm() : t === 'newstore' ? overlayNewStore() : t === 'member' ? overlayMember() : t === 'rider' ? overlayRider() : '';
  host.querySelectorAll('[data-close]').forEach(b => b.onclick = closeOverlay);
  ({order: bindOrder, product: bindProduct, import: bindImport, confirm: bindConfirm, newstore: bindNewStore, member: bindMember, rider: bindRider})[t]?.(host);
}
document.addEventListener('keydown', e => { if (e.key === 'Escape' && S.overlay) closeOverlay(); });
function bindOrder() {
  const o = S.orders.find(x => x.id === S.overlay.id); if (!o) return;
  $('#nx') && ($('#nx').onclick = () => advance(o.id, $('#nx')));
  $('#rsel') && ($('#rsel').onchange = async e => { const v = e.target.value || null;
    try { await api.assignRider(o.id, v); o.rider_id = v; toast(v ? `#${o.order_no} assigned to ${riderName(v)}` : 'Delivery boy removed'); renderPage(); } catch (er) { toast(esc(errMsg(er)), 'err'); e.target.value = o.rider_id || ''; } });
  document.querySelectorAll('[data-gor]').forEach(a => a.onclick = e => { e.preventDefault(); closeOverlay(); go('riders'); });
  $('#cpw').onclick = () => copy(waText(o), 'Order copied — paste it in WhatsApp for your delivery boy');
  $('#cpa').onclick = () => copy(`${o.address.full_name}, ${o.address.phone}\n${o.address.line1}${o.address.landmark ? ', near ' + o.address.landmark : ''}, ${o.address.locality}`, 'Address copied');
  $('#cx') && ($('#cx').onclick = () => confirmBox({title: `Cancel order #${o.order_no}?`, body: 'The customer will see it as cancelled. Any tracked stock goes back.', input: 'Reason (customer sees this)', ok: 'Cancel order', danger: true,
    run: async reason => { await api.cancel(o.id, reason || 'Cancelled by store'); Object.assign(o, await api.order(o.id)); toast(`#${o.order_no} cancelled`); setTitle(); renderPage(); renderNavCounts(); S.overlay = {type: 'order', id: o.id}; renderOverlay(); }}));
}
function confirmBox(c) { if (!c) return true; S.overlay = {type: 'confirm', c, back: S.overlay}; renderOverlay(); }
function overlayConfirm() {
  const c = S.overlay.c;
  return `<div class="scrim" data-close></div><div class="modal sm" role="dialog"><div class="dh"><h3>${esc(c.title)}</h3></div>
    <div class="db"><p style="margin-top:0">${esc(c.body)}</p>${c.input ? `<input class="in" id="cfi" placeholder="${esc(c.input)}">` : ''}</div>
    <div class="df" style="grid-template-columns:1fr 1fr"><button class="btn ghost" data-close>Go back</button><button class="btn ${c.danger ? 'danger' : ''}" id="cfo">${esc(c.ok)}</button></div></div>`;
}
function bindConfirm() {
  const {c, back} = S.overlay;
  document.querySelectorAll('#ov [data-close]').forEach(b => b.onclick = () => { S.overlay = back; renderOverlay(); });
  $('#cfo').onclick = async () => { $('#cfo').disabled = true; try { await c.run($('#cfi')?.value.trim()); if (S.overlay?.type === 'confirm') { S.overlay = back; renderOverlay(); } } catch (e) { toast(esc(errMsg(e)), 'err'); $('#cfo').disabled = false; } };
}

/* ---------------- products ---------------- */
function catName(id) { return S.cats.find(c => c.id === id)?.name || 'Uncategorised'; }
function filteredProducts() {
  const q = S.q.trim().toLowerCase();
  return S.products.filter(p => (!q || p.name.toLowerCase().includes(q)) && (!S.cat || (p.category_id || '') === S.cat)
    && (!S.avail || (S.avail === 'off' ? !p.is_available : S.avail === 'out' ? p.stock === 0 : S.avail === 'low' ? p.stock != null && p.stock > 0 && p.stock <= 5 : p.is_available)));
}
function pageProducts(el) {
  const list = filteredProducts();
  const low = S.products.filter(p => p.stock != null && p.stock <= 5).length;
  el.innerHTML = `<div class="bar"><input class="in" id="pq" type="search" placeholder="Search products…" value="${esc(S.q)}" aria-label="Search products">
      <select class="sel" id="pc" aria-label="Category"><option value="">All categories</option>${S.cats.map(c => `<option value="${c.id}" ${S.cat === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <select class="sel" id="pa" aria-label="Status"><option value="">All</option><option value="on" ${S.avail === 'on' ? 'selected' : ''}>Showing to customers</option><option value="off" ${S.avail === 'off' ? 'selected' : ''}>Hidden</option><option value="low" ${S.avail === 'low' ? 'selected' : ''}>Low stock (≤5)</option><option value="out" ${S.avail === 'out' ? 'selected' : ''}>Out of stock</option></select>
      <span class="sp"></span><button class="btn ghost" id="imp">${ic('upload', 18)} Import CSV</button><button class="btn" id="addp">${ic('plus', 18)} Add product</button></div>
    <p class="muted" style="margin:-4px 0 12px;font-size:13.5px">${S.products.length} products${low ? ` · <b style="color:var(--red)">${low} low or out of stock</b>` : ''} · Stock left blank means "not tracked".</p>
    ${list.length ? `<div class="card tblwrap"><table class="tbl"><thead><tr><th>Product</th><th>Category</th><th>MRP</th><th>Price</th><th>Stock</th><th>Show</th><th></th></tr></thead><tbody>
      ${list.map(p => `<tr class="${p.is_available ? '' : 'off'}"><td><div class="pn">${thumb(p.image_url, p.name)}<div><b>${esc(p.name)}</b><small>${esc(p.unit || '')}</small></div></div></td>
        <td class="muted">${esc(catName(p.category_id))}</td><td class="muted">${p.mrp != null ? inr(p.mrp) : '—'}</td><td><b>${inr(p.price)}</b></td>
        <td><input class="stk" type="number" min="0" inputmode="numeric" data-stk="${p.id}" value="${p.stock ?? ''}" placeholder="—" aria-label="Stock for ${esc(p.name)}">${p.stock === 0 ? '<div class="lowst">Out</div>' : p.stock != null && p.stock <= 5 ? '<div class="lowst">Low</div>' : ''}</td>
        <td><button class="sw ${p.is_available ? 'on' : ''}" data-av="${p.id}" aria-label="Show ${esc(p.name)} to customers" aria-pressed="${p.is_available}"></button></td>
        <td><button class="ibtn" data-ed="${p.id}" aria-label="Edit ${esc(p.name)}">${ic('edit', 18)}</button></td></tr>`).join('')}</tbody></table></div>
      <div class="pcards">${list.map(p => `<div class="card pcard">${thumb(p.image_url, p.name)}<div class="x"><b>${esc(p.name)}</b><small>${esc(p.unit || '')} · <b style="color:var(--ink)">${inr(p.price)}</b>${p.stock != null ? ` · Stock ${p.stock}` : ''}</small></div>
        <button class="sw ${p.is_available ? 'on' : ''}" data-av="${p.id}" aria-label="Show ${esc(p.name)}"></button><button class="ibtn" data-ed="${p.id}" aria-label="Edit">${ic('edit', 18)}</button></div>`).join('')}</div>`
    : `<div class="card empty"><b>${S.products.length ? 'No products match' : 'No products yet'}</b>${S.products.length ? 'Try another search or filter.' : 'Add products one by one, or import your whole list from a CSV / Excel file.'}</div>`}`;
  const pq = $('#pq'); pq.oninput = () => { S.q = pq.value; const pos = pq.selectionStart; renderPage(); const n = $('#pq'); n.focus(); n.setSelectionRange(pos, pos); };
  $('#pc').onchange = e => { S.cat = e.target.value; renderPage(); };
  $('#pa').onchange = e => { S.avail = e.target.value; renderPage(); };
  $('#addp').onclick = () => { S.overlay = {type: 'product', p: {store_id: S.store.id, name: '', unit: '', mrp: null, price: null, stock: null, is_available: true, category_id: S.cat || null, image_url: null, description: ''}}; renderOverlay(); };
  $('#imp').onclick = () => { S.overlay = {type: 'import', rows: null}; renderOverlay(); };
  el.querySelectorAll('[data-ed]').forEach(b => b.onclick = () => { S.overlay = {type: 'product', p: {...S.products.find(p => p.id === b.dataset.ed)}}; renderOverlay(); });
  el.querySelectorAll('[data-av]').forEach(b => b.onclick = async () => {
    const p = S.products.find(x => x.id === b.dataset.av);
    try { Object.assign(p, await api.saveProduct({id: p.id, is_available: !p.is_available})); toast(p.is_available ? `${p.name} is visible to customers` : `${p.name} hidden from customers`); renderPage(); }
    catch (e) { toast(esc(errMsg(e)), 'err'); }
  });
  el.querySelectorAll('[data-stk]').forEach(i => i.onchange = async () => {
    const p = S.products.find(x => x.id === i.dataset.stk), v = i.value === '' ? null : Math.max(0, parseInt(i.value, 10));
    try { Object.assign(p, await api.saveProduct({id: p.id, stock: v})); toast(`Stock saved: ${p.name} → ${v ?? 'not tracked'}`); renderPage(); }
    catch (e) { toast(esc(errMsg(e)), 'err'); }
  });
}
function overlayProduct() {
  const p = S.overlay.p;
  return `<div class="scrim" data-close></div><form class="modal" id="pf" role="dialog"><div class="dh"><h3>${p.id ? 'Edit product' : 'Add product'}</h3><button type="button" class="ibtn" data-close aria-label="Close">${ic('x')}</button></div>
    <div class="db">
      <div class="imgup">${p.image_url ? `<img class="pv" id="pv" src="${esc(p.image_url)}" alt="">` : `<div class="pv" id="pv">${ic('upload', 26)}</div>`}
        <div><label class="btn ghost sm" style="cursor:pointer">${p.image_url ? 'Change photo' : 'Upload photo'}<input type="file" accept="image/*" id="pimg" hidden></label>
        <div class="muted" style="font-size:12.5px;margin-top:6px">A clear photo on a plain background sells best. Max 3 MB.</div></div></div>
      <label class="f"><span>Product name *</span><input class="in" name="name" required value="${esc(p.name)}" placeholder="e.g. Aashirvaad Whole Wheat Atta"></label>
      <div class="row2"><label class="f"><span>Category</span><select class="sel" name="category_id"><option value="">Choose…</option>${S.cats.map(c => `<option value="${c.id}" ${p.category_id === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        <label class="f"><span>Pack size / unit</span><input class="in" name="unit" value="${esc(p.unit || '')}" placeholder="5 kg, 1 L, 6 pc"></label></div>
      <div class="row3"><label class="f"><span>MRP (₹)</span><input class="in" name="mrp" type="number" min="0" step="0.01" inputmode="decimal" value="${p.mrp ?? ''}"></label>
        <label class="f"><span>Your price (₹) *</span><input class="in" name="price" type="number" min="0" step="0.01" inputmode="decimal" required value="${p.price ?? ''}"></label>
        <label class="f"><span>Stock</span><input class="in" name="stock" type="number" min="0" inputmode="numeric" value="${p.stock ?? ''}" placeholder="Not tracked"><small>Blank = don't track</small></label></div>
      <label class="f"><span>Description (optional)</span><textarea class="in" name="description" rows="2">${esc(p.description || '')}</textarea></label>
      <label style="display:flex;align-items:center;gap:12px;font-weight:600"><button type="button" class="sw ${p.is_available ? 'on' : ''}" id="pav" aria-pressed="${p.is_available}"></button> Show to customers</label>
    </div>
    <div class="df" style="grid-template-columns:${p.id ? 'auto ' : ''}1fr 1fr">${p.id ? `<button type="button" class="btn danger" id="pdel" aria-label="Delete">${ic('trash', 18)}</button>` : ''}<button type="button" class="btn ghost" data-close>Cancel</button><button class="btn" id="psave">Save product</button></div></form>`;
}
function bindProduct() {
  const p = S.overlay.p, f = $('#pf');
  $('#pav').onclick = () => { p.is_available = !p.is_available; $('#pav').classList.toggle('on', p.is_available); };
  $('#pimg').onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    if (file.size > 3e6) return toast('Photo is over 3 MB — please use a smaller one', 'err');
    const pv = $('#pv'); pv.outerHTML = `<div class="pv" id="pv">Uploading…</div>`;
    try { p.image_url = await api.upload(S.store.id, file); $('#pv').outerHTML = `<img class="pv" id="pv" src="${esc(p.image_url)}" alt="">`; }
    catch (er) { toast(esc(errMsg(er)), 'err'); $('#pv').textContent = 'Failed'; }
  };
  $('#pdel') && ($('#pdel').onclick = () => confirmBox({title: `Delete ${p.name}?`, body: 'It disappears from the app. Past orders keep their copy. To hide it for a while, switch off "Show to customers" instead.', ok: 'Delete', danger: true,
    run: async () => { await api.deleteProduct(p.id); S.products = S.products.filter(x => x.id !== p.id); S.overlay = null; renderOverlay(); renderPage(); toast('Product deleted'); }}));
  f.onsubmit = async e => {
    e.preventDefault(); const d = new FormData(f);
    const row = {store_id: S.store.id, name: d.get('name').trim(), category_id: d.get('category_id') || null, unit: d.get('unit').trim() || null,
      mrp: num(d.get('mrp')), price: num(d.get('price')), stock: d.get('stock') === '' ? null : parseInt(d.get('stock'), 10),
      description: d.get('description').trim() || null, is_available: p.is_available, image_url: p.image_url || null};
    if (row.mrp != null && row.price > row.mrp) return toast('Price is higher than MRP — please check', 'err');
    if (p.id) row.id = p.id;
    const b = $('#psave'); b.disabled = true; b.textContent = 'Saving…';
    try { const saved = await api.saveProduct(row); const i = S.products.findIndex(x => x.id === saved.id); if (i >= 0) S.products[i] = saved; else S.products.unshift(saved);
      S.overlay = null; renderOverlay(); renderPage(); toast(p.id ? 'Product updated' : 'Product added'); }
    catch (er) { toast(esc(errMsg(er)), 'err'); b.disabled = false; b.textContent = 'Save product'; }
  };
}
const CSV_TEMPLATE = 'name,category,unit,mrp,price,stock\nAashirvaad Whole Wheat Atta,"Atta, Rice & Dal",5 kg,310,289,25\nMustard Oil,Oil & Ghee,1 L,185,170,\nParle-G Biscuits,Snacks & Biscuits,800 g,100,95,';
function parseCSV(t) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < t.length; i++) { const c = t[i];
    if (q) { if (c === '"' && t[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
    else if (c === '"') q = true; else if (c === ',' || c === '\t') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
    else cur += c; }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows.filter(r => r.some(x => x.trim()));
}
function csvToProducts(text) {
  const rows = parseCSV(text); if (!rows.length) return [];
  const h = rows[0].map(x => x.trim().toLowerCase()), col = k => h.indexOf(k);
  if (col('name') < 0 || col('price') < 0) return [{err: 'The first row must be headings, with at least "name" and "price".'}];
  const byName = Object.fromEntries(S.cats.map(c => [c.name.toLowerCase(), c.id]));
  return rows.slice(1).map(r => {
    const g = k => col(k) >= 0 ? (r[col(k)] || '').trim() : '';
    const price = Number(g('price').replace(/[₹,]/g, '')), mrp = g('mrp') ? Number(g('mrp').replace(/[₹,]/g, '')) : null, stock = g('stock') === '' ? null : parseInt(g('stock'), 10);
    const cat = g('category'), cid = cat ? byName[cat.toLowerCase()] : null;
    const err = !g('name') ? 'Name missing' : !(price >= 0) || g('price') === '' ? 'Price missing' : mrp != null && isNaN(mrp) ? 'MRP not a number' : stock != null && isNaN(stock) ? 'Stock not a number' : '';
    return {err, warn: cat && !cid ? `Category "${cat}" not found` : '', row: {store_id: S.store.id, name: g('name'), unit: g('unit') || null, mrp, price, stock, category_id: cid || null, is_available: true}};
  });
}
function overlayImport() {
  const rows = S.overlay.rows, ok = rows ? rows.filter(r => !r.err).length : 0;
  return `<div class="scrim" data-close></div><div class="modal" role="dialog"><div class="dh"><h3>Import products</h3><button class="ibtn" data-close aria-label="Close">${ic('x')}</button></div>
    <div class="db">${!rows ? `<p style="margin-top:0">Export your item list from Excel / Google Sheets as <b>CSV</b>, or paste the rows below. Headings: <code>name, category, unit, mrp, price, stock</code>.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px"><label class="btn ghost sm" style="cursor:pointer">${ic('upload', 16)} Choose CSV file<input type="file" accept=".csv,text/csv,.txt" id="csvf" hidden></label><button class="btn ghost sm" id="cpt">${ic('copy', 16)} Copy template</button></div>
      <textarea class="in" id="csvt" rows="8" placeholder="${esc(CSV_TEMPLATE)}"></textarea>
      <div class="muted" style="font-size:12.5px;margin-top:8px">Categories: ${S.cats.map(c => `<span class="chip">${esc(c.name)}</span>`).join(' ')}</div>`
    : `<p style="margin-top:0"><b>${ok}</b> ready to import${rows.length - ok ? `, <b style="color:var(--red)">${rows.length - ok}</b> with problems (skipped)` : ''}.</p>
      <div class="card" style="overflow:auto;max-height:46vh"><table class="prev"><thead><tr><th>Name</th><th>Unit</th><th>MRP</th><th>Price</th><th>Stock</th><th></th></tr></thead><tbody>
      ${rows.slice(0, 300).map(r => r.row ? `<tr class="${r.err ? 'bad' : ''}"><td>${esc(r.row.name)}</td><td>${esc(r.row.unit || '')}</td><td>${r.row.mrp ?? ''}</td><td>${isNaN(r.row.price) ? '' : r.row.price}</td><td>${r.row.stock ?? ''}</td><td>${esc(r.err || r.warn)}</td></tr>` : `<tr class="bad"><td colspan="6">${esc(r.err)}</td></tr>`).join('')}</tbody></table></div>`}</div>
    <div class="df" style="grid-template-columns:1fr 1fr">${!rows ? `<button class="btn ghost" data-close>Cancel</button><button class="btn" id="csvp">Preview</button>` : `<button class="btn ghost" id="csvb">Back</button><button class="btn" id="csvgo" ${ok ? '' : 'disabled'}>Import ${ok} products</button>`}</div></div>`;
}
function bindImport() {
  const o = S.overlay;
  if (!o.rows) {
    $('#cpt').onclick = () => copy(CSV_TEMPLATE, 'Template copied — paste into Excel or Google Sheets');
    $('#csvf').onchange = e => { const f = e.target.files[0]; if (!f) return; const r = new FileReader(); r.onload = () => { $('#csvt').value = r.result; }; r.readAsText(f); };
    $('#csvp').onclick = () => { const t = $('#csvt').value.trim(); if (!t) return toast('Paste rows or choose a CSV file first', 'err'); o.rows = csvToProducts(t); renderOverlay(); };
  } else {
    $('#csvb').onclick = () => { o.rows = null; renderOverlay(); };
    $('#csvgo').onclick = async () => {
      const good = o.rows.filter(r => !r.err).map(r => r.row), b = $('#csvgo'); b.disabled = true;
      try { let done = 0; for (let i = 0; i < good.length; i += 200) { const out = await api.bulkProducts(good.slice(i, i + 200)); S.products.push(...out); done += out.length; b.textContent = `Imported ${done}/${good.length}…`; }
        S.products.sort((a, c) => a.name.localeCompare(c.name)); S.overlay = null; renderOverlay(); renderPage(); toast(`${done} products imported`); }
      catch (e) { toast(esc(errMsg(e)), 'err'); b.disabled = false; b.textContent = 'Try again'; }
    };
  }
}

/* ---------------- delivery boys ---------------- */
const RIDER_URL = 'https://mart.sbnapps.com/rider/';
function pageRiders(el) {
  const cashOf = id => S.orders.filter(o => o.rider_id === id && o.status === 'delivered' && !o.cash_settled).reduce((s, o) => s + Number(o.cash_collected ?? o.grand_total), 0);
  const today = id => S.orders.filter(o => o.rider_id === id && o.status === 'delivered' && isToday(o.delivered_at || o.created_at)).length;
  const onWay = id => S.orders.filter(o => o.rider_id === id && ['accepted', 'packed', 'out_for_delivery'].includes(o.status)).length;
  const totalCash = S.riders.reduce((s, r) => s + cashOf(r.user_id), 0);
  const unassigned = S.orders.filter(o => ['accepted', 'packed'].includes(o.status) && !o.rider_id).length;
  el.innerHTML = `<div class="stats"><div class="card stat hl"><small>Cash with delivery boys</small><b>${inr(totalCash)}</b></div>
      <div class="card stat"><small>Delivery boys</small><b>${S.riders.length}</b></div>
      <div class="card stat"><small>Deliveries today</small><b>${S.riders.reduce((s, r) => s + today(r.user_id), 0)}</b></div>
      <div class="card stat"><small>Ready, not assigned</small><b style="${unassigned ? 'color:var(--red)' : ''}">${unassigned}</b></div></div>
    <div class="bar"><h3 style="margin:0;font-size:17px">Your delivery boys</h3><span class="sp"></span><button class="btn ghost" id="cpr">${ic('copy', 18)} Copy rider link</button><button class="btn" id="addr">${ic('plus', 18)} Add delivery boy</button></div>
    ${S.riders.length ? `<div class="olist">${S.riders.map(r => { const c = cashOf(r.user_id); return `<div class="card pcard">
      <div class="th" style="background:hsl(${hue(r.email)} 55% 50%);border-radius:50%">${esc(initials(r.full_name || r.email))}</div>
      <div class="x"><b>${esc(r.full_name || r.email.split('@')[0])}</b><small>${r.phone ? esc(r.phone) + ' · ' : ''}${esc(r.email)}</small>
        <small style="display:block;margin-top:2px">${today(r.user_id)} delivered today · ${onWay(r.user_id)} on hand</small></div>
      <div style="text-align:right"><div style="font-weight:800;font-size:17px;color:${c ? 'var(--amb)' : 'var(--ok)'}">${inr(c)}</div><div class="muted" style="font-size:12px">cash to collect</div>
        <div style="display:flex;gap:6px;justify-content:flex-end;margin-top:6px">${c ? `<button class="btn sm ok" data-set="${esc(r.user_id)}">Received ${inr(c)}</button>` : ''}
        ${r.phone ? `<a class="btn sm ghost" href="tel:+91${esc(String(r.phone).slice(-10))}" aria-label="Call">${ic('phone', 15)}</a>` : ''}<button class="btn sm ghost" data-rm="${esc(r.user_id)}" aria-label="Remove">${ic('trash', 15)}</button></div></div></div>`; }).join('')}</div>`
    : `<div class="card empty"><b>No delivery boys yet</b>Ask your delivery boy to open <b>mart.sbnapps.com/rider</b> on his phone and create an account, then add his email here.</div>`}
    <div class="card panel mt"><h3>How it works</h3><ol style="margin:0 0 12px;padding-left:20px;color:#44403c;line-height:1.8">
      <li>Delivery boy opens <b>mart.sbnapps.com/rider</b> on his phone → <b>Create account</b> (name, phone, email, password).</li>
      <li>You tap <b>Add delivery boy</b> here and enter his email.</li>
      <li>Open any accepted order → choose him under <b>Delivery boy</b>. He gets it instantly with a sound.</li>
      <li>He taps <b>Picked up</b> and <b>Delivered</b>; the customer sees each step live.</li>
      <li>When he hands over the cash, tap <b>Received</b> here.</li></ol></div>`;
  $('#addr').onclick = () => { S.overlay = {type: 'rider'}; renderOverlay(); };
  $('#cpr').onclick = () => copy(`LocalMart delivery app: ${RIDER_URL}\nCreate your account there, then send me your email.`, 'Link copied — send it to your delivery boy on WhatsApp');
  el.querySelectorAll('[data-set]').forEach(b => b.onclick = () => { const r = S.riders.find(x => x.user_id === b.dataset.set);
    confirmBox({title: `Cash received from ${r.full_name || r.email}?`, body: `This marks ${inr(cashOf(r.user_id))} from his delivered orders as handed over to you.`, ok: 'Yes, received',
      run: async () => { const amt = await api.settle(S.store.id, r.user_id); S.orders.forEach(o => { if (o.rider_id === r.user_id && o.status === 'delivered') o.cash_settled = true; }); S.overlay = null; renderOverlay(); renderPage(); toast(`${inr(amt)} received from ${r.full_name || r.email}`); }}); });
  el.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { const r = S.riders.find(x => x.user_id === b.dataset.rm);
    confirmBox({title: `Remove ${r.full_name || r.email}?`, body: 'He will no longer see your orders. Orders already assigned to him stay assigned until you change them.', ok: 'Remove', danger: true,
      run: async () => { await api.removeRider(S.store.id, r.user_id); S.riders = S.riders.filter(x => x.user_id !== r.user_id); S.overlay = null; renderOverlay(); renderPage(); toast('Delivery boy removed'); }}); });
}
function overlayRider() {
  return `<div class="scrim" data-close></div><form class="modal sm" id="rf" role="dialog"><div class="dh"><h3>Add delivery boy</h3><button type="button" class="ibtn" data-close aria-label="Close">${ic('x')}</button></div>
    <div class="db"><label class="f"><span>His LocalMart rider email</span><input class="in" name="email" type="email" required placeholder="name@gmail.com"><small>He must first create an account at mart.sbnapps.com/rider.</small></label></div>
    <div class="df" style="grid-template-columns:1fr 1fr"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">Add</button></div></form>`;
}
function bindRider() {
  $('#rf').onsubmit = async e => { e.preventDefault(); const email = new FormData(e.target).get('email').trim();
    try { await api.addRider(S.store.id, email); S.riders = await api.riders(S.store.id); S.overlay = null; renderOverlay(); renderPage(); toast(`${email} added as delivery boy`); }
    catch (er) { toast(esc(errMsg(er)), 'err'); } };
}

/* ---------------- store settings ---------------- */
function pageStore(el) {
  const s = S.store;
  el.innerHTML = `<div class="grid2"><form id="sf">
    <div class="card panel"><h3>Shop details</h3>
      <div class="imgup">${s.logo_url ? `<img class="pv" id="lgp" src="${esc(s.logo_url)}" alt="">` : `<div class="pv" id="lgp" style="background:var(--o);color:#fff;font-weight:800;font-size:24px">${esc(initials(s.name))}</div>`}
        <div><label class="btn ghost sm" style="cursor:pointer">${ic('upload', 16)} ${s.logo_url ? 'Change logo' : 'Upload logo'}<input type="file" accept="image/*" id="lgf" hidden></label><div class="muted" style="font-size:12.5px;margin-top:6px">Square image works best.</div></div></div>
      <label class="f"><span>Shop name</span><input class="in" name="name" required value="${esc(s.name)}"></label>
      <label class="f"><span>Short description</span><input class="in" name="description" value="${esc(s.description || '')}" placeholder="Your neighbourhood departmental store"></label>
      <div class="row2"><label class="f"><span>Shop phone</span><input class="in" name="phone" inputmode="tel" value="${esc(s.phone || '')}"><small>Customers see this on their order to call you.</small></label>
        <label class="f"><span>Area / village</span><input class="in" name="locality" value="${esc(s.locality || '')}"></label></div>
      <label class="f"><span>Shop address</span><input class="in" name="address" value="${esc(s.address || '')}"></label></div>
    <div class="card panel"><h3>Delivery & order rules</h3>
      <div class="row2"><label class="f"><span>Minimum order (₹)</span><input class="in" name="min_order" type="number" min="0" inputmode="decimal" value="${s.min_order ?? 0}"></label>
        <label class="f"><span>Delivery time shown (minutes)</span><input class="in" name="delivery_eta_minutes" type="number" min="5" inputmode="numeric" value="${s.delivery_eta_minutes ?? 30}"></label></div>
      <div class="row2"><label class="f"><span>Delivery fee (₹)</span><input class="in" name="delivery_fee" type="number" min="0" inputmode="decimal" value="${s.delivery_fee ?? 0}"></label>
        <label class="f"><span>Free delivery above (₹)</span><input class="in" name="free_delivery_above" type="number" min="0" inputmode="decimal" value="${s.free_delivery_above ?? ''}" placeholder="No free delivery"></label></div></div>
    <button class="btn" id="ssave">Save changes</button></form>
    <div><div class="card panel"><h3>How customers see your shop</h3><div class="phonecard" id="spv"></div>
      <p class="muted" style="font-size:13px">Approval: <b style="color:${s.is_active ? 'var(--ok)' : 'var(--amb)'}">${s.is_active ? 'Live in the app' : 'Waiting for LocalMart approval'}</b>${Number(s.commission_percent) ? ` · Commission ${s.commission_percent}%` : ''}</p></div></div></div>`;
  const f = $('#sf'), pv = () => {
    const d = new FormData(f), fr = d.get('free_delivery_above');
    $('#spv').innerHTML = `<div class="scard"><div class="lg">${s.logo_url ? `<img src="${esc(s.logo_url)}" alt="">` : esc(initials(d.get('name')))}</div><div style="flex:1"><b>${esc(d.get('name'))}</b><small>${esc(d.get('locality') || '')}</small>
      <small style="color:#44403c;margin-top:4px">${esc(d.get('delivery_eta_minutes'))} min · Min ${inr(d.get('min_order'))}${fr ? ` · Free above ${inr(fr)}` : ''}</small></div></div>`;
  };
  pv(); f.oninput = pv;
  $('#lgf').onchange = async e => { const file = e.target.files[0]; if (!file) return;
    try { const url = await api.upload(s.id, file); S.store = await api.updateStore(s.id, {logo_url: url}); toast('Logo updated'); renderPage(); } catch (er) { toast(esc(errMsg(er)), 'err'); } };
  f.onsubmit = async e => {
    e.preventDefault(); const d = new FormData(f), b = $('#ssave'); b.disabled = true; b.textContent = 'Saving…';
    const patch = {name: d.get('name').trim(), description: d.get('description').trim() || null, phone: d.get('phone').trim() || null, locality: d.get('locality').trim() || null,
      address: d.get('address').trim() || null, min_order: num(d.get('min_order')) || 0, delivery_eta_minutes: parseInt(d.get('delivery_eta_minutes'), 10) || 30,
      delivery_fee: num(d.get('delivery_fee')) || 0, free_delivery_above: num(d.get('free_delivery_above'))};
    try { S.store = await api.updateStore(s.id, patch); toast('Store settings saved'); render(); }
    catch (er) { toast(esc(errMsg(er)), 'err'); b.disabled = false; b.textContent = 'Save changes'; }
  };
}

/* ---------------- admin ---------------- */
function pageAdmin(el) {
  const ok = S.adminOrders.filter(o => o.status !== 'cancelled'), gmv = ok.reduce((s, o) => s + Number(o.grand_total), 0), com = ok.reduce((s, o) => s + Number(o.commission_amount || 0), 0);
  const per = id => { const os = ok.filter(o => o.store_id === id); return {n: os.length, gmv: os.reduce((s, o) => s + Number(o.grand_total), 0), com: os.reduce((s, o) => s + Number(o.commission_amount || 0), 0)}; };
  el.innerHTML = `<div class="stats"><div class="card stat hl"><small>Sales, last 30 days</small><b>${inr(gmv)}</b></div><div class="card stat"><small>Orders, last 30 days</small><b>${ok.length}</b></div>
      <div class="card stat"><small>Live stores</small><b>${S.adminStores.filter(s => s.is_active).length} / ${S.adminStores.length}</b></div><div class="card stat"><small>Commission earned</small><b>${inr(com)}</b></div></div>
    <div class="bar"><h3 style="margin:0;font-size:17px">Stores</h3><span class="sp"></span><button class="btn" id="ns">${ic('plus', 18)} Add store</button></div>
    <div class="card" style="overflow-x:auto"><table class="tbl"><thead><tr><th>Store</th><th>Logins</th><th>30-day orders</th><th>Commission %</th><th>Live</th><th></th></tr></thead><tbody>
    ${S.adminStores.map(s => { const p = per(s.id), m = S.members.filter(x => x.store_id === s.id);
      return `<tr><td><b>${esc(s.name)}</b><div class="muted" style="font-size:13px">${esc(s.locality || '')}${s.is_open ? ' · open now' : ''}</div></td>
      <td style="font-size:13px">${m.length ? m.map(x => esc(x.email)).join('<br>') : '<span class="muted">No login yet</span>'}<div><button class="btn ghost sm" style="margin-top:6px" data-mem="${s.id}">${ic('plus', 14)} Link login</button></div></td>
      <td>${p.n} · ${inr(p.gmv)}${p.com ? `<div class="muted" style="font-size:12.5px">Commission ${inr(p.com)}</div>` : ''}</td>
      <td><input class="stk" type="number" min="0" max="50" step="0.5" data-com="${s.id}" value="${Number(s.commission_percent) || 0}" aria-label="Commission for ${esc(s.name)}"></td>
      <td><button class="sw ${s.is_active ? 'on' : ''}" data-act="${s.id}" aria-label="Live in app" aria-pressed="${s.is_active}"></button></td>
      <td><button class="btn ghost sm" data-ops="${s.id}">Open panel</button></td></tr>`; }).join('')}</tbody></table></div>
    <p class="muted" style="font-size:13px;margin-top:12px">To give a shop owner a login: Supabase → Authentication → Users → <b>Add user</b> (email + password, auto-confirm), then <b>Link login</b> here and send them the email & password. Commission starts counting on new orders from the moment you set it.</p>`;
  $('#ns').onclick = () => { S.overlay = {type: 'newstore'}; renderOverlay(); };
  el.querySelectorAll('[data-mem]').forEach(b => b.onclick = () => { S.overlay = {type: 'member', sid: b.dataset.mem}; renderOverlay(); });
  el.querySelectorAll('[data-act]').forEach(b => b.onclick = async () => { const s = S.adminStores.find(x => x.id === b.dataset.act);
    try { Object.assign(s, await api.updateStore(s.id, {is_active: !s.is_active})); toast(s.is_active ? `${s.name} is live in the app` : `${s.name} hidden from the app`); renderPage(); } catch (e) { toast(esc(errMsg(e)), 'err'); } });
  el.querySelectorAll('[data-com]').forEach(i => i.onchange = async () => { const s = S.adminStores.find(x => x.id === i.dataset.com);
    try { Object.assign(s, await api.updateStore(s.id, {commission_percent: Number(i.value) || 0})); toast(`Commission for ${s.name}: ${s.commission_percent}%`); } catch (e) { toast(esc(errMsg(e)), 'err'); } });
  el.querySelectorAll('[data-ops]').forEach(b => b.onclick = async () => { const s = S.adminStores.find(x => x.id === b.dataset.ops); await openStore(s); S.page = 'orders'; history.replaceState(null, '', '#orders'); render(); toast(`Viewing ${s.name}`); });
}
function overlayNewStore() {
  return `<div class="scrim" data-close></div><form class="modal sm" id="nsf" role="dialog"><div class="dh"><h3>Add store</h3><button type="button" class="ibtn" data-close aria-label="Close">${ic('x')}</button></div>
    <div class="db"><label class="f"><span>Shop name *</span><input class="in" name="name" required></label><label class="f"><span>Area / village</span><input class="in" name="locality" placeholder="Kreeri"></label>
    <label class="f"><span>Shop phone</span><input class="in" name="phone" inputmode="tel"></label><p class="muted" style="font-size:13px;margin:0">It stays hidden from customers until you switch it Live.</p></div>
    <div class="df" style="grid-template-columns:1fr 1fr"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">Create store</button></div></form>`;
}
function bindNewStore() {
  $('#nsf').onsubmit = async e => { e.preventDefault(); const d = new FormData(e.target);
    try { const s = await api.createStore({name: d.get('name').trim(), locality: d.get('locality').trim() || null, phone: d.get('phone').trim() || null});
      S.adminStores.push(s); S.overlay = null; renderOverlay(); renderPage(); toast(`${s.name} created`); } catch (er) { toast(esc(errMsg(er)), 'err'); } };
}
function overlayMember() {
  const s = S.adminStores.find(x => x.id === S.overlay.sid);
  return `<div class="scrim" data-close></div><form class="modal sm" id="mf" role="dialog"><div class="dh"><h3>Link login to ${esc(s.name)}</h3><button type="button" class="ibtn" data-close aria-label="Close">${ic('x')}</button></div>
    <div class="db"><label class="f"><span>Owner's login email</span><input class="in" name="email" type="email" required placeholder="owner@example.com"><small>Create this login first in Supabase → Authentication → Users.</small></label></div>
    <div class="df" style="grid-template-columns:1fr 1fr"><button type="button" class="btn ghost" data-close>Cancel</button><button class="btn">Link login</button></div></form>`;
}
function bindMember() {
  $('#mf').onsubmit = async e => { e.preventDefault(); const email = new FormData(e.target).get('email').trim();
    try { await api.addMember(S.overlay.sid, email); S.members.push({store_id: S.overlay.sid, email, role: 'owner'}); S.overlay = null; renderOverlay(); renderPage(); toast(`${email} can now log in to this store`); }
    catch (er) { toast(esc(errMsg(er)), 'err'); } };
}

/* refresh "x min ago" labels */
setInterval(() => { if (S.page === 'orders' && !S.overlay && document.visibilityState === 'visible') renderPage(); }, 60000);
boot();
}
