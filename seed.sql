-- Starter data: categories + Needs Store with a few sample products.
-- Run after schema.sql. Replace sample products with the real ones later
-- (the dealer panel will do this).

insert into categories (name, sort_order) values
  ('Atta, Rice & Dal', 1),
  ('Oil & Ghee', 2),
  ('Masala & Spices', 3),
  ('Dairy & Bread', 4),
  ('Snacks & Biscuits', 5),
  ('Tea & Beverages', 6),
  ('Cleaning & Household', 7),
  ('Personal Care', 8),
  ('Baby Care', 9)
on conflict (name) do nothing;

insert into stores (id, name, description, locality, phone, is_open, is_active,
                    min_order, delivery_fee, free_delivery_above, delivery_eta_minutes)
values ('11111111-1111-1111-1111-111111111111', 'Needs Store',
        'Your neighbourhood departmental store', 'Kreeri', null,
        true, true, 100, 20, 499, 30)
on conflict (id) do nothing;

insert into products (store_id, category_id, name, unit, mrp, price, stock)
select '11111111-1111-1111-1111-111111111111', c.id, p.name, p.unit, p.mrp, p.price, p.stock
from (values
  ('Atta, Rice & Dal',    'Aashirvaad Whole Wheat Atta', '5 kg',   310, 289, 25),
  ('Atta, Rice & Dal',    'Basmati Rice',                '1 kg',   140, 125, 40),
  ('Atta, Rice & Dal',    'Rajma (Kidney Beans)',        '1 kg',   180, 165, null),
  ('Oil & Ghee',          'Mustard Oil',                 '1 L',    185, 170, 30),
  ('Oil & Ghee',          'Desi Ghee',                   '500 ml', 330, 315, 15),
  ('Masala & Spices',     'Turmeric Powder',             '200 g',   60,  55, null),
  ('Masala & Spices',     'Kashmiri Red Chilli Powder',  '200 g',  110,  99, null),
  ('Dairy & Bread',       'Bread (White)',               '400 g',   45,  45, 20),
  ('Snacks & Biscuits',   'Parle-G Biscuits',            '800 g',  100,  95, null),
  ('Tea & Beverages',     'Lipton Green Label Tea',      '500 g',  290, 270, 18),
  ('Cleaning & Household','Surf Excel Detergent',        '1 kg',   145, 138, null),
  ('Personal Care',       'Lifebuoy Soap (pack of 4)',   '4 pc',   150, 139, null)
) as p(cat, name, unit, mrp, price, stock)
join categories c on c.name = p.cat;

-- After the Needs Store owner signs up (phone OTP or email on the dealer
-- panel), link the login to the store:
-- insert into store_members (store_id, user_id, role)
-- values ('11111111-1111-1111-1111-111111111111', '<owner auth user id>', 'owner');
--
-- Make yourself platform admin:
-- update profiles set role = 'admin' where id = '<your auth user id>';
