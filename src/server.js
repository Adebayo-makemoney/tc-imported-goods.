require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');

const app = express();
const db = new Database(path.join(__dirname, '..', 'store.db'));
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

// Database schema and first-run admin account.
db.exec(`
CREATE TABLE IF NOT EXISTS admins (id INTEGER PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS products (
 id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, category TEXT DEFAULT 'Featured',
 description TEXT NOT NULL, price REAL DEFAULT 0, image TEXT DEFAULT '', badge TEXT DEFAULT '',
 active INTEGER DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS orders (
 id INTEGER PRIMARY KEY AUTOINCREMENT, product_id INTEGER, product_name TEXT NOT NULL,
 customer_name TEXT NOT NULL, email TEXT NOT NULL, phone TEXT NOT NULL, quantity INTEGER DEFAULT 1,
 location TEXT DEFAULT '', notes TEXT DEFAULT '', status TEXT DEFAULT 'New', created_at TEXT DEFAULT CURRENT_TIMESTAMP,
 FOREIGN KEY(product_id) REFERENCES products(id) ON DELETE SET NULL
);
`);
const adminEmail = (process.env.ADMIN_EMAIL || 'admin@example.com').toLowerCase();
const existingAdmin = db.prepare('SELECT id FROM admins WHERE email = ?').get(adminEmail);
if (!existingAdmin) db.prepare('INSERT INTO admins (email, password_hash) VALUES (?, ?)').run(adminEmail, bcrypt.hashSync(process.env.ADMIN_PASSWORD, 12));

const count = db.prepare('SELECT COUNT(*) AS n FROM products').get().n;
if (!count) {
 const seed = db.prepare('INSERT INTO products (name, category, description, price, image, badge) VALUES (?, ?, ?, ?, ?, ?)');
 seed.run('Digital Air Fryer', 'Home Appliances', 'Enjoy convenient cooking with an easy-to-use air fryer for crisp, delicious meals with less oil.', 85000, 'https://images.unsplash.com/photo-1585515320310-259814833e62?w=900', 'Popular');
 seed.run('Stainless Steel Cookware Set', 'Kitchen Utensils', 'A practical cookware set for preparing everyday family meals with confidence.', 68000, 'https://images.unsplash.com/photo-1584990347449-a7f5d4c7f7b3?w=900', 'Kitchen essential');
 seed.run('Kitchen Utensil Set', 'Kitchen Utensils', 'Useful everyday utensils to help with stirring, serving, mixing and food preparation.', 18000, 'https://images.unsplash.com/photo-1556911220-e15b29be8c8f?w=900', 'Everyday essential');
}

// Refresh only the original untouched demo entries; leave any products edited by the store owner alone.
const demoRefresh = db.prepare('UPDATE products SET name=?, category=?, description=?, price=?, image=?, badge=? WHERE name=?');
demoRefresh.run('Digital Air Fryer','Home Appliances','Enjoy convenient cooking with an easy-to-use air fryer for crisp, delicious meals with less oil.',85000,'https://images.unsplash.com/photo-1585515320310-259814833e62?w=900','Popular','The Everyday Essential');
demoRefresh.run('Stainless Steel Cookware Set','Kitchen Utensils','A practical cookware set for preparing everyday family meals with confidence.',68000,'https://images.unsplash.com/photo-1584990347449-a7f5d4c7f7b3?w=900','Kitchen essential','The Modern Classic');
demoRefresh.run('Kitchen Utensil Set','Kitchen Utensils','Useful everyday utensils to help with stirring, serving, mixing and food preparation.',18000,'https://images.unsplash.com/photo-1556911220-e15b29be8c8f?w=900','Everyday essential','The Signature Edit');

const clean = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const auth = (req, res, next) => {
 try {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const payload = jwt.verify(token, JWT_SECRET);
  req.admin = payload; next();
 } catch { res.status(401).json({ error: 'Please sign in again.' }); }
};
const emailOk = v => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);

app.get('/api/store', (req, res) => {
 const products = db.prepare('SELECT id,name,category,description,price,image,badge FROM products WHERE active=1 ORDER BY created_at DESC').all();
 res.json({ name: process.env.STORE_NAME || 'T&C Imported Goods', tagline: process.env.STORE_TAGLINE || 'Home essentials. Everyday convenience.', currency: process.env.CURRENCY || 'NGN', products });
});
app.post('/api/orders', rateLimit({ windowMs: 60 * 60 * 1000, limit: 8, message: { error: 'Too many requests. Please try again later.' } }), (req, res) => {
 const name = clean(req.body.name, 100), email = clean(req.body.email, 160), phone = clean(req.body.phone, 40);
 const productId = Number(req.body.productId), quantity = Math.max(1, Math.min(99, Number(req.body.quantity) || 1));
 if (name.length < 2 || !emailOk(email) || phone.length < 7) return res.status(400).json({ error: 'Please provide your name, a valid email and phone number.' });
 const product = db.prepare('SELECT id,name FROM products WHERE id=? AND active=1').get(productId);
 if (!product) return res.status(400).json({ error: 'Please select an available product.' });
 const result = db.prepare(`INSERT INTO orders (product_id,product_name,customer_name,email,phone,quantity,location,notes) VALUES (?,?,?,?,?,?,?,?)`)
  .run(product.id, product.name, name, email, phone, quantity, clean(req.body.location, 180), clean(req.body.notes, 1000));
 res.status(201).json({ message: 'Your request has been received. Our team will contact you shortly.', orderId: result.lastInsertRowid });
});
app.post('/api/admin/login', rateLimit({ windowMs: 15 * 60 * 1000, limit: 8 }), (req, res) => {
 const email = clean(req.body.email, 160).toLowerCase();
 const admin = db.prepare('SELECT * FROM admins WHERE email=?').get(email);
 if (!admin || !bcrypt.compareSync(String(req.body.password || ''), admin.password_hash)) return res.status(401).json({ error: 'Incorrect email or password.' });
 const token = jwt.sign({ id: admin.id, email: admin.email }, JWT_SECRET, { expiresIn: '8h' });
 res.json({ token, email: admin.email });
});
app.get('/api/admin/overview', auth, (req, res) => {
 res.json({ products: db.prepare('SELECT COUNT(*) n FROM products').get().n, orders: db.prepare('SELECT COUNT(*) n FROM orders').get().n, newOrders: db.prepare("SELECT COUNT(*) n FROM orders WHERE status='New'").get().n });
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
app.get('/api/admin/products', auth, (req, res) => res.json(db.prepare('SELECT * FROM products ORDER BY created_at DESC').all()));
app.post('/api/admin/products', auth, (req, res) => {
 const p = req.body; const name=clean(p.name,120), description=clean(p.description,1000), price=Number(p.price);
 if (!name || !description || !Number.isFinite(price) || price < 0) return res.status(400).json({error:'Name, description and a valid price are required.'});
 const result = db.prepare('INSERT INTO products (name,category,description,price,image,badge,active) VALUES (?,?,?,?,?,?,?)').run(name,clean(p.category,80)||'Featured',description,price,clean(p.image,1000),clean(p.badge,40),p.active===false?0:1);
 res.status(201).json({id:result.lastInsertRowid});
});
app.put('/api/admin/products/:id', auth, (req, res) => {
 const p=req.body, name=clean(p.name,120), description=clean(p.description,1000), price=Number(p.price);
 if (!name || !description || !Number.isFinite(price) || price < 0) return res.status(400).json({error:'Name, description and a valid price are required.'});
 const previous=db.prepare('SELECT image FROM products WHERE id=?').get(req.params.id);
 if (!previous) return res.status(404).json({error:'Product not found.'});
 const nextImage=clean(p.image,1000);
 const result=db.prepare('UPDATE products SET name=?,category=?,description=?,price=?,image=?,badge=?,active=? WHERE id=?').run(name,clean(p.category,80)||'Featured',description,price,nextImage,clean(p.badge,40),p.active===false?0:1,req.params.id);
 if (result.changes && previous.image !== nextImage) deleteManagedImage(previous.image);
 res.json({ok:true});
});
app.delete('/api/admin/products/:id', auth, (req,res)=>{ const previous=db.prepare('SELECT image FROM products WHERE id=?').get(req.params.id); if(!previous)return res.status(404).json({error:'Product not found.'}); db.prepare('DELETE FROM products WHERE id=?').run(req.params.id); deleteManagedImage(previous.image); res.json({ok:true}); });
app.get('/api/admin/orders', auth, (req,res)=>res.json(db.prepare('SELECT * FROM orders ORDER BY created_at DESC').all()));
app.patch('/api/admin/orders/:id', auth, (req,res)=>{
 const allowed=['New','Contacted','Confirmed','Completed','Cancelled']; const status=clean(req.body.status,20);
 if(!allowed.includes(status))return res.status(400).json({error:'Invalid order status.'});
 const r=db.prepare('UPDATE orders SET status=? WHERE id=?').run(status,req.params.id); if(!r.changes)return res.status(404).json({error:'Order not found.'}); res.json({ok:true});
});
app.get('/admin', (req,res)=>res.sendFile(path.join(__dirname,'..','public','admin.html')));
app.get('*', (req,res)=>res.sendFile(path.join(__dirname,'..','public','index.html')));
app.listen(PORT, '0.0.0.0', () => console.log(`Storefront running on port ${PORT}`));
