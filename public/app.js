/* NepChat 🇳🇵 Frontend */
let token = localStorage.getItem('nepchat_token');
let me = JSON.parse(localStorage.getItem('nepchat_user') || 'null');
let socket = null;
let currentChat = null; // { type:'direct', peer } | { type:'group', group }
let chats = [];
let onlineSet = new Set();
let selectedGroupMembers = new Set();
let typingTimer = null;

const $ = id => document.getElementById(id);

// ---------- Helpers ----------
async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token, ...(opts.headers || {}) }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Kuch galat ho gaya');
  return data;
}

function initial(name) { return (name || '?').trim().charAt(0).toUpperCase(); }

function fmtTime(ts) {
  const d = new Date(ts * 1000);
  return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
}

function fmtDate(ts) {
  const d = new Date(ts * 1000), now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const that = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  const diff = (today - that) / 86400000;
  if (diff === 0) return 'आज (Today)';
  if (diff === 1) return 'हिजो (Yesterday)';
  return d.toLocaleDateString('en-GB');
}

function fmtLastSeen(ts) {
  if (!ts) return 'offline';
  return 'last seen ' + fmtDate(ts).split(' ')[0] + ' ' + fmtTime(ts);
}

function esc(s) {
  const div = document.createElement('div');
  div.textContent = s || '';
  return div.innerHTML;
}

// ---------- Auth ----------
function switchTab(tab) {
  $('tabLogin').classList.toggle('active', tab === 'login');
  $('tabRegister').classList.toggle('active', tab === 'register');
  $('loginForm').classList.toggle('hidden', tab !== 'login');
  $('registerForm').classList.toggle('hidden', tab !== 'register');
  $('authError').textContent = '';
}

$('loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const data = await api('/api/login', {
      method: 'POST',
      body: JSON.stringify({ phone: $('loginPhone').value, password: $('loginPassword').value })
    });
    onAuth(data);
  } catch (err) { $('authError').textContent = err.message; }
});

$('registerForm').addEventListener('submit', async e => {
  e.preventDefault();
  try {
    const data = await api('/api/register', {
      method: 'POST',
      body: JSON.stringify({ name: $('regName').value, phone: $('regPhone').value, password: $('regPassword').value })
    });
    onAuth(data);
  } catch (err) { $('authError').textContent = err.message; }
});

function onAuth(data) {
  token = data.token; me = data.user;
  localStorage.setItem('nepchat_token', token);
  localStorage.setItem('nepchat_user', JSON.stringify(me));
  startApp();
}

function logout() {
  localStorage.removeItem('nepchat_token');
  localStorage.removeItem('nepchat_user');
  location.reload();
}

// ---------- App boot ----------
function startApp() {
  $('authScreen').classList.add('hidden');
  $('app').classList.remove('hidden');
  $('meAvatar').textContent = initial(me.name);
  connectSocket();
  loadChats();
}

function connectSocket() {
  socket = io({ auth: { token } });

  socket.on('new_message', msg => {
    const isCurrent = currentChat && (
      (msg.group_id && currentChat.type === 'group' && currentChat.group.id === msg.group_id) ||
      (!msg.group_id && currentChat.type === 'direct' && currentChat.peer.id === msg.sender_id)
    );
    if (isCurrent) {
      appendMessage(msg);
      scrollBottom();
      if (!msg.group_id) socket.emit('mark_read', { peerId: msg.sender_id });
    } else {
      playNotify();
    }
    loadChats();
  });

  socket.on('presence', ({ userId, online, last_seen }) => {
    if (online) onlineSet.add(userId); else onlineSet.delete(userId);
    if (currentChat?.type === 'direct' && currentChat.peer.id === userId) {
      if (!online && last_seen) currentChat.peer.last_seen = last_seen;
      updateChatStatus();
    }
    renderChatList();
  });

  socket.on('typing', ({ from, name, groupId, typing }) => {
    const isCurrent = currentChat && (
      (groupId && currentChat.type === 'group' && currentChat.group.id === groupId) ||
      (!groupId && currentChat.type === 'direct' && currentChat.peer.id === from)
    );
    if (!isCurrent) return;
    const el = $('typingIndicator');
    if (typing) {
      el.textContent = (groupId ? (name + ' ') : '') + 'typing... ✍️';
      el.classList.remove('hidden');
    } else el.classList.add('hidden');
  });

  socket.on('messages_read', () => {
    document.querySelectorAll('.ticks').forEach(t => { t.classList.add('read'); t.textContent = '✓✓'; });
  });

  socket.on('added_to_group', ({ group }) => {
    socket.emit('join_group', { groupId: group.id });
    loadChats();
  });
}

function playNotify() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    o.frequency.value = 830; g.gain.value = 0.08;
    o.start(); o.stop(ctx.currentTime + 0.12);
  } catch {}
}

// ---------- Chat list ----------
async function loadChats() {
  try {
    const data = await api('/api/chats');
    chats = data.chats;
    renderChatList();
  } catch (e) {
    if (e.message === 'Unauthorized') logout();
  }
}

function renderChatList() {
  const q = ($('chatSearch').value || '').toLowerCase();
  const list = $('chatList');
  const filtered = chats.filter(c => {
    const name = c.type === 'direct' ? c.peer.name : c.group.name;
    return name.toLowerCase().includes(q);
  });
  if (!filtered.length) {
    list.innerHTML = `<div class="empty-state"><p>अहिलेसम्म कुनै chat छैन</p><p class="sub">✏️ बटन थिचेर नयाँ chat सुरु गर्नुहोस्</p></div>`;
    return;
  }
  list.innerHTML = filtered.map(c => {
    const isGroup = c.type === 'group';
    const name = isGroup ? c.group.name : c.peer.name;
    const id = isGroup ? 'g' + c.group.id : 'd' + c.peer.id;
    const online = !isGroup && onlineSet.has(c.peer.id);
    let preview = '';
    if (c.last) {
      const who = c.last.sender_id === me.id ? 'You: ' : (isGroup && c.last.sender_name ? c.last.sender_name + ': ' : '');
      preview = who + (c.last.media_type === 'image' ? '📷 Photo' : esc(c.last.text || ''));
    }
    const active = currentChat && ((isGroup && currentChat.type === 'group' && currentChat.group.id === c.group.id) ||
      (!isGroup && currentChat.type === 'direct' && currentChat.peer.id === c.peer.id));
    return `
    <div class="chat-item ${active ? 'active' : ''}" onclick='openChatById("${id}")'>
      <div class="avatar ${isGroup ? 'group-av' : ''}">${isGroup ? '👥' : initial(name)}${online ? '<span class="online-dot"></span>' : ''}</div>
      <div class="chat-item-body">
        <div class="chat-item-top">
          <span class="chat-item-name">${esc(name)}</span>
          <span class="chat-item-time">${c.last ? fmtTime(c.last.created_at) : ''}</span>
        </div>
        <div class="chat-item-bottom">
          <span class="chat-item-preview">${preview}</span>
          ${c.unread ? `<span class="unread-badge">${c.unread}</span>` : ''}
        </div>
      </div>
    </div>`;
  }).join('');
}

$('chatSearch').addEventListener('input', renderChatList);

function openChatById(id) {
  if (id[0] === 'g') {
    const c = chats.find(x => x.type === 'group' && x.group.id === Number(id.slice(1)));
    if (c) openChat({ type: 'group', group: c.group });
  } else {
    const c = chats.find(x => x.type === 'direct' && x.peer.id === Number(id.slice(1)));
    if (c) openChat({ type: 'direct', peer: c.peer });
  }
}

// ---------- Open chat ----------
async function openChat(chat) {
  currentChat = chat;
  $('chatWelcome').classList.add('hidden');
  $('chatView').classList.remove('hidden');
  $('app').classList.add('chat-open');
  $('typingIndicator').classList.add('hidden');

  const isGroup = chat.type === 'group';
  $('chatName').textContent = isGroup ? chat.group.name : chat.peer.name;
  $('chatAvatar').textContent = isGroup ? '👥' : initial(chat.peer.name);
  $('groupInfoBtn').style.display = isGroup ? 'flex' : 'none';
  updateChatStatus();

  $('messages').innerHTML = '<div class="date-chip">Loading...</div>';
  try {
    const data = isGroup
      ? await api('/api/messages/group/' + chat.group.id)
      : await api('/api/messages/direct/' + chat.peer.id);
    renderMessages(data.messages);
    loadChats();
  } catch (e) {
    $('messages').innerHTML = '<div class="date-chip">Error: ' + esc(e.message) + '</div>';
  }
  $('msgInput').focus();
  renderChatList();
}

function updateChatStatus() {
  const el = $('chatStatus');
  if (!currentChat) return;
  if (currentChat.type === 'group') {
    el.textContent = 'Group chat';
    el.classList.remove('online');
  } else {
    const online = onlineSet.has(currentChat.peer.id);
    el.textContent = online ? 'online' : fmtLastSeen(currentChat.peer.last_seen);
    el.classList.toggle('online', online);
  }
}

function closeChat() {
  currentChat = null;
  $('app').classList.remove('chat-open');
  $('chatView').classList.add('hidden');
  $('chatWelcome').classList.remove('hidden');
  renderChatList();
}

// ---------- Messages ----------
let lastDateChip = null;

function renderMessages(msgs) {
  $('messages').innerHTML = '';
  lastDateChip = null;
  msgs.forEach(appendMessage);
  scrollBottom();
}

function appendMessage(msg) {
  const box = $('messages');
  const dateStr = fmtDate(msg.created_at);
  if (dateStr !== lastDateChip) {
    lastDateChip = dateStr;
    const chip = document.createElement('div');
    chip.className = 'date-chip';
    chip.textContent = dateStr;
    box.appendChild(chip);
  }
  const out = msg.sender_id === me.id;
  const row = document.createElement('div');
  row.className = 'msg-row ' + (out ? 'out' : 'in');
  const ticks = out && !msg.group_id
    ? `<span class="ticks ${msg.status === 'read' ? 'read' : ''}">${msg.status === 'sent' ? '✓' : '✓✓'}</span>`
    : '';
  const sender = (!out && msg.group_id && msg.sender_name) ? `<div class="sender">${esc(msg.sender_name)}</div>` : '';
  const media = msg.media ? `<img src="${msg.media}" onclick="viewImage(this.src)" alt="photo">` : '';
  row.innerHTML = `
    <div class="bubble">
      ${sender}${media}${msg.text ? esc(msg.text) : ''}
      <div class="meta">${fmtTime(msg.created_at)} ${ticks}</div>
    </div>`;
  box.appendChild(row);
}

function scrollBottom() {
  const box = $('messages');
  box.scrollTop = box.scrollHeight;
}

function viewImage(src) {
  $('imgViewerImg').src = src;
  $('imgViewer').classList.remove('hidden');
}

// ---------- Send ----------
function sendMessage(text, media, mediaType) {
  if (!currentChat || (!text && !media)) return;
  const payload = { text, media, mediaType };
  if (currentChat.type === 'group') payload.groupId = currentChat.group.id;
  else payload.to = currentChat.peer.id;

  socket.emit('send_message', payload, res => {
    if (res?.ok) {
      appendMessage(res.message);
      scrollBottom();
      loadChats();
    }
  });
}

$('sendBtn').addEventListener('click', () => {
  const text = $('msgInput').value.trim();
  if (!text) return;
  $('msgInput').value = '';
  sendMessage(text, null, null);
  emitTyping(false);
});

$('msgInput').addEventListener('keydown', e => {
  if (e.key === 'Enter') { e.preventDefault(); $('sendBtn').click(); }
});

$('msgInput').addEventListener('input', () => {
  emitTyping(true);
  clearTimeout(typingTimer);
  typingTimer = setTimeout(() => emitTyping(false), 1500);
});

function emitTyping(typing) {
  if (!currentChat || !socket) return;
  const payload = { typing };
  if (currentChat.type === 'group') payload.groupId = currentChat.group.id;
  else payload.to = currentChat.peer.id;
  socket.emit('typing', payload);
}

$('fileInput').addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file) return;
  if (file.size > 3 * 1024 * 1024) { alert('Photo 3MB se choti honi chahiye'); return; }
  const reader = new FileReader();
  reader.onload = () => {
    // compress via canvas
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const maxW = 1024;
      const scale = Math.min(1, maxW / img.width);
      canvas.width = img.width * scale;
      canvas.height = img.height * scale;
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      sendMessage(null, canvas.toDataURL('image/jpeg', 0.75), 'image');
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
  e.target.value = '';
});

// ---------- New chat / group ----------
function openNewChat() {
  showModal('newChatModal');
  $('userSearch').value = '';
  loadUsers('');
  $('userSearch').focus();
}

let userSearchTimer = null;
$('userSearch').addEventListener('input', () => {
  clearTimeout(userSearchTimer);
  userSearchTimer = setTimeout(() => loadUsers($('userSearch').value), 300);
});

async function loadUsers(q) {
  try {
    const data = await api('/api/users?q=' + encodeURIComponent(q));
    $('userList').innerHTML = data.users.length ? data.users.map(u => `
      <div class="user-item" onclick='startDirectChat(${JSON.stringify(u)})'>
        <div class="avatar">${initial(u.name)}</div>
        <div><div class="user-item-name">${esc(u.name)}</div>
        <div class="user-item-sub">+977 ${esc(u.phone)} • ${esc(u.about || '')}</div></div>
      </div>`).join('') : '<p style="text-align:center;color:#888;padding:20px">कोही भेटिएन (No users found)</p>';
  } catch {}
}

function startDirectChat(user) {
  closeModals();
  openChat({ type: 'direct', peer: user });
}

function openNewGroup() {
  showModal('newGroupModal');
  selectedGroupMembers = new Set();
  $('groupName').value = '';
  loadGroupUsers();
}

async function loadGroupUsers() {
  try {
    const data = await api('/api/users?q=');
    $('groupUserList').innerHTML = data.users.map(u => `
      <div class="user-item" id="gu-${u.id}" onclick="toggleGroupMember(${u.id})">
        <div class="avatar">${initial(u.name)}</div>
        <div><div class="user-item-name">${esc(u.name)}</div>
        <div class="user-item-sub">+977 ${esc(u.phone)}</div></div>
      </div>`).join('') || '<p style="text-align:center;color:#888;padding:20px">पहिले अरू users register हुनुपर्छ</p>';
  } catch {}
}

function toggleGroupMember(id) {
  if (selectedGroupMembers.has(id)) selectedGroupMembers.delete(id);
  else selectedGroupMembers.add(id);
  $('gu-' + id).classList.toggle('selected', selectedGroupMembers.has(id));
}

async function createGroup() {
  const name = $('groupName').value.trim();
  if (!name) { alert('Group ko naam likhein'); return; }
  if (!selectedGroupMembers.size) { alert('Kam se kam 1 member chunein'); return; }
  try {
    const data = await api('/api/groups', {
      method: 'POST',
      body: JSON.stringify({ name, memberIds: [...selectedGroupMembers] })
    });
    socket.emit('join_group', { groupId: data.group.id });
    closeModals();
    await loadChats();
    openChat({ type: 'group', group: data.group });
  } catch (e) { alert(e.message); }
}

async function showGroupMembers() {
  if (currentChat?.type !== 'group') return;
  showModal('membersModal');
  try {
    const data = await api('/api/groups/' + currentChat.group.id + '/members');
    $('membersList').innerHTML = data.members.map(m => `
      <div class="user-item">
        <div class="avatar">${initial(m.name)}</div>
        <div><div class="user-item-name">${esc(m.name)}${m.id === me.id ? ' (You)' : ''}</div>
        <div class="user-item-sub">+977 ${esc(m.phone)}</div></div>
      </div>`).join('');
  } catch {}
}

// ---------- Profile ----------
function openProfile() {
  showModal('profileModal');
  $('profileName').value = me.name;
  $('profileAbout').value = me.about || '';
}

async function saveProfile() {
  try {
    const data = await api('/api/me', {
      method: 'PUT',
      body: JSON.stringify({ name: $('profileName').value.trim(), about: $('profileAbout').value.trim() })
    });
    me = data.user;
    localStorage.setItem('nepchat_user', JSON.stringify(me));
    $('meAvatar').textContent = initial(me.name);
    closeModals();
  } catch (e) { alert(e.message); }
}

// ---------- Modal utils ----------
function showModal(id) {
  $('modalOverlay').classList.remove('hidden');
  document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
  $(id).classList.remove('hidden');
}

function closeModals(e) {
  if (e && e.target !== $('modalOverlay')) return;
  $('modalOverlay').classList.add('hidden');
}

// ---------- Init ----------
if (token && me) {
  api('/api/me').then(d => { me = d.user; startApp(); }).catch(() => logout());
}
