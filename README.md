# LocalMart Partner — mart.sbnapps.com

Web panel for store owners (orders, products, store settings) and for you (admin: stores, logins, commission).
Plain HTML/CSS/JS + Supabase — no build step. Open `index.html` and it runs as a **demo** until `config.js` has keys.

## Files
- `index.html`, `styles.css`, `app.js` — the panel
- `config.js` — Supabase URL + anon key (empty = demo mode)
- `schema.sql`, `seed.sql` — main database (same as the Flutter app)
- `supabase_partner.sql` — extra functions for this panel (run after schema.sql)
- `CNAME`, `.nojekyll` — GitHub Pages hosting at mart.sbnapps.com

## Go live
1. **Supabase**: new project → SQL editor → run `schema.sql`, `seed.sql`, `supabase_partner.sql`.
2. **Your admin login**: Authentication → Users → Add user (your email + password, auto-confirm). Then in SQL:
   `update profiles set role = 'admin' where id = (select id from auth.users where email = 'YOUR_EMAIL');`
3. **Needs Store owner login**: Add user (their email + password) → log in to the panel as admin → Admin → Needs Store → *Link login*.
4. **Keys**: paste Project URL + anon key into `config.js` (the anon key is safe in the browser; RLS protects data).
5. **Host**:
   ```bash
   cd localmart-partner
   git init && git add . && git commit -m "LocalMart Partner panel"
   gh repo create localmart-partner --public --source=. --push
   gh api -X POST repos/SheikhSajad/localmart-partner/pages -f "source[branch]=main" -f "source[path]=/"
   ```
6. **DNS (GoDaddy → sbnapps.com)**: add CNAME `mart` → `sheikhsajad.github.io`. After it resolves, tick *Enforce HTTPS* in the repo's Pages settings.

## Notes
- New orders arrive live (Supabase Realtime) with a sound; keep the tab open on the shop's phone/PC.
- Store owners cannot change "Live" approval or commission — only admin.
- Product photos go to the `product-images` storage bucket under the store's id.
