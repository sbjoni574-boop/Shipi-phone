/**
 * NepChat 🇳🇵 - Nepal ka Apna Chat App
 * Features: OTP Register, Profile, Audio/Video Calls (WebRTC), Call History,
 * Stories (24h), Secret Chat (Hide/Lock with PIN), Privacy Controls, Nepal Culture
 */
const express = require('express');
const http = require('http');
const path = require('path');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'nepchat-secret-key-change-in-production';

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' }, maxHttpBufferSize: 8e6 });

app.use(express.json({ limit: '8mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ---------- Database ----------
const db = new Database(path.join(__dirname, 'nepchat.db'));
db.pragma('journal_mode = WAL');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  phone TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  password TEXT NOT NULL,
  avatar TEXT DEFAULT '',
  about TEXT DEFAULT 'नमस्ते! म NepChat चलाउँछु 🙏🇳🇵',
  settings TEXT DEFAULT '{}',
  last_seen INTEGER DEFAULT 0,
  created_at INTEGER DEFAULT (strftime('%s','now'))
);
CREATE TABLE IF NOT EXISTS otps (
  phone TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  expires INTEGER NOT NULL,
  attempts INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender_id INTEGER NOT NULL,
  receiver_id INTEGER,
  group_id INTEGER,
  text TEXT,
  media TEXT,
  media_type TEXT,
  status TEXT DEFAULT 'sent',
  created_at INTEGER DEFAULT (strftime('%s','now'))
);
CREATE TABLE IF NOT EXISTS groups_tbl (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  avatar TEXT DEFAULT '',
  owner_id INTEGER NOT NULL,
  created_at INTEGER DEFAULT (strftime('%s','now'))
);
CREATE TABLE IF NOT EXISTS group_members (
  group_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  PRIMARY KEY (group_id, user_id)
);
CREATE TABLE IF NOT EXISTS stories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  media TEXT,
  text TEXT,
  bg TEXT DEFAULT '',
  created_at INTEGER DEFAULT (strftime('%s','now'))
);
CREATE TABLE IF NOT EXISTS story_views (
  story_id INTEGER NOT NULL,
  viewer_id INTEGER NOT NULL,
  viewed_at INTEGER DEFAULT (strftime('%s','now')),
  PRIMARY KEY (story_id, viewer_id)
);
CREATE TABLE IF NOT EXISTS calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  caller_id INTEGER NOT NULL,
  callee_id INTEGER NOT NULL,
  type TEXT NOT NULL,
  status TEXT DEFAULT 'missed',
  duration INTEGER DEFAULT 0,
  created_at INTEGER DEFAULT (strftime('%s','now'))
);
CREATE TABLE IF NOT EXISTS chat_settings (
  user_id INTEGER NOT NULL,
  peer_id INTEGER NOT NULL,
  hidden INTEGER DEFAULT 0,
  pin TEXT DEFAULT NULL,
  PRIMARY KEY (user_id, peer_id)
);
CREATE INDEX IF NOT EXISTS idx_msg_direct ON messages(sender_id, receiver_id);
CREATE INDEX IF NOT EXISTS idx_msg_group ON messages(group_id);
CREATE INDEX IF NOT EXISTS idx_stories_time ON stories(created_at);
CREATE INDEX IF NOT EXISTS idx_calls_users ON calls(caller_id, callee_id);
`);

// ---------- Helpers ----------
function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  try { req.user = jwt.verify(token, JWT_SECRET); next(); }
  catch { res.status(401).json({ error: 'Unauthorized' }); }
}

function publicUser(u) {
  let settings = {};
  try { settings = JSON.parse(u.settings || '{}'); } catch {}
  return { id: u.id, phone: u.phone, name: u.name, avatar: u.avatar, about: u.about, last_seen: u.last_seen, settings };
}

function normalizePhone(p) {
  let s = String(p || '').replace(/[^\d]/g, '');
  if (s.startsWith('977')) s = s.slice(3);
  return s;
}

function validPhone(ph) { return ph && ph.length === 10 && /^9[5-8]\d{8}$/.test(ph); }

// ---------- OTP System ----------
// Demo mode: SMS gateway nahi hai, isliye OTP response mein bhejte hain (screen par dikhega)
app.post('/api/otp/send', (req, res) => {
  const ph = normalizePhone(req.body?.phone);
  if (!validPhone(ph)) return res.status(400).json({ error: 'सही नेपाली मोबाइल नम्बर चाहिन्छ (98XXXXXXXX)' });
  const mode = req.body?.mode || 'register';
  const exists = db.prepare('SELECT id FROM users WHERE phone=?').get(ph);
  if (mode === 'register' && exists) return res.status(409).json({ error: 'यो नम्बर पहिले नै दर्ता छ। Login गर्नुहोस्।' });
  if (mode === 'login' && !exists) return res.status(404).json({ error: 'यो नम्बर दर्ता छैन। पहिले Register गर्नुहोस्।' });
  const code = String(Math.floor(100000 + Math.random() * 900000));
  const expires = Math.floor(Date.now() / 1000) + 300; // 5 min
  db.prepare('INSERT INTO otps (phone, code, expires, attempts) VALUES (?,?,?,0) ON CONFLICT(phone) DO UPDATE SET code=?, expires=?, attempts=0')
    .run(ph, code, expires, code, expires);
  console.log(`📱 OTP for +977-${ph}: ${code}`);
  // DEMO: real SMS gateway integrate karne par yahan se code hata dein
  res.json({ ok: true, demo: true, demoOtp: code, message: 'OTP पठाइयो! (Demo mode: OTP तल देखिन्छ)' });
});

function verifyOtp(ph, otp) {
  const row = db.prepare('SELECT * FROM otps WHERE phone=?').get(ph);
  if (!row) return 'पहिले OTP पठाउनुहोस्';
  if (row.attempts >= 5) return 'धेरै गलत प्रयास। नयाँ OTP पठाउनुहोस्।';
  if (Math.floor(Date.now() / 1000) > row.expires) return 'OTP को समय सकियो। नयाँ OTP पठाउनुहोस्।';
  if (row.code !== String(otp || '')) {
    db.prepare('UPDATE otps SET attempts=attempts+1 WHERE phone=?').run(ph);
    return 'गलत OTP! फेरि प्रयास गर्नुहोस्।';
  }
  db.prepare('DELETE FROM otps WHERE phone=?').run(ph);
  return null;
}

// ---------- Auth ----------
app.post('/api/register', (req, res) => {
  const { phone, name, password, otp } = req.body || {};
  const ph = normalizePhone(phone);
  if (!validPhone(ph)) return res.status(400).json({ error: 'सही नेपाली मोबाइल नम्बर चाहिन्छ' });
  if (!name || name.trim().length < 2) return res.status(400).json({ error: 'नाम कम्तिमा २ अक्षरको हुनुपर्छ' });
  if (!password || password.length < 4) return res.status(400).json({ error: 'Password कम्तिमा ४ अक्षरको हुनुपर्छ' });
  const otpErr = verifyOtp(ph, otp);
  if (otpErr) return res.status(400).json({ error: otpErr });
  const exists = db.prepare('SELECT id FROM users WHERE phone=?').get(ph);
  if (exists) return res.status(409).json({ error: 'यो नम्बर पहिले नै दर्ता छ' });
  const hash = bcrypt.hashSync(password, 10);
  const info = db.prepare('INSERT INTO users (phone, name, password) VALUES (?,?,?)').run(ph, name.trim(), hash);
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(info.lastInsertRowid);
  const token = jwt.sign({ id: user.id, phone: user.phone, name: user.name }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ token, user: publicUser(user) });
});

app.post('/api/login', (req, res) => {
  const { phone, password } = req.body || {};
  const ph = normalizePhone(phone);
  const user = db.prepare('SELECT * FROM users WHERE phone=?').get(ph);
  if (!user || !bcrypt.compareSync(password || '', user.password))
    return res.status(401).json({ error: 'नम्बर वा password गलत छ' });
  const token = jwt.sign({ id: user.id, phone: user.phone, name: user.name }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ token, user: publicUser(user) });
});

// OTP se login (password bhool gaye)
app.post('/api/login-otp', (req, res) => {
  const { phone, otp } = req.body || {};
  const ph = normalizePhone(phone);
  const user = db.prepare('SELECT * FROM users WHERE phone=?').get(ph);
  if (!user) return res.status(404).json({ error: 'यो नम्बर दर्ता छैन' });
  const otpErr = verifyOtp(ph, otp);
  if (otpErr) return res.status(400).json({ error: otpErr });
  const token = jwt.sign({ id: user.id, phone: user.phone, name: user.name }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ token, user: publicUser(user) });
});

// ---------- Profile ----------
app.get('/api/me', auth, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
  res.json({ user: publicUser(user) });
});

app.put('/api/me', auth, (req, res) => {
  const { name, about, avatar } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
  db.prepare('UPDATE users SET name=?, about=?, avatar=? WHERE id=?')
    .run((name || user.name).trim(), about ?? user.about, avatar ?? user.avatar, req.user.id);
  res.json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id)) });
});

// Settings / Privacy Controls
app.put('/api/me/settings', auth, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
  let cur = {};
  try { cur = JSON.parse(user.settings || '{}'); } catch {}
  const merged = { ...cur, ...(req.body || {}) };
  db.prepare('UPDATE users SET settings=? WHERE id=?').run(JSON.stringify(merged), req.user.id);
  res.json({ settings: merged });
});

// ---------- Users directory ----------
app.get('/api/users', auth, (req, res) => {
  const q = `%${(req.query.q || '').trim()}%`;
  const users = db.prepare('SELECT * FROM users WHERE id != ? AND (name LIKE ? OR phone LIKE ?) ORDER BY name LIMIT 100')
    .all(req.user.id, q, q);
  res.json({ users: users.map(publicUser) });
});

// ---------- Chats list (with hidden/secret filter) ----------
app.get('/api/chats', auth, (req, res) => {
  const uid = req.user.id;
  const direct = db.prepare(`
    SELECT m.*, u.name AS peer_name, u.avatar AS peer_avatar, u.phone AS peer_phone, u.last_seen AS peer_last_seen,
      CASE WHEN m.sender_id=? THEN m.receiver_id ELSE m.sender_id END AS peer_id
    FROM messages m
    JOIN users u ON u.id = CASE WHEN m.sender_id=? THEN m.receiver_id ELSE m.sender_id END
    WHERE m.group_id IS NULL AND (m.sender_id=? OR m.receiver_id=?)
      AND m.id IN (
        SELECT MAX(id) FROM messages
        WHERE group_id IS NULL AND (sender_id=? OR receiver_id=?)
        GROUP BY CASE WHEN sender_id=? THEN receiver_id ELSE sender_id END
      )
    ORDER BY m.created_at DESC
  `).all(uid, uid, uid, uid, uid, uid, uid);

  const unreadStmt = db.prepare(
    'SELECT COUNT(*) AS c FROM messages WHERE group_id IS NULL AND sender_id=? AND receiver_id=? AND status != ?'
  );
  const csStmt = db.prepare('SELECT hidden, pin FROM chat_settings WHERE user_id=? AND peer_id=?');
  const chats = direct.map(m => {
    const cs = csStmt.get(uid, m.peer_id) || {};
    return {
      type: 'direct',
      peer: { id: m.peer_id, name: m.peer_name, avatar: m.peer_avatar, phone: m.peer_phone, last_seen: m.peer_last_seen },
      last: { text: m.text, media_type: m.media_type, sender_id: m.sender_id, status: m.status, created_at: m.created_at },
      unread: unreadStmt.get(m.peer_id, uid, 'read').c,
      hidden: !!cs.hidden,
      locked: !!cs.pin
    };
  });

  const groups = db.prepare(`
    SELECT g.* FROM groups_tbl g JOIN group_members gm ON gm.group_id=g.id WHERE gm.user_id=?
  `).all(uid);
  const lastGroupMsg = db.prepare('SELECT m.*, u.name AS sender_name FROM messages m JOIN users u ON u.id=m.sender_id WHERE m.group_id=? ORDER BY m.id DESC LIMIT 1');
  const groupChats = groups.map(g => {
    const lm = lastGroupMsg.get(g.id);
    return {
      type: 'group',
      group: { id: g.id, name: g.name, avatar: g.avatar, owner_id: g.owner_id },
      last: lm ? { text: lm.text, media_type: lm.media_type, sender_id: lm.sender_id, sender_name: lm.sender_name, created_at: lm.created_at } : null,
      unread: 0, hidden: false, locked: false
    };
  });

  res.json({ chats: [...chats, ...groupChats].sort((a, b) => (b.last?.created_at || 0) - (a.last?.created_at || 0)) });
});

// ---------- Secret Chat: hide / lock ----------
app.post('/api/chat-settings/:peerId', auth, (req, res) => {
  const uid = req.user.id, pid = Number(req.params.peerId);
  const { hidden, pin, removePin } = req.body || {};
  const cur = db.prepare('SELECT * FROM chat_settings WHERE user_id=? AND peer_id=?').get(uid, pid) || { hidden: 0, pin: null };
  const newHidden = hidden !== undefined ? (hidden ? 1 : 0) : cur.hidden;
  let newPin = cur.pin;
  if (removePin) newPin = null;
  else if (pin) {
    if (!/^\d{4}$/.test(String(pin))) return res.status(400).json({ error: 'PIN ४ अंकको हुनुपर्छ' });
    newPin = bcrypt.hashSync(String(pin), 8);
  }
  db.prepare(`INSERT INTO chat_settings (user_id, peer_id, hidden, pin) VALUES (?,?,?,?)
    ON CONFLICT(user_id, peer_id) DO UPDATE SET hidden=?, pin=?`)
    .run(uid, pid, newHidden, newPin, newHidden, newPin);
  res.json({ ok: true, hidden: !!newHidden, locked: !!newPin });
});

app.post('/api/chat-settings/:peerId/verify-pin', auth, (req, res) => {
  const cur = db.prepare('SELECT pin FROM chat_settings WHERE user_id=? AND peer_id=?').get(req.user.id, Number(req.params.peerId));
  if (!cur?.pin) return res.json({ ok: true });
  if (bcrypt.compareSync(String(req.body?.pin || ''), cur.pin)) return res.json({ ok: true });
  res.status(403).json({ error: 'गलत PIN!' });
});

// ---------- Messages ----------
app.get('/api/messages/direct/:peerId', auth, (req, res) => {
  const uid = req.user.id, pid = Number(req.params.peerId);
  const msgs = db.prepare(`
    SELECT * FROM messages WHERE group_id IS NULL
      AND ((sender_id=? AND receiver_id=?) OR (sender_id=? AND receiver_id=?))
    ORDER BY id ASC LIMIT 500
  `).all(uid, pid, pid, uid);
  db.prepare('UPDATE messages SET status=? WHERE group_id IS NULL AND sender_id=? AND receiver_id=? AND status != ?')
    .run('read', pid, uid, 'read');
  const peerSock = onlineUsers.get(pid);
  if (peerSock) io.to(peerSock).emit('messages_read', { by: uid });
  res.json({ messages: msgs });
});

app.get('/api/messages/group/:groupId', auth, (req, res) => {
  const gid = Number(req.params.groupId);
  const member = db.prepare('SELECT 1 FROM group_members WHERE group_id=? AND user_id=?').get(gid, req.user.id);
  if (!member) return res.status(403).json({ error: 'तपाईं यो group को member हुनुहुन्न' });
  const msgs = db.prepare(`
    SELECT m.*, u.name AS sender_name FROM messages m JOIN users u ON u.id=m.sender_id
    WHERE m.group_id=? ORDER BY m.id ASC LIMIT 500
  `).all(gid);
  res.json({ messages: msgs });
});

// ---------- Groups ----------
app.post('/api/groups', auth, (req, res) => {
  const { name, memberIds } = req.body || {};
  if (!name || name.trim().length < 2) return res.status(400).json({ error: 'Group को नाम चाहिन्छ' });
  const info = db.prepare('INSERT INTO groups_tbl (name, owner_id) VALUES (?,?)').run(name.trim(), req.user.id);
  const gid = info.lastInsertRowid;
  const add = db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?,?)');
  add.run(gid, req.user.id);
  (memberIds || []).forEach(id => add.run(gid, Number(id)));
  const group = db.prepare('SELECT * FROM groups_tbl WHERE id=?').get(gid);
  (memberIds || []).forEach(id => {
    const s = onlineUsers.get(Number(id));
    if (s) io.to(s).emit('added_to_group', { group });
  });
  res.json({ group });
});

app.get('/api/groups/:id/members', auth, (req, res) => {
  const members = db.prepare(`
    SELECT u.id, u.name, u.phone, u.avatar FROM group_members gm JOIN users u ON u.id=gm.user_id WHERE gm.group_id=?
  `).all(Number(req.params.id));
  res.json({ members });
});

// ---------- Stories (24h) ----------
app.post('/api/stories', auth, (req, res) => {
  const { media, text, bg } = req.body || {};
  if (!media && !text) return res.status(400).json({ error: 'Photo वा text चाहिन्छ' });
  const info = db.prepare('INSERT INTO stories (user_id, media, text, bg) VALUES (?,?,?,?)')
    .run(req.user.id, media || null, text || null, bg || '');
  const story = db.prepare('SELECT * FROM stories WHERE id=?').get(info.lastInsertRowid);
  io.emit('new_story', { userId: req.user.id, name: req.user.name });
  res.json({ story });
});

app.get('/api/stories', auth, (req, res) => {
  const cutoff = Math.floor(Date.now() / 1000) - 86400;
  const rows = db.prepare(`
    SELECT s.*, u.name AS user_name, u.avatar AS user_avatar,
      EXISTS(SELECT 1 FROM story_views v WHERE v.story_id=s.id AND v.viewer_id=?) AS viewed
    FROM stories s JOIN users u ON u.id=s.user_id
    WHERE s.created_at > ? ORDER BY s.created_at ASC
  `).all(req.user.id, cutoff);
  // group by user
  const byUser = new Map();
  rows.forEach(s => {
    if (!byUser.has(s.user_id)) byUser.set(s.user_id, { userId: s.user_id, name: s.user_name, avatar: s.user_avatar, stories: [] });
    byUser.get(s.user_id).stories.push({ id: s.id, media: s.media, text: s.text, bg: s.bg, created_at: s.created_at, viewed: !!s.viewed });
  });
  const all = [...byUser.values()];
  const mine = all.find(x => x.userId === req.user.id) || null;
  const others = all.filter(x => x.userId !== req.user.id)
    .sort((a, b) => (b.stories[b.stories.length-1].created_at) - (a.stories[a.stories.length-1].created_at));
  res.json({ mine, others });
});

app.post('/api/stories/:id/view', auth, (req, res) => {
  db.prepare('INSERT OR IGNORE INTO story_views (story_id, viewer_id) VALUES (?,?)').run(Number(req.params.id), req.user.id);
  res.json({ ok: true });
});

app.get('/api/stories/:id/views', auth, (req, res) => {
  const story = db.prepare('SELECT * FROM stories WHERE id=?').get(Number(req.params.id));
  if (!story || story.user_id !== req.user.id) return res.status(403).json({ error: 'अनुमति छैन' });
  const views = db.prepare(`
    SELECT u.id, u.name, u.avatar, v.viewed_at FROM story_views v JOIN users u ON u.id=v.viewer_id WHERE v.story_id=? ORDER BY v.viewed_at DESC
  `).all(story.id);
  res.json({ views });
});

app.delete('/api/stories/:id', auth, (req, res) => {
  const story = db.prepare('SELECT * FROM stories WHERE id=?').get(Number(req.params.id));
  if (!story || story.user_id !== req.user.id) return res.status(403).json({ error: 'अनुमति छैन' });
  db.prepare('DELETE FROM stories WHERE id=?').run(story.id);
  db.prepare('DELETE FROM story_views WHERE story_id=?').run(story.id);
  res.json({ ok: true });
});

// ---------- Call History ----------
app.get('/api/calls', auth, (req, res) => {
  const uid = req.user.id;
  const calls = db.prepare(`
    SELECT c.*, cu.name AS caller_name, cu.avatar AS caller_avatar, ce.name AS callee_name, ce.avatar AS callee_avatar
    FROM calls c JOIN users cu ON cu.id=c.caller_id JOIN users ce ON ce.id=c.callee_id
    WHERE c.caller_id=? OR c.callee_id=? ORDER BY c.created_at DESC LIMIT 100
  `).all(uid, uid);
  res.json({ calls });
});

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

// ---------- Socket.IO ----------
const onlineUsers = new Map();      // userId -> socketId
const activeCalls = new Map();      // callId -> { callerId, calleeId, type, startedAt, dbId }
let callSeq = 1;

io.use((socket, next) => {
  try {
    socket.user = jwt.verify(socket.handshake.auth?.token || '', JWT_SECRET);
    next();
  } catch { next(new Error('auth_error')); }
});

io.on('connection', (socket) => {
  const uid = socket.user.id;
  onlineUsers.set(uid, socket.id);
  io.emit('presence', { userId: uid, online: true });

  db.prepare('SELECT group_id FROM group_members WHERE user_id=?').all(uid)
    .forEach(r => socket.join('group_' + r.group_id));

  // ---- Messaging ----
  socket.on('send_message', (data, cb) => {
    try {
      const { to, groupId, text, media, mediaType, tempId } = data || {};
      if (!text && !media) return;
      if (groupId) {
        const member = db.prepare('SELECT 1 FROM group_members WHERE group_id=? AND user_id=?').get(groupId, uid);
        if (!member) return;
        const info = db.prepare('INSERT INTO messages (sender_id, group_id, text, media, media_type) VALUES (?,?,?,?,?)')
          .run(uid, groupId, text || null, media || null, mediaType || null);
        const msg = db.prepare('SELECT m.*, u.name AS sender_name FROM messages m JOIN users u ON u.id=m.sender_id WHERE m.id=?').get(info.lastInsertRowid);
        socket.to('group_' + groupId).emit('new_message', msg);
        cb && cb({ ok: true, message: msg, tempId });
      } else {
        const pid = Number(to);
        const peerSock = onlineUsers.get(pid);
        const status = peerSock ? 'delivered' : 'sent';
        const info = db.prepare('INSERT INTO messages (sender_id, receiver_id, text, media, media_type, status) VALUES (?,?,?,?,?,?)')
          .run(uid, pid, text || null, media || null, mediaType || null, status);
        const msg = db.prepare('SELECT * FROM messages WHERE id=?').get(info.lastInsertRowid);
        if (peerSock) io.to(peerSock).emit('new_message', msg);
        cb && cb({ ok: true, message: msg, tempId });
      }
    } catch (e) { cb && cb({ ok: false, error: e.message }); }
  });

  socket.on('typing', ({ to, groupId, typing }) => {
    if (groupId) {
      socket.to('group_' + groupId).emit('typing', { from: uid, name: socket.user.name, groupId, typing });
    } else {
      const s = onlineUsers.get(Number(to));
      if (s) io.to(s).emit('typing', { from: uid, typing });
    }
  });

  socket.on('mark_read', ({ peerId }) => {
    db.prepare('UPDATE messages SET status=? WHERE group_id IS NULL AND sender_id=? AND receiver_id=? AND status != ?')
      .run('read', Number(peerId), uid, 'read');
    const s = onlineUsers.get(Number(peerId));
    if (s) io.to(s).emit('messages_read', { by: uid });
  });

  socket.on('join_group', ({ groupId }) => {
    const member = db.prepare('SELECT 1 FROM group_members WHERE group_id=? AND user_id=?').get(groupId, uid);
    if (member) socket.join('group_' + groupId);
  });

  // ---- Call Signaling (WebRTC) ----
  socket.on('call_initiate', ({ to, callType }, cb) => {
    const pid = Number(to);
    const peerSock = onlineUsers.get(pid);
    const info = db.prepare('INSERT INTO calls (caller_id, callee_id, type, status) VALUES (?,?,?,?)')
      .run(uid, pid, callType === 'video' ? 'video' : 'audio', 'missed');
    if (!peerSock) {
      cb && cb({ ok: false, error: 'User अहिले online छैन' });
      return;
    }
    const callId = 'c' + (callSeq++);
    activeCalls.set(callId, { callerId: uid, calleeId: pid, type: callType, startedAt: 0, dbId: info.lastInsertRowid });
    const caller = db.prepare('SELECT id, name, avatar FROM users WHERE id=?').get(uid);
    io.to(peerSock).emit('incoming_call', { callId, from: caller, callType });
    cb && cb({ ok: true, callId });
  });

  socket.on('call_accept', ({ callId }) => {
    const call = activeCalls.get(callId);
    if (!call || call.calleeId !== uid) return;
    call.startedAt = Math.floor(Date.now() / 1000);
    db.prepare('UPDATE calls SET status=? WHERE id=?').run('answered', call.dbId);
    const s = onlineUsers.get(call.callerId);
    if (s) io.to(s).emit('call_accepted', { callId });
  });

  socket.on('call_reject', ({ callId }) => {
    const call = activeCalls.get(callId);
    if (!call) return;
    db.prepare('UPDATE calls SET status=? WHERE id=?').run(call.calleeId === uid ? 'rejected' : 'missed', call.dbId);
    const otherId = call.callerId === uid ? call.calleeId : call.callerId;
    const s = onlineUsers.get(otherId);
    if (s) io.to(s).emit('call_rejected', { callId });
    activeCalls.delete(callId);
  });

  socket.on('call_end', ({ callId }) => {
    const call = activeCalls.get(callId);
    if (!call) return;
    if (call.startedAt) {
      const dur = Math.floor(Date.now() / 1000) - call.startedAt;
      db.prepare('UPDATE calls SET duration=? WHERE id=?').run(dur, call.dbId);
    }
    const otherId = call.callerId === uid ? call.calleeId : call.callerId;
    const s = onlineUsers.get(otherId);
    if (s) io.to(s).emit('call_ended', { callId });
    activeCalls.delete(callId);
  });

  // WebRTC signaling relay
  socket.on('webrtc_offer', ({ callId, sdp }) => {
    const call = activeCalls.get(callId);
    if (!call) return;
    const s = onlineUsers.get(call.callerId === uid ? call.calleeId : call.callerId);
    if (s) io.to(s).emit('webrtc_offer', { callId, sdp });
  });
  socket.on('webrtc_answer', ({ callId, sdp }) => {
    const call = activeCalls.get(callId);
    if (!call) return;
    const s = onlineUsers.get(call.callerId === uid ? call.calleeId : call.callerId);
    if (s) io.to(s).emit('webrtc_answer', { callId, sdp });
  });
  socket.on('webrtc_ice', ({ callId, candidate }) => {
    const call = activeCalls.get(callId);
    if (!call) return;
    const s = onlineUsers.get(call.callerId === uid ? call.calleeId : call.callerId);
    if (s) io.to(s).emit('webrtc_ice', { callId, candidate });
  });

  socket.on('disconnect', () => {
    if (onlineUsers.get(uid) === socket.id) {
      onlineUsers.delete(uid);
      const now = Math.floor(Date.now() / 1000);
      db.prepare('UPDATE users SET last_seen=? WHERE id=?').run(now, uid);
      io.emit('presence', { userId: uid, online: false, last_seen: now });
      // end any active calls
      for (const [callId, call] of activeCalls) {
        if (call.callerId === uid || call.calleeId === uid) {
          if (call.startedAt) {
            const dur = Math.floor(Date.now() / 1000) - call.startedAt;
            db.prepare('UPDATE calls SET duration=? WHERE id=?').run(dur, call.dbId);
          }
          const otherId = call.callerId === uid ? call.calleeId : call.callerId;
          const s = onlineUsers.get(otherId);
          if (s) io.to(s).emit('call_ended', { callId });
          activeCalls.delete(callId);
        }
      }
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`🇳🇵 NepChat server running on http://0.0.0.0:${PORT}`);
});
