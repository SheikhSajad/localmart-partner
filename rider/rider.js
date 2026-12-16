/* LocalMart Rider — phone page for delivery boys (mart.sbnapps.com/rider) */
{
const CFG = window.LM_CONFIG || {};
const DEMO = !CFG.supabaseUrl || !CFG.supabaseAnonKey;
const $ = s => document.querySelector(s);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const inr = v => '₹' + Number(v || 0).toLocaleString('en-IN', {maximumFractionDigits: 2});
const clock = d => new Date(d).toLocaleTimeString('en-IN', {hour: 'numeric', minute: '2-digit'});
const isToday = d => d && new Date(d).toDateString() === new Date().toDateString();
const errMsg = e => e?.message || String(e);
const IC = {
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 005 5L15 13l5 2v4a2 2 0 01-2 2A16 16 0 013 6a2 2 0 012-2"/>',
  map: '<path d="M12 21s-7-6.4-7-11.8a7 7 0 0114 0C19 14.6 12 21 12 21z"/><circle cx="12" cy="9.3" r="2.5"/>',
  chat: '<path d="M4 20l1.5-4A8 8 0 1112 20a8 8 0 01-4-1z"/>', out: '<path d="M15 4h3a2 2 0 012 2v12a2 2 0 01-2 2h-3M10 17l5-5-5-5M15 12H3"/>',
  bike: '<circle cx="6" cy="17" r="3"/><circle cx="18" cy="17" r="3"/><path d="M6 17l4-7h5l3 7M10 10L9 7H7M15 10l2-3h2"/>', check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  refresh: '<path d="M20 12a8 8 0 11-2.3-5.6M20 4v5h-5"/>'
};
const ic = (n, s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${IC[n]}</svg>`;
const STATUS = {placed: 'New', accepted: 'Accepted', packed: 'Packed', out_for_delivery: 'On the way', delivered: 'Delivered', cancelled: 'Cancelled'};

/* ---------- data ---------- */
function supaApi() {
  const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey, {db: {schema: CFG.schema || 'public'}});
  const q = async p => { const {data, error} = await p; if (error) throw error; return data; };
  return {
    async user() { return (await sb.auth.getSession()).data.session?.user || null; },
    async signIn(email, password) { const {error} = await sb.auth.signInWithPassword({email, password}); if (error) throw error; },
    async signUp(email, password, name, phone) {
      const {data, error} = await sb.auth.signUp({email, password, options: {data: {full_name: name, phone}}});
      if (error) throw error;
      if (data.session) await sb.from('profiles').update({full_name: name, phone}).eq('id', data.user.id);
      return !!data.session;
    },
    async signOut() { await sb.auth.signOut(); },
    async me() {
      const u = (await sb.auth.getUser()).data.user;
      const prof = await q(sb.from('profiles').select('full_name, phone').eq('id', u.id).maybeSingle());
      if (prof && !prof.full_name && u.user_metadata?.full_name)
        await sb.from('profiles').update({full_name: u.user_metadata.full_name, phone: u.user_metadata.phone || null}).eq('id', u.id);
      const mem = await q(sb.from('store_members').select('stores(id, name, phone)').eq('user_id', u.id).eq('role', 'rider'));
      return {id: u.id, email: u.email, name: prof?.full_name || u.user_metadata?.full_name || u.email.split('@')[0], stores: mem.map(m => m.stores).filter(Boolean)};
    },
    orders: uid => q(sb.from('orders').select('*, stores(name, phone), order_items(name, unit, qty)').eq('rider_id', uid)
      .gte('created_at', new Date(Date.now() - 7 * 864e5).toISOString()).order('created_at', {ascending: false})),
    act: (id, action, cash) => q(sb.rpc('rider_update', {p_order_id: id, p_action: action, p_cash: cash ?? null})),
    subscribe(uid, cb) {
      const ch = sb.channel('rider-' + uid).on('postgres_changes', {event: '*', schema: CFG.schema || 'public', table: 'orders', filter: `rider_id=eq.${uid}`}, p => cb(p.eventType, p.new)).subscribe();
      return () => sb.removeChannel(ch);
    }
  };
}
function demoApi() {
  const t = m => new Date(Date.now() - m * 6e4).toISOString();
  const O = (no, name, phone, line1, landmark, items, total, status, mins, extra = {}) => ({id: 'o' + no, order_no: no, status, created_at: t(mins), grand_total: total, stores: {name: 'Needs Store', phone: '9906000000'},
    address: {full_name: name, phone, line1, landmark, locality: 'Kreeri'}, order_items: items.map(([n, u, q]) => ({name: n, unit: u, qty: q})), note: null, ...extra});
  const orders = [
    O(1025, 'Mir Aadil', '9906010022', 'House 22, Gund Mohalla', 'Govt School', [['Aashirvaad Atta', '5 kg', 1], ['Desi Ghee', '500 ml', 1], ['Lipton Tea', '500 g', 1]], 874, 'out_for_delivery', 34, {note: 'Call before coming'}),
    O(1026, 'Tariq Hussain', '9906045533', 'Bagh-e-Mehtab', '', [['Kashmiri Kulcha', '6 pc', 2], ['Bread', '400 g', 1]], 175, 'packed', 18),
    O(1022, 'Rubeena Akhter', '9906024622', 'Near Bus Stand', '', [['Bread', '400 g', 2], ['Butter', '100 g', 1]], 168, 'delivered', 190, {delivered_at: t(170), cash_collected: 168}),
  ];
  return {
    demo: true,
    async user() { try { return sessionStorage.getItem('lm_rider') ? {} : null; } catch (_) { return null; } },
    async signIn() { try { sessionStorage.setItem('lm_rider', '1'); } catch (_) {} },
    async signUp() { try { sessionStorage.setItem('lm_rider', '1'); } catch (_) {} return true; },
    async signOut() { try { sessionStorage.removeItem('lm_rider'); } catch (_) {} },
    async me() { return {id: 'r1', email: 'bilal.delivery@gmail.com', name: 'Bilal Ahmad', stores: [{id: 's1', name: 'Needs Store', phone: '9906000000'}]}; },
    async orders() { return orders.map(o => structuredClone(o)); },
    async act(id, action, cash) { const o = orders.find(x => x.id === id);
      if (action === 'picked') o.status = 'out_for_delivery'; else { o.status = 'delivered'; o.delivered_at = new Date().toISOString(); o.cash_collected = cash ?? o.grand_total; } },
    subscribe(uid, cb) { const tm = setTimeout(() => { const n = O(1028, 'Asif Lone', '9906077101', 'Hanjiwera road', 'Petrol pump', [['Rajma', '1 kg', 1], ['Mustard Oil', '1 L', 1], ['Surf Excel', '1 kg', 2]], 611, 'accepted', 0); orders.unshift(n); cb('UPDATE', n); }, 12000); return () => clearTimeout(tm); }
  };
}
const api = DEMO ? demoApi() : supaApi();

/* ---------- state ---------- */
const S = {me: null, orders: [], tab: 'todo', mode: 'login', unsub: null};
function toast(m, k = '') { const t = document.createElement('div'); t.className = 'toast ' + k; t.textContent = m; $('#toasts').appendChild(t); setTimeout(() => t.remove(), 3500); }
let actx;
function ding() { try { actx = actx || new (window.AudioContext || window.webkitAudioContext)();
  [988, 1319, 1568].forEach((f, i) => { const o = actx.createOscillator(), g = actx.createGain(), t = actx.currentTime + i * .15; o.frequency.value = f;
    g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(.3, t + .01); g.gain.exponentialRampToValueAtTime(.001, t + .6); o.connect(g).connect(actx.destination); o.start(t); o.stop(t + .65); });
  navigator.vibrate?.([200, 100, 200]); } catch (_) {} }

async function boot() {
  try {
    if (!(await api.user())) return renderAuth();
    S.me = await api.me();
    if (!S.me.stores.length) return renderWaiting();
    S.orders = await api.orders(S.me.id);
    S.unsub && S.unsub();
    S.unsub = api.subscribe(S.me.id, async (type, row) => {
      const fresh = await api.orders(S.me.id); const was = new Set(S.orders.map(o => o.id)); S.orders = fresh;
      if (row && !was.has(row.id) && row.status !== 'delivered') { ding(); toast(`New delivery #${row.order_no} assigned to you`); }
      render();
    });
    render();
  } catch (e) { $('#root').innerHTML = `<div class="boot"><div style="text-align:center;padding:20px"><b>Could not load</b><p class="muted">${esc(errMsg(e))}</p><button class="btn" onclick="location.reload()">Try again</button></div></div>`; }
}

function renderAuth() {
  const reg = S.mode === 'register';
  $('#root').innerHTML = `<div class="rw"><div class="rh"><div class="t"><span style="width:40px;height:40px;border-radius:12px;background:#fff;color:var(--o);display:grid;place-items:center">${ic('bike', 24)}</span><b>LocalMart Rider</b></div>
      <p style="margin:12px 0 0;opacity:.92">For delivery boys of LocalMart stores. See your deliveries, call customers and mark orders delivered.</p></div>
    <form class="auth" id="af"><div class="seg"><button type="button" class="${reg ? '' : 'on'}" data-m="login">Log in</button><button type="button" class="${reg ? 'on' : ''}" data-m="register">Create account</button></div>
      ${DEMO ? '<div class="demo-note"><b>Demo mode.</b> Any details work.</div>' : ''}
      ${reg ? `<label class="f"><span>Your name</span><input class="in" name="name" required autocomplete="name"></label>
      <label class="f"><span>Mobile number</span><input class="in" name="phone" required inputmode="tel" pattern="[0-9+ ]{10,14}" autocomplete="tel" placeholder="10-digit number"></label>` : ''}
      <label class="f"><span>Email</span><input class="in" name="email" type="email" required autocomplete="username" value="${DEMO && !reg ? 'bilal.delivery@gmail.com' : ''}"></label>
      <label class="f"><span>Password</span><input class="in" name="password" type="password" required minlength="6" autocomplete="${reg ? 'new-password' : 'current-password'}" value="${DEMO && !reg ? 'demo1234' : ''}"></label>
      <button class="btn block" id="ab" style="height:50px">${reg ? 'Create account' : 'Log in'}</button>
      ${reg ? '<p class="muted" style="font-size:13px">After creating your account, send your email to the store owner so he can add you.</p>' : ''}
      <div class="by" style="justify-content:center">A product by <b>SBN<i>Apps</i></b></div></form></div>`;
  document.querySelectorAll('[data-m]').forEach(b => b.onclick = () => { S.mode = b.dataset.m; renderAuth(); });
  $('#af').onsubmit = async e => {
    e.preventDefault(); const d = new FormData(e.target), b = $('#ab'); b.disabled = true;
    try {
      if (reg) { const ok = await api.signUp(d.get('email').trim(), d.get('password'), d.get('name').trim(), d.get('phone').trim());
        if (!ok) { toast('Account created. Confirm the email we sent you, then log in.'); S.mode = 'login'; return renderAuth(); } }
      else await api.signIn(d.get('email').trim(), d.get('password'));
      ding(); await boot();
    } catch (er) { toast(errMsg(er) === 'Invalid login credentials' ? 'Wrong email or password' : errMsg(er), 'err'); b.disabled = false; }
  };
}
function renderWaiting() {
  $('#root').innerHTML = `<div class="rw"><div class="rh"><div class="t"><b>Hi ${esc(S.me.name)}</b><button class="ibtn" id="so" aria-label="Log out">${ic('out')}</button></div></div>
    <div class="card" style="margin:16px;padding:20px;text-align:center"><b style="font-size:17px">Almost ready</b>
      <p class="muted">Send this email to your store owner. Once he adds you as a delivery boy, your orders will show here.</p>
      <div style="font-size:18px;font-weight:700;background:#f6f2ee;border-radius:10px;padding:12px;word-break:break-all">${esc(S.me.email)}</div>
      <div style="display:grid;gap:8px;margin-top:14px"><a class="btn" href="https://wa.me/?text=${encodeURIComponent('Please add me as LocalMart delivery boy: ' + S.me.email)}" target="_blank" rel="noopener">Send on WhatsApp</a>
      <button class="btn ghost" onclick="location.reload()">${ic('refresh', 18)} I've been added — refresh</button></div></div></div>`;
  $('#so').onclick = async () => { await api.signOut(); location.reload(); };
}

const active = o => ['accepted', 'packed', 'out_for_delivery'].includes(o.status);
function render() {
  const todo = S.orders.filter(active), done = S.orders.filter(o => o.status === 'delivered' && isToday(o.delivered_at));
  const cash = done.reduce((s, o) => s + Number(o.cash_collected ?? o.grand_total), 0);
  const list = S.tab === 'todo' ? todo : done;
  $('#root').innerHTML = `<div class="rw"><div class="rh"><div class="t"><span style="width:40px;height:40px;border-radius:50%;background:#fff;color:var(--o);display:grid;place-items:center;font-weight:800">${esc(S.me.name[0] || 'R').toUpperCase()}</span>
      <b>${esc(S.me.name)}<small style="display:block;font-size:12.5px;font-weight:500;opacity:.9">${esc(S.me.stores.map(s => s.name).join(', '))}</small></b>
      <button class="ibtn" id="rf" aria-label="Refresh">${ic('refresh')}</button><button class="ibtn" id="so" aria-label="Log out">${ic('out')}</button></div>
      <div class="rsum"><div><small>To deliver</small><b>${todo.length}</b></div><div><small>Delivered today</small><b>${done.length}</b></div><div><small>Cash today</small><b>${inr(cash)}</b></div></div></div>
    <div class="rtabs"><button class="tab ${S.tab === 'todo' ? 'on' : ''}" data-t="todo">To deliver${todo.length ? ` <i>${todo.length}</i>` : ''}</button><button class="tab ${S.tab === 'done' ? 'on' : ''}" data-t="done">Done today</button></div>
    ${list.length ? list.map(card).join('') : `<div class="card empty" style="margin:10px 14px"><b>${S.tab === 'todo' ? 'No deliveries right now' : 'Nothing delivered yet today'}</b>${S.tab === 'todo' ? 'Keep this page open — new orders appear here with a sound.' : ''}</div>`}
    <div class="by" style="justify-content:center">LocalMart Rider · by <b>SBN<i>Apps</i></b></div></div>`;
  document.querySelectorAll('[data-t]').forEach(b => b.onclick = () => { S.tab = b.dataset.t; render(); });
  $('#so').onclick = async () => { S.unsub && S.unsub(); await api.signOut(); location.reload(); };
  $('#rf').onclick = async () => { S.orders = await api.orders(S.me.id); render(); toast('Updated'); };
  document.querySelectorAll('[data-pick]').forEach(b => b.onclick = () => act(b, b.dataset.pick, 'picked'));
  document.querySelectorAll('[data-del]').forEach(b => b.onclick = () => deliver(b.dataset.del));
}
function card(o) {
  const a = o.address, ph = String(a.phone || '').replace(/\D/g, '').slice(-10), items = o.order_items.reduce((s, i) => s + i.qty, 0);
  const addr = [a.line1, a.landmark ? 'near ' + a.landmark : '', a.locality].filter(Boolean).join(', ');
  const map = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(addr + ', Baramulla, Jammu and Kashmir');
  const done = o.status === 'delivered';
  return `<div class="card ro"><div class="top"><b>#${o.order_no} · ${esc(a.full_name)}</b><span class="pill s-${o.status}">${STATUS[o.status]}</span></div>
    <div class="muted" style="font-size:13px">${esc(o.stores?.name || '')} · ${clock(o.created_at)} · ${items} item${items > 1 ? 's' : ''}</div>
    <div class="amt"><span>${done ? 'Collected' : 'Collect in cash'}</span><b>${inr(done ? (o.cash_collected ?? o.grand_total) : o.grand_total)}</b></div>
    <div class="addr">${ic('map', 16).replace('<svg', '<svg style="display:inline;vertical-align:-3px;margin-right:4px;color:var(--o)"')}${esc(addr)}</div>
    ${o.note ? `<div class="note" style="margin-top:8px">${esc(o.note)}</div>` : ''}
    ${done ? `<div class="muted" style="margin-top:8px;font-size:13px">Delivered at ${clock(o.delivered_at)}</div>` : `<div class="acts">
      <a href="tel:+91${ph}">${ic('phone')}Call</a><a href="${map}" target="_blank" rel="noopener">${ic('map')}Map</a><a href="https://wa.me/91${ph}" target="_blank" rel="noopener">${ic('chat')}WhatsApp</a></div>
      ${o.status === 'out_for_delivery' ? `<button class="btn ok big" data-del="${o.id}">${ic('check')} Delivered · collected ${inr(o.grand_total)}</button>`
        : `<button class="btn big" data-pick="${o.id}">${ic('bike')} Picked up from store</button><button class="btn ghost big" style="margin-top:8px;height:46px;font-size:14px" data-del="${o.id}">Mark delivered</button>`}`}
    <details><summary>Items (${items})</summary>${o.order_items.map(i => `<div style="padding:3px 0">${i.qty} × ${esc(i.name)}${i.unit ? ' <span class="muted">(' + esc(i.unit) + ')</span>' : ''}</div>`).join('')}</details></div>`;
}
async function act(btn, id, action, cash) {
  btn.disabled = true;
  try { await api.act(id, action, cash); S.orders = await api.orders(S.me.id); render(); toast(action === 'picked' ? 'Picked up — customer can see you are on the way' : 'Delivered. Shukriya!'); }
  catch (e) { toast(errMsg(e), 'err'); btn.disabled = false; }
}
function deliver(id) {
  const o = S.orders.find(x => x.id === id);
  const wrap = document.createElement('div');
  wrap.innerHTML = `<div class="scrim"></div><form class="modal sm" role="dialog"><div class="dh"><h3>Delivered #${o.order_no}?</h3></div>
    <div class="db"><label class="f"><span>Cash collected (₹)</span><input class="in" name="cash" type="number" min="0" step="1" inputmode="numeric" value="${Number(o.grand_total)}" required><small>Order total is ${inr(o.grand_total)}. Change only if the customer paid a different amount.</small></label></div>
    <div class="df" style="grid-template-columns:1fr 1fr"><button type="button" class="btn ghost" data-x>Not yet</button><button class="btn ok">Yes, delivered</button></div></form>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.querySelector('.scrim').onclick = close; wrap.querySelector('[data-x]').onclick = close;
  wrap.querySelector('form').onsubmit = async e => { e.preventDefault(); const c = Number(new FormData(e.target).get('cash')); close(); await act(document.createElement('button'), id, 'delivered', c); };
}
setInterval(() => { if (S.me && document.visibilityState === 'visible') api.orders(S.me.id).then(o => { S.orders = o; render(); }).catch(() => {}); }, 60000);
boot();
}
