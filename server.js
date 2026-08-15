/**
 * NepChat 🇳🇵 - WhatsApp jaisa real-time chat app Nepal ke liye
 * Backend: Express + Socket.IO + SQLite (better-sqlite3)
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
const io = new Server(server, { cors: { origin: '*' }, maxHttpBufferSize: 5e6 });

app.use(express.json({ limit: '5mb' }));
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
  about TEXT DEFAULT 'Hey there! I am using NepChat 🇳🇵',
  last_seen INTEGER DEFAULT 0,
  created_at INTEGER DEFAULT (strftime('%s','now'))
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender_id INTEGER NOT NULL,
  receiver_id INTEGER,           -- NULL for group messages
  group_id INTEGER,              -- NULL for direct messages
  text TEXT,
  media TEXT,                    -- base64 data URL (image)
  media_type TEXT,               -- 'image' | null
  status TEXT DEFAULT 'sent',    -- sent | delivered | read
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
CREATE INDEX IF NOT EXISTS idx_msg_direct ON messages(sender_id, receiver_id);
CREATE INDEX IF NOT EXISTS idx_msg_group ON messages(group_id);
`);

// ---------- Helpers ----------
function auth(req, res, next) {
  const token = (req.headers.authorization || '').replace('Bearer ', '');
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Unauthorized' });
  }
}

function publicUser(u) {
  return { id: u.id, phone: u.phone, name: u.name, avatar: u.avatar, about: u.about, last_seen: u.last_seen };
}

// Nepal phone validation: 10 digits starting with 98/97/96 (mobile) — flexible
function normalizePhone(p) {
  let s = String(p || '').replace(/[^\d]/g, '');
  if (s.startsWith('977')) s = s.slice(3);
  return s;
}

// ---------- REST API ----------
app.post('/api/register', (req, res) => {
  const { phone, name, password } = req.body || {};
  const ph = normalizePhone(phone);
  if (!ph || ph.length !== 10 || !/^9[5-8]\d{8}$/.test(ph))
    return res.status(400).json({ error: 'Valid Nepal mobile number chahiye (98XXXXXXXX)' });
  if (!name || name.trim().length < 2) return res.status(400).json({ error: 'Naam kam se kam 2 characters ka ho' });
  if (!password || password.length < 4) return res.status(400).json({ error: 'Password kam se kam 4 characters ka ho' });
  const exists = db.prepare('SELECT id FROM users WHERE phone=?').get(ph);
  if (exists) return res.status(409).json({ error: 'Ye number pehle se registered hai. Login karein.' });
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
    return res.status(401).json({ error: 'Number ya password galat hai' });
  const token = jwt.sign({ id: user.id, phone: user.phone, name: user.name }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ token, user: publicUser(user) });
});

app.get('/api/me', auth, (req, res) => {
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
  res.json({ user: publicUser(user) });
});

app.put('/api/me', auth, (req, res) => {
  const { name, about, avatar } = req.body || {};
  const user = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
  db.prepare('UPDATE users SET name=?, about=?, avatar=? WHERE id=?')
    .run(name || user.name, about ?? user.about, avatar ?? user.avatar, req.user.id);
  res.json({ user: publicUser(db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id)) });
});

// All users (public directory — jaise WhatsApp contacts)
app.get('/api/users', auth, (req, res) => {
  const q = `%${(req.query.q || '').trim()}%`;
  const users = db.prepare('SELECT * FROM users WHERE id != ? AND (name LIKE ? OR phone LIKE ?) ORDER BY name LIMIT 100')
    .all(req.user.id, q, q);
  res.json({ users: users.map(publicUser) });
});

// Chat list: last message per conversation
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
  const chats = direct.map(m => ({
    type: 'direct',
    peer: { id: m.peer_id, name: m.peer_name, avatar: m.peer_avatar, phone: m.peer_phone, last_seen: m.peer_last_seen },
    last: { text: m.text, media_type: m.media_type, sender_id: m.sender_id, status: m.status, created_at: m.created_at },
    unread: unreadStmt.get(m.peer_id, uid, 'read').c
  }));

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
      unread: 0
    };
  });

  res.json({ chats: [...chats, ...groupChats].sort((a, b) => (b.last?.created_at || 0) - (a.last?.created_at || 0)) });
});

// Message history — direct
app.get('/api/messages/direct/:peerId', auth, (req, res) => {
  const uid = req.user.id, pid = Number(req.params.peerId);
  const msgs = db.prepare(`
    SELECT * FROM messages WHERE group_id IS NULL
      AND ((sender_id=? AND receiver_id=?) OR (sender_id=? AND receiver_id=?))
    ORDER BY id ASC LIMIT 500
  `).all(uid, pid, pid, uid);
  // mark incoming as read
  db.prepare('UPDATE messages SET status=? WHERE group_id IS NULL AND sender_id=? AND receiver_id=? AND status != ?')
    .run('read', pid, uid, 'read');
  const peerSock = onlineUsers.get(pid);
  if (peerSock) io.to(peerSock).emit('messages_read', { by: uid });
  res.json({ messages: msgs });
});

// Message history — group
app.get('/api/messages/group/:groupId', auth, (req, res) => {
  const gid = Number(req.params.groupId);
  const member = db.prepare('SELECT 1 FROM group_members WHERE group_id=? AND user_id=?').get(gid, req.user.id);
  if (!member) return res.status(403).json({ error: 'Aap is group ke member nahi hain' });
  const msgs = db.prepare(`
    SELECT m.*, u.name AS sender_name FROM messages m JOIN users u ON u.id=m.sender_id
    WHERE m.group_id=? ORDER BY m.id ASC LIMIT 500
  `).all(gid);
  res.json({ messages: msgs });
});

// Groups
app.post('/api/groups', auth, (req, res) => {
  const { name, memberIds } = req.body || {};
  if (!name || name.trim().length < 2) return res.status(400).json({ error: 'Group ka naam chahiye' });
  const info = db.prepare('INSERT INTO groups_tbl (name, owner_id) VALUES (?,?)').run(name.trim(), req.user.id);
  const gid = info.lastInsertRowid;
  const add = db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?,?)');
  add.run(gid, req.user.id);
  (memberIds || []).forEach(id => add.run(gid, Number(id)));
  const group = db.prepare('SELECT * FROM groups_tbl WHERE id=?').get(gid);
  // notify members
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

app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

// ---------- Socket.IO ----------
const onlineUsers = new Map(); // userId -> socketId

io.use((socket, next) => {
  try {
    socket.user = jwt.verify(socket.handshake.auth?.token || '', JWT_SECRET);
    next();
  } catch {
    next(new Error('auth_error'));
  }
});

io.on('connection', (socket) => {
  const uid = socket.user.id;
  onlineUsers.set(uid, socket.id);
  io.emit('presence', { userId: uid, online: true });

  // join group rooms
  db.prepare('SELECT group_id FROM group_members WHERE user_id=?').all(uid)
    .forEach(r => socket.join('group_' + r.group_id));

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
    } catch (e) {
      cb && cb({ ok: false, error: e.message });
    }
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

  socket.on('disconnect', () => {
    if (onlineUsers.get(uid) === socket.id) {
      onlineUsers.delete(uid);
      const now = Math.floor(Date.now() / 1000);
      db.prepare('UPDATE users SET last_seen=? WHERE id=?').run(now, uid);
      io.emit('presence', { userId: uid, online: false, last_seen: now });
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`🇳🇵 NepChat server running on http://0.0.0.0:${PORT}`);
});
