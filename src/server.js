require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');

const app = express();
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false }
});
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32) throw new Error('Set JWT_SECRET to a random value of at least 32 characters.');
if (!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD.length < 12) throw new Error('Set ADMIN_PASSWORD to at least 12 characters.');

app.use(helmet({ contentSecurityPolicy: false }));
app.use(express.json({ limit: '30kb' }));
const publicDir = path.join(__dirname, '..', 'public');
const uploadsDir = path.join(publicDir, 'uploads');
fs.mkdirSync(uploadsDir, { recursive: true });
app.use('/uploads', express.static(uploadsDir));
app.use(express.static(publicDir));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 }, fileFilter: (req, file, cb) => {
 const allowed = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };
 if (!allowed[file.mimetype]) return cb(new Error('Upload a JPG, PNG, WEBP or GIF image.'));
 file.extension = allowed[file.mimetype]; cb(null, true);
} });
const deleteManagedImage = image => {
 if (!image || !image.startsWith('/uploads/')) return;
 const filename = path.basename(image);
 const target = path.join(uploadsDir, filename);
 if (path.dirname(target) === uploadsDir && fs.existsSync(target)) fs.unlinkSync(target);
};
app.use('/api/', rateLimit({ windowMs: 15 * 60 * 1000, limit: 180, standardHeaders: true, legacyHeaders: false }));

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS admins (id SERIAL PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS products (
      id SERIAL PRIMARY KEY, name TEXT NOT NULL, category TEXT DEFAULT 'Featured',
      description TEXT NOT NULL, price REAL DEFAULT 0, image TEXT DEFAULT '', badge TEXT DEFAULT '',
      active INTEGER DEFAULT 1, created_at TIMESTAMPTZ DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS orders (
      id SERIAL PRIMARY KEY, product_id INTEGER, product_name TEXT NOT NULL,
      customer_name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, quantity INTEGER DEFAULT 1,
      location TEXT DEFAULT '', notes TEXT DEFAULT '', status TEXT DEFAULT 'New', created_at TIMESTAMPTZ DEFAULT NOW(),
      FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE SET NULL
    );
  `);
  const adminEmail = (process.env.ADMIN_EMAIL || 'admin@example.com').toLowerCase();
  const existing = await pool.query('SELECT id FROM admins WHERE email = $1', [adminEmail]);
  if (existing.rows.length === 0) {
    await pool.query('INSERT INTO admins (email, password_hash) VALUES ($1, $2)', [adminEmail, bcrypt.hashSync(process.env.ADMIN_PASSWORD, 12)]);
  }
  const count = await pool.query('SELECT COUNT(*) AS n FROM products');
  if (Number(count.rows[0].n) === 0) {
    const seed = 'INSERT INTO products (name, category, description, price, image, badge) VALUES ($1,$2,$3,$4,$5,$6)';
    await pool.query(seed, ['Digital Air Fryer', 'Home Appliances', 'Enjoy convenient cooking with an easy-to-use air fryer for crisp, delicious meals with less oil.', 85000, 'https://images.unsplash.com/photo-1585515320310-259814833e62?w=900', 'Popular']);
    await pool.query(seed, ['Stainless Steel Cookware Set', 'Kitchen Utensils', 'A practical cookware set for preparing everyday family meals with confidence.', 68000, 'https://images.unsplash.com/photo-1584990347449-a7f5d4c7f7b3?w=900', 'Kitchen essential']);
    await pool.query(seed, ['Kitchen Utensil Set', 'Kitchen Utensils', 'Useful everyday utensils to help with stirring, serving, mixing and food preparation.', 18000, 'https://images.unsplash.com/photo-1556911220-e15b29be8c8f?w=900', 'Everyday essential']);
  }
  await pool.query('UPDATE products SET name=$1, category=$2, description=$3, price=$4, image=$5, badge=$6 WHERE name=$7', ['Digital Air Fryer','Home Appliances','Enjoy convenient cooking with an easy-to-use air fryer for crisp, delicious meals with less oil.',85000,'https://images.unsplash.com/photo-1585515320310-259814833e62?w=900','Popular','The Everyday Essential']);
  await pool.query('UPDATE products SET name=$1, category=$2, description=$3, price=$4, image=$5, badge=$6 WHERE name=$7', ['Stainless Steel Cookware Set','Kitchen Utensils','A practical cookware set for preparing everyday family meals with confidence.',68000,'https://images.unsplash.com/photo-1584990347449-a7f5d4c7f7b3?w=900','Kitchen essential','The Modern Classic']);
  await pool.query('UPDATE products SET name=$1, category=$2, description=$3, price=$4, image=$5, badge=$6 WHERE name=$7', ['Kitchen Utensil Set','Kitchen Utensils','Useful everyday utensils to help with stirring, serving, mixing and food preparation.',18000,'https://images.unsplash.com/photo-1556911220-e15b29be8c8f?w=900','Everyday essential','The Signature Edit']);
}

const clean = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const auth = (req, res, next) => {
 try {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const payload = jwt.verify(token, JWT_SECRET);
  req.admin = payload; next();
 } catch { res.status(401).json({ error: 'Please sign in again.' }); }
};
const emailOk = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

app.get('/api/store', async (req, res) => {
 const r = await pool.query('SELECT id,name,category,description,price,image,badge FROM products WHERE active=1 ORDER BY created_at DESC');
 res.json({ name: process.env.STORE_NAME || 'T&C Imported Goods', tagline: process.env.STORE_TAGLINE || 'Home essentials. Everyday convenience.', currency: process.env.CURRENCY || 'NGN', products: r.rows });
});
app.post('/api/orders', rateLimit({ windowMs: 60 * 60 * 1000, limit: 8, message: { error: 'Too many requests. Please try again later.' } }), async (req, res) => {
 const name = clean(req.body.name, 100), email = clean(req.body.email, 160), phone = clean(req.body.phone, 40);
 const productId = Number(req.body.productId), quantity = Math.max(1, Math.min(99, Number(req.body.quantity) || 1));
 if (name.length < 2 || !emailOk(email) || phone.length < 7) return res.status(400).json({ error: 'Please provide your name, a valid email and phone number.' });
 const product = await pool.query('SELECT id,name FROM products WHERE id=$1 AND active=1', [productId]);
 if (!product.rows[0]) return res.status(400).json({ error: 'Please select an available product.' });
 const result = await pool.query(`INSERT INTO orders (product_id,product_name,customer_name,email,phone,quantity,location,notes) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`, [product.rows[0].id, product.rows[0].name, name, email, phone, quantity, clean(req.body.location, 180), clean(req.body.notes, 1000)]);
 res.status(201).json({ message: 'Your request has been received. Our team will contact you shortly.', orderId: result.rows[0].id });
});
app.post('/api/admin/login', rateLimit({ windowMs: 15 * 60 * 1000, limit: 8 }), async (req, res) => {
 const email = clean(req.body.email, 160).toLowerCase();
 const admin = await pool.query('SELECT * FROM admins WHERE email=$1', [email]);
 if (!admin.rows[0] || !bcrypt.compareSync(String(req.body.password || ''), admin.rows[0].password_hash)) return res.status(401).json({ error: 'Incorrect email or password.' });
 const token = jwt.sign({ id: admin.rows[0].id, email: admin.rows[0].email }, JWT_SECRET, { expiresIn: '8h' });
 res.json({ token, email: admin.rows[0].email });
});
app.get('/api/admin/overview', auth, async (req, res) => {
 const p = await pool.query('SELECT COUNT(*) n FROM products');
 const o = await pool.query('SELECT COUNT(*) n FROM orders');
 const n = await pool.query("SELECT COUNT(*) n FROM orders WHERE status='New'");
 res.json({ products: Number(p.rows[0].n), orders: Number(o.rows[0].n), newOrders: Number(n.rows[0].n) });
});
app.post('/api/admin/upload', auth, (req, res) => {
 upload.single('image')(req, res, err => {
  if (err) return res.status(400).json({ error: err.message || 'Image upload failed.' });
  if (!req.file) return res.status(400).json({ error: 'Choose an image to upload.' });
  const filename = `${crypto.randomUUID()}${req.file.extension}`;
  fs.writeFileSync(path.join(uploadsDir, filename), req.file.buffer);
  res.status(201).json({ image: `/uploads/${filename}` });
 });
});
app.get('/api/admin/products', auth, async (req, res) => { const r = await pool.query('SELECT * FROM products ORDER BY created_at DESC'); res.json(r.rows); });
app.post('/api/admin/products', auth, async (req, res) => {
 const p = req.body; const name=clean(p.name,120), description=clean(p.description,1000), price=Number(p.price);
 if (!name || !description || !Number.isFinite(price) || price < 0) return res.status(400).json({error:'Name, description and a valid price are required.'});
 const result = await pool.query('INSERT INTO products (name,category,description,price,image,badge,active) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id', [name,clean(p.category,80)||'Featured',description,price,clean(p.image,1000),clean(p.badge,40),p.active===false?0:1]);
 res.status(201).json({id:result.rows[0].id});
});
app.put('/api/admin/products/:id', auth, async (req, res) => {
 const p=req.body, name=clean(p.name,120), description=clean(p.description,1000), price=Number(p.price);
 if (!name || !description || !Number.isFinite(price) || price < 0) return res.status(400).json({error:'Name, description and a valid price are required.'});
 const previous = await pool.query('SELECT image FROM products WHERE id=$1', [req.params.id]);
 if (!previous.rows[0]) return res.status(404).json({error:'Product not found.'});
 const nextImage=clean(p.image,1000);
 const result = await pool.query('UPDATE products SET name=$1,category=$2,description=$3,price=$4,image=$5,badge=$6,active=$7 WHERE id=$8', [name,clean(p.category,80)||'Featured',description,price,nextImage,clean(p.badge,40),p.active===false?0:1,req.params.id]);
 if (result.rowCount && previous.rows[0].image !== nextImage) deleteManagedImage(previous.rows[0].image);
 res.json({ok:true});
});
app.delete('/api/admin/products/:id', auth, async (req,res)=>{ const previous = await pool.query('SELECT image FROM products WHERE id=$1', [req.params.id]); if(!previous.rows[0])return res.status(404).json({error:'Product not found.'}); await pool.query('DELETE FROM products WHERE id=$1', [req.params.id]); deleteManagedImage(previous.rows[0].image); res.json({ok:true}); });
app.get('/api/admin/orders', auth, async (req,res)=>{ const r = await pool.query('SELECT * FROM orders ORDER BY created_at DESC'); res.json(r.rows); });
app.patch('/api/admin/orders/:id', auth, async (req,res)=>{
 const allowed=['New','Contacted','Confirmed','Completed','Cancelled']; const status=clean(req.body.status,20);
 if(!allowed.includes(status))return res.status(400).json({error:'Invalid order status.'});
 const r = await pool.query('UPDATE orders SET status=$1 WHERE id=$2', [status,req.params.id]); if(!r.rowCount)return res.status(404).json({error:'Order not found.'}); res.json({ok:true});
});
app.get('/admin', (req,res)=>res.sendFile(path.join(__dirname,'..','public','admin.html')));
app.get('*', (req,res)=>res.sendFile(path.join(__dirname,'..','public','index.html')));
initDb().then(() => {
  app.listen(PORT, '0.0.0.0', () => console.log(`Storefront running on port ${PORT}`));
}).catch(e => { console.error(e); process.exit(1); });
