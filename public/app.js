/* NepChat 🇳🇵 Frontend - Full featured */
let token = localStorage.getItem('nepchat_token');
let me = JSON.parse(localStorage.getItem('nepchat_user') || 'null');
let socket = null;
let currentChat = null;
let chats = [];
let onlineSet = new Set();
let selectedGroupMembers = new Set();
let typingTimer = null;
let showHidden = false;
let unlockedChats = new Set(); // peer ids unlocked this session

const $ = id => document.getElementById(id);

// ============ NEPAL CULTURE ============
const NEPALI_DIGITS = ['०','१','२','३','४','५','६','७','८','९'];
function toNepaliNum(n) { return String(n).replace(/\d/g, d => NEPALI_DIGITS[d]); }

// Time-based Nepali greeting
function nepaliGreeting() {
  const h = new Date().getHours();
  if (h < 4) return 'शुभ रात्री! 🌙';
  if (h < 12) return 'शुभ प्रभात! 🌄 (Good Morning)';
  if (h < 17) return 'नमस्ते! 🙏 (Namaste)';
  if (h < 20) return 'शुभ सन्ध्या! 🌆 (Good Evening)';
  return 'शुभ रात्री! 🌙 (Good Night)';
}

// Nepal festivals (approx Gregorian windows, rotating banner)
const FESTIVALS = [
  { m: 3, d: [10, 20], text: '🎨 रंगीन होली को शुभकामना!' },
  { m: 4, d: [10, 16], text: '🎊 नयाँ वर्षको शुभकामना! (Nepali New Year)' },
  { m: 8, d: [15, 25], text: '🌾 तीजको हार्दिक शुभकामना!' },
  { m: 10, d: [1, 31], text: '🙏 विजया दशमीको हार्दिक मंगलमय शुभकामना!' },
  { m: 11, d: [1, 15], text: '🪔 शुभ दीपावली! तिहारको शुभकामना!' },
  { m: 12, d: [25, 31], text: '❄️ तमु ल्होसार तथा नयाँ वर्षको शुभकामना!' },
];
function festivalBanner() {
  const now = new Date(), m = now.getMonth() + 1, d = now.getDate();
  const f = FESTIVALS.find(f => f.m === m && d >= f.d[0] && d <= f.d[1]);
  return f ? f.text : '🏔️ सगरमाथाको देश — नेपाल 🇳🇵';
}

// Approx Bikram Sambat date (BS ≈ AD + 56 years 8.5 months)
const BS_MONTHS = ['बैशाख','जेठ','असार','साउन','भदौ','असोज','कात्तिक','मंसिर','पुष','माघ','फागुन','चैत'];
function nepaliDateStr() {
  const now = new Date();
  // Approximation: BS new year ~ Apr 14
  const nyThisYear = new Date(now.getFullYear(), 3, 14);
  let bsYear = now.getFullYear() + (now >= nyThisYear ? 57 : 56);
  const ref = now >= nyThisYear ? nyThisYear : new Date(now.getFullYear() - 1, 3, 14);
  const days = Math.floor((now - ref) / 86400000);
  const mi = Math.min(11, Math.floor(days / 30.44));
  const dd = Math.max(1, Math.round(days - mi * 30.44) + 1);
  return `${toNepaliNum(dd)} ${BS_MONTHS[mi]} ${toNepaliNum(bsYear)} (अनुमानित)`;
}

// Nepali stickers/phrases
const STICKERS = [
  '🙏 नमस्ते!', '🥟 मम खाने हो?', '🏔️ सगरमाथा जस्तै अटल!', '🦚 डाँफे जस्तै सुन्दर!',
  '🌺 लालीगुराँस!', '🗡️ वीर गोर्खाली!', '🎉 बधाई छ!', '❤️ माया छ!',
  '☕ चिया खाऊँ!', '🍚 दाल भात पावर!', '🪔 शुभ दिन!', '😂 हाहाहा!',
  '👋 के छ खबर?', '💪 लौ न त!', '🎵 रेसम फिरिरी~', '🙌 जय नेपाल!'
];

// ============ Helpers ============
async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token, ...(opts.headers || {}) }
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'केही गलत भयो');
  return data;
}

function initial(name) { return (name || '?').trim().charAt(0).toUpperCase(); }

function avatarHtml(av, name, cls = '') {
  if (av) return `<img class="av-img ${cls}" src="${av}" alt="">`;
  return initial(name);
}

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

function fmtDuration(s) {
  if (!s) return '';
  const m = Math.floor(s / 60), sec = s % 60;
  return `${m}:${String(sec).padStart(2, '0')}`;
}

function esc(s) {
  const div = document.createElement('div');
  div.textContent = s || '';
  return div.innerHTML;
}

function compressImage(file, maxW, quality, cb) {
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      const scale = Math.min(1, maxW / img.width);
      canvas.width = img.width * scale;
      canvas.height = img.height * scale;
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
      cb(canvas.toDataURL('image/jpeg', quality));
    };
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

// ============ Auth + OTP ============
function switchTab(tab) {
  $('tabLogin').classList.toggle('active', tab === 'login');
  $('tabRegister').classList.toggle('active', tab === 'register');
  $('loginForm').classList.toggle('hidden', tab !== 'login');
  $('registerForm').classList.toggle('hidden', tab !== 'register');
  $('authError').textContent = '';
}

async function sendOtp() {
  $('authError').textContent = '';
  const phone = $('regPhone').value.trim();
  try {
    const res = await fetch('/api/otp/send', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, mode: 'register' })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    $('regStep1').classList.add('hidden');
    $('regStep2').classList.remove('hidden');
    $('otpInfo').innerHTML = `📱 +977-${esc(phone)} मा OTP पठाइयो।<br>` +
      (data.demoOtp ? `<span class="demo-otp">Demo OTP: <b>${data.demoOtp}</b></span>` : '');
    $('regOtp').focus();
  } catch (e) { $('authError').textContent = e.message; }
}

function backToStep1() {
  $('regStep1').classList.remove('hidden');
  $('regStep2').classList.add('hidden');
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
      body: JSON.stringify({
        name: $('regName').value, phone: $('regPhone').value,
        password: $('regPassword').value, otp: $('regOtp').value
      })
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

// ============ App boot ============
function startApp() {
  $('authScreen').classList.add('hidden');
  $('app').classList.remove('hidden');
  renderMeAvatar();
  $('festivalBanner').textContent = festivalBanner();
  $('welcomeGreeting').textContent = nepaliGreeting();
  connectSocket();
  loadChats();
  loadStories();
}

function renderMeAvatar() {
  $('meAvatar').innerHTML = avatarHtml(me.avatar, me.name);
}

$('greetingBanner') && ($('greetingBanner').textContent = nepaliGreeting());

// ============ Main tabs ============
function switchMainTab(tab) {
  ['chats', 'stories', 'calls'].forEach(t => {
    $('mt' + t.charAt(0).toUpperCase() + t.slice(1)).classList.toggle('active', t === tab);
    $('tab' + t.charAt(0).toUpperCase() + t.slice(1) + 'Pane').classList.toggle('hidden', t !== tab);
  });
  if (tab === 'stories') loadStories();
  if (tab === 'calls') loadCalls();
}

// ============ Socket ============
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
      el.textContent = (groupId ? (name + ' ') : '') + 'लेख्दै छ... ✍️';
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

  socket.on('new_story', () => loadStories());

  // ---- Call events ----
  socket.on('incoming_call', onIncomingCall);
  socket.on('call_accepted', onCallAccepted);
  socket.on('call_rejected', () => { showCallState('Call अस्वीकार भयो ❌'); setTimeout(cleanupCall, 1500); });
  socket.on('call_ended', () => { showCallState('Call समाप्त 📵'); setTimeout(cleanupCall, 1200); });
  socket.on('webrtc_offer', onWebrtcOffer);
  socket.on('webrtc_answer', onWebrtcAnswer);
  socket.on('webrtc_ice', onWebrtcIce);
}

function playNotify() {
  if (getSetting('sound') === false) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    o.frequency.value = 830; g.gain.value = 0.08;
    o.start(); o.stop(ctx.currentTime + 0.12);
  } catch {}
}

// ============ Chat list (with secret chats) ============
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
  const hiddenCount = chats.filter(c => c.hidden).length;
  $('hiddenChatsBtn').classList.toggle('hidden', hiddenCount === 0);
  $('hiddenChatsBtn').textContent = showHidden ? '🙈 लुकाइएका chats लुकाउनुहोस्' : `🔒 लुकाइएका chats हेर्नुहोस् (${hiddenCount})`;

  const filtered = chats.filter(c => {
    if (c.hidden && !showHidden) return false;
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
    const locked = c.locked && !unlockedChats.has(c.peer?.id);
    let preview = '';
    if (locked) preview = '🔒 Lock गरिएको chat';
    else if (c.last) {
      const who = c.last.sender_id === me.id ? 'You: ' : (isGroup && c.last.sender_name ? c.last.sender_name + ': ' : '');
      preview = who + (c.last.media_type === 'image' ? '📷 Photo' : esc(c.last.text || ''));
    }
    const av = isGroup ? '👥' : avatarHtml(c.peer.avatar, name);
    const badges = (c.hidden ? '🙈' : '') + (c.locked ? '🔒' : '');
    const active = currentChat && ((isGroup && currentChat.type === 'group' && currentChat.group.id === c.group.id) ||
      (!isGroup && currentChat.type === 'direct' && currentChat.peer.id === c.peer.id));
    return `
    <div class="chat-item ${active ? 'active' : ''}" onclick='openChatById("${id}")'>
      <div class="avatar ${isGroup ? 'group-av' : ''}">${av}${online ? '<span class="online-dot"></span>' : ''}</div>
      <div class="chat-item-body">
        <div class="chat-item-top">
          <span class="chat-item-name">${esc(name)} ${badges}</span>
          <span class="chat-item-time">${c.last ? fmtTime(c.last.created_at) : ''}</span>
        </div>
        <div class="chat-item-bottom">
          <span class="chat-item-preview">${preview}</span>
          ${c.unread ? `<span class="unread-badge">${toNepaliNum(c.unread)}</span>` : ''}
        </div>
      </div>
    </div>`;
  }).join('');
}

$('chatSearch').addEventListener('input', renderChatList);

function toggleHiddenChats() {
  showHidden = !showHidden;
  renderChatList();
}

function openChatById(id) {
  if (id[0] === 'g') {
    const c = chats.find(x => x.type === 'group' && x.group.id === Number(id.slice(1)));
    if (c) openChat({ type: 'group', group: c.group });
  } else {
    const c = chats.find(x => x.type === 'direct' && x.peer.id === Number(id.slice(1)));
    if (c) {
      if (c.locked && !unlockedChats.has(c.peer.id)) {
        pendingLockedChat = c;
        showModal('pinEntryModal');
        $('pinEntryInput').value = '';
        $('pinError').textContent = '';
        $('pinEntryInput').focus();
        return;
      }
      openChat({ type: 'direct', peer: c.peer, locked: c.locked, hidden: c.hidden });
    }
  }
}

// ============ Secret Chat: PIN ============
let pendingLockedChat = null;

async function verifyPin() {
  if (!pendingLockedChat) return;
  try {
    await api(`/api/chat-settings/${pendingLockedChat.peer.id}/verify-pin`, {
      method: 'POST', body: JSON.stringify({ pin: $('pinEntryInput').value })
    });
    unlockedChats.add(pendingLockedChat.peer.id);
    closeModals();
    openChat({ type: 'direct', peer: pendingLockedChat.peer, locked: true, hidden: pendingLockedChat.hidden });
    pendingLockedChat = null;
    renderChatList();
  } catch (e) { $('pinError').textContent = e.message; }
}

$('pinEntryInput')?.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); verifyPin(); } });

function openPinSetup() {
  toggleChatMenu();
  if (currentChat?.type !== 'direct') return;
  showModal('pinSetupModal');
  $('pinSetupInput').value = '';
  const c = chats.find(x => x.type === 'direct' && x.peer.id === currentChat.peer.id);
  $('removePinBtn').classList.toggle('hidden', !c?.locked);
}

async function savePin() {
  const pin = $('pinSetupInput').value;
  if (!/^\d{4}$/.test(pin)) { alert('PIN ४ अंकको हुनुपर्छ'); return; }
  try {
    await api('/api/chat-settings/' + currentChat.peer.id, { method: 'POST', body: JSON.stringify({ pin }) });
    unlockedChats.add(currentChat.peer.id);
    closeModals();
    loadChats();
    alert('🔒 Chat lock भयो!');
  } catch (e) { alert(e.message); }
}

async function removePin() {
  try {
    await api('/api/chat-settings/' + currentChat.peer.id, { method: 'POST', body: JSON.stringify({ removePin: true }) });
    closeModals();
    loadChats();
    alert('🔓 Lock हटाइयो');
  } catch (e) { alert(e.message); }
}

async function toggleHideChat() {
  toggleChatMenu();
  if (currentChat?.type !== 'direct') return;
  const c = chats.find(x => x.type === 'direct' && x.peer.id === currentChat.peer.id);
  const newHidden = !c?.hidden;
  try {
    await api('/api/chat-settings/' + currentChat.peer.id, { method: 'POST', body: JSON.stringify({ hidden: newHidden }) });
    loadChats();
    alert(newHidden ? '🙈 Chat लुकाइयो! "लुकाइएका chats" बाट हेर्न सकिन्छ।' : '👀 Chat फेरि देखिन्छ');
  } catch (e) { alert(e.message); }
}

function toggleChatMenu(e) {
  e?.stopPropagation();
  $('chatMenu').classList.toggle('hidden');
}
document.addEventListener('click', e => {
  if (!e.target.closest('#chatMenu') && !e.target.closest('#chatMenuBtn')) $('chatMenu')?.classList.add('hidden');
});

// ============ Open chat ============
async function openChat(chat) {
  currentChat = chat;
  $('chatWelcome').classList.add('hidden');
  $('chatView').classList.remove('hidden');
  $('app').classList.add('chat-open');
  $('typingIndicator').classList.add('hidden');
  $('stickerTray').classList.add('hidden');

  const isGroup = chat.type === 'group';
  $('chatName').textContent = isGroup ? chat.group.name : chat.peer.name;
  $('chatAvatar').innerHTML = isGroup ? '👥' : avatarHtml(chat.peer.avatar, chat.peer.name);
  $('menuMembers').style.display = isGroup ? 'block' : 'none';
  $('menuHide').style.display = isGroup ? 'none' : 'block';
  $('menuLock').style.display = isGroup ? 'none' : 'block';
  $('audioCallBtn').style.display = isGroup ? 'none' : 'flex';
  $('videoCallBtn').style.display = isGroup ? 'none' : 'flex';
  // update hide menu label
  if (!isGroup) {
    const c = chats.find(x => x.type === 'direct' && x.peer.id === chat.peer.id);
    $('menuHide').textContent = c?.hidden ? '👀 Chat देखाउनुहोस्' : '🙈 Chat लुकाउनुहोस्';
    $('menuLock').textContent = c?.locked ? '🔒 Lock परिवर्तन/हटाउनुहोस्' : '🔒 Chat lock गर्नुहोस्';
  }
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

function showPeerProfile() {
  if (currentChat?.type !== 'direct') return;
  const p = currentChat.peer;
  showModal('peerProfileModal');
  $('peerAvatarBig').innerHTML = avatarHtml(p.avatar, p.name);
  $('peerProfileName').textContent = p.name;
  $('peerProfilePhone').textContent = '🇳🇵 +977-' + p.phone;
  $('peerProfileAbout').textContent = p.about || '';
}

// ============ Messages ============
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

// ============ Send ============
function sendMessage(text, media, mediaType) {
  if (!currentChat || (!text && !media)) return;
  const payload = { text, media, mediaType };
  if (currentChat.type === 'group') payload.groupId = currentChat.group.id;
  else payload.to = currentChat.peer.id;
  socket.emit('send_message', payload, res => {
    if (res?.ok) { appendMessage(res.message); scrollBottom(); loadChats(); }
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
  if (file.size > 4 * 1024 * 1024) { alert('Photo 4MB भन्दा सानो हुनुपर्छ'); return; }
  compressImage(file, 1024, 0.75, dataUrl => sendMessage(null, dataUrl, 'image'));
  e.target.value = '';
});

// ============ Nepali Stickers ============
function toggleStickers() {
  const tray = $('stickerTray');
  if (tray.classList.contains('hidden')) {
    tray.innerHTML = STICKERS.map(s => `<button class="sticker" onclick="sendSticker('${s.replace(/'/g, "\\'")}')">${s}</button>`).join('');
    tray.classList.remove('hidden');
  } else tray.classList.add('hidden');
}

function sendSticker(s) {
  sendMessage(s, null, null);
  $('stickerTray').classList.add('hidden');
}

// ============ CALLS (WebRTC) ============
let pc = null;
let localStream = null;
let currentCall = null; // { callId, peer:{id,name,avatar}, type, isCaller }
let callTimerInt = null;
let callSeconds = 0;
let isMuted = false;
let cameraOff = false;

const RTC_CONFIG = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }] };

async function getMedia(type) {
  return navigator.mediaDevices.getUserMedia({
    audio: true,
    video: type === 'video' ? { width: { ideal: 640 }, facingMode: 'user' } : false
  });
}

function showCallOverlay(peer, type, stateText) {
  $('callOverlay').classList.remove('hidden');
  $('callAvatar').innerHTML = avatarHtml(peer.avatar, peer.name);
  $('callName').textContent = peer.name;
  $('callState').textContent = stateText;
  $('callTimer').classList.add('hidden');
  $('btnCamera').classList.toggle('hidden', type !== 'video');
  $('remoteVideo').classList.add('hidden');
  $('localVideo').classList.add('hidden');
  $('callInfoCenter').classList.remove('mini');
}

function showCallState(t) { $('callState').textContent = t; }

async function startCall(type) {
  if (currentChat?.type !== 'direct') return;
  const peer = currentChat.peer;
  try {
    localStream = await getMedia(type);
  } catch {
    alert('🎤/📹 Microphone/Camera को अनुमति दिनुहोस्!');
    return;
  }
  showCallOverlay(peer, type, type === 'video' ? '📹 Video call गर्दै...' : '📞 Call गर्दै...');
  $('btnAccept').classList.add('hidden');
  playRingback(true);
  socket.emit('call_initiate', { to: peer.id, callType: type }, res => {
    if (!res?.ok) {
      playRingback(false);
      showCallState('❌ ' + (res?.error || 'Call भएन'));
      setTimeout(cleanupCall, 1800);
      return;
    }
    currentCall = { callId: res.callId, peer, type, isCaller: true };
  });
}

function onIncomingCall({ callId, from, callType }) {
  if (currentCall) { socket.emit('call_reject', { callId }); return; }
  currentCall = { callId, peer: from, type: callType, isCaller: false };
  showCallOverlay(from, callType, (callType === 'video' ? '📹 Video' : '📞 Audio') + ' call आउँदैछ...');
  $('btnAccept').classList.remove('hidden');
  playRingtone(true);
}

async function acceptCall() {
  if (!currentCall) return;
  playRingtone(false);
  $('btnAccept').classList.add('hidden');
  try {
    localStream = await getMedia(currentCall.type);
  } catch {
    alert('🎤/📹 अनुमति दिनुहोस्!');
    socket.emit('call_reject', { callId: currentCall.callId });
    cleanupCall();
    return;
  }
  showCallState('जोड्दै... ⏳');
  socket.emit('call_accept', { callId: currentCall.callId });
  // callee waits for offer
}

function onCallAccepted({ callId }) {
  if (!currentCall || currentCall.callId !== callId) return;
  playRingback(false);
  showCallState('जोड्दै... ⏳');
  createPeerConnection();
  localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
  pc.createOffer().then(offer => {
    pc.setLocalDescription(offer);
    socket.emit('webrtc_offer', { callId, sdp: offer });
  });
}

function createPeerConnection() {
  pc = new RTCPeerConnection(RTC_CONFIG);
  pc.onicecandidate = e => {
    if (e.candidate && currentCall) socket.emit('webrtc_ice', { callId: currentCall.callId, candidate: e.candidate });
  };
  pc.ontrack = e => {
    const rv = $('remoteVideo');
    rv.srcObject = e.streams[0];
    if (currentCall?.type === 'video') {
      rv.classList.remove('hidden');
      const lv = $('localVideo');
      lv.srcObject = localStream;
      lv.classList.remove('hidden');
      $('callInfoCenter').classList.add('mini');
    } else {
      // audio-only: keep hidden video element playing audio
      rv.classList.add('hidden');
      rv.play?.();
    }
    startCallTimer();
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'connected') showCallState(currentCall?.type === 'video' ? '📹 जोडियो' : '📞 जोडियो');
    if (['failed', 'disconnected'].includes(pc.connectionState)) showCallState('⚠️ Connection समस्या...');
  };
}

async function onWebrtcOffer({ callId, sdp }) {
  if (!currentCall || currentCall.callId !== callId) return;
  createPeerConnection();
  localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
  await pc.setRemoteDescription(new RTCSessionDescription(sdp));
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  socket.emit('webrtc_answer', { callId, sdp: answer });
}

async function onWebrtcAnswer({ callId, sdp }) {
  if (!pc || !currentCall || currentCall.callId !== callId) return;
  await pc.setRemoteDescription(new RTCSessionDescription(sdp));
}

async function onWebrtcIce({ callId, candidate }) {
  if (!pc || !currentCall || currentCall.callId !== callId) return;
  try { await pc.addIceCandidate(new RTCIceCandidate(candidate)); } catch {}
}

function startCallTimer() {
  if (callTimerInt) return;
  callSeconds = 0;
  $('callTimer').classList.remove('hidden');
  callTimerInt = setInterval(() => {
    callSeconds++;
    const m = String(Math.floor(callSeconds / 60)).padStart(2, '0');
    const s = String(callSeconds % 60).padStart(2, '0');
    $('callTimer').textContent = `${m}:${s}`;
  }, 1000);
}

function toggleMute() {
  if (!localStream) return;
  isMuted = !isMuted;
  localStream.getAudioTracks().forEach(t => t.enabled = !isMuted);
  $('btnMute').textContent = isMuted ? '🔇' : '🎤';
  $('btnMute').classList.toggle('off', isMuted);
}

function toggleCamera() {
  if (!localStream) return;
  cameraOff = !cameraOff;
  localStream.getVideoTracks().forEach(t => t.enabled = !cameraOff);
  $('btnCamera').textContent = cameraOff ? '🚫' : '📹';
  $('btnCamera').classList.toggle('off', cameraOff);
}

function endCall() {
  if (currentCall) {
    if ($('btnAccept').classList.contains('hidden') === false && !currentCall.isCaller) {
      socket.emit('call_reject', { callId: currentCall.callId });
    } else {
      socket.emit('call_end', { callId: currentCall.callId });
    }
  }
  cleanupCall();
}

function cleanupCall() {
  playRingtone(false);
  playRingback(false);
  if (callTimerInt) { clearInterval(callTimerInt); callTimerInt = null; }
  if (pc) { try { pc.close(); } catch {} pc = null; }
  if (localStream) { localStream.getTracks().forEach(t => t.stop()); localStream = null; }
  $('remoteVideo').srcObject = null;
  $('localVideo').srcObject = null;
  $('callOverlay').classList.add('hidden');
  $('btnMute').textContent = '🎤'; $('btnMute').classList.remove('off');
  $('btnCamera').textContent = '📹'; $('btnCamera').classList.remove('off');
  isMuted = false; cameraOff = false;
  currentCall = null;
  loadCalls();
}

// Ring sounds via WebAudio
let ringInt = null, ringbackInt = null;
function beep(freq, dur, vol = 0.15) {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    o.frequency.value = freq; g.gain.value = vol;
    o.start(); o.stop(ctx.currentTime + dur);
  } catch {}
}
function playRingtone(on) {
  if (on && !ringInt) { beep(700, 0.4); ringInt = setInterval(() => { beep(700, 0.4); setTimeout(() => beep(900, 0.4), 500); }, 2000); }
  if (!on && ringInt) { clearInterval(ringInt); ringInt = null; }
}
function playRingback(on) {
  if (on && !ringbackInt) { beep(440, 0.8, 0.08); ringbackInt = setInterval(() => beep(440, 0.8, 0.08), 3000); }
  if (!on && ringbackInt) { clearInterval(ringbackInt); ringbackInt = null; }
}

// ============ Call History ============
async function loadCalls() {
  try {
    const data = await api('/api/calls');
    const list = $('callList');
    if (!data.calls.length) {
      list.innerHTML = '<div class="empty-state"><p>कुनै call history छैन</p><p class="sub">Chat खोलेर 📞 वा 📹 थिच्नुहोस्</p></div>';
      return;
    }
    list.innerHTML = data.calls.map(c => {
      const outgoing = c.caller_id === me.id;
      const peerName = outgoing ? c.callee_name : c.caller_name;
      const peerAvatar = outgoing ? c.callee_avatar : c.caller_avatar;
      const peerId = outgoing ? c.callee_id : c.caller_id;
      let icon, cls;
      if (c.status === 'answered') { icon = outgoing ? '↗️' : '↙️'; cls = 'ok'; }
      else { icon = outgoing ? '↗️' : '↙️'; cls = 'missed'; }
      const statusText = c.status === 'answered'
        ? (fmtDuration(c.duration) || 'जोडियो')
        : (c.status === 'rejected' ? 'अस्वीकृत' : (outgoing ? 'उठेन' : 'Missed call'));
      return `
      <div class="call-item" onclick="callBack(${peerId}, '${c.type}')">
        <div class="avatar">${avatarHtml(peerAvatar, peerName)}</div>
        <div class="chat-item-body">
          <div class="chat-item-name">${esc(peerName)}</div>
          <div class="call-sub ${cls}">${icon} ${c.type === 'video' ? '📹' : '📞'} ${statusText} • ${fmtDate(c.created_at)} ${fmtTime(c.created_at)}</div>
        </div>
        <button class="icon-btn">${c.type === 'video' ? '📹' : '📞'}</button>
      </div>`;
    }).join('');
  } catch {}
}

async function callBack(peerId, type) {
  // open chat with that peer, then call
  try {
    const data = await api('/api/users?q=');
    const user = data.users.find(u => u.id === peerId);
    if (!user) return;
    switchMainTab('chats');
    await openChat({ type: 'direct', peer: user });
    startCall(type);
  } catch {}
}

// ============ STORIES ============
let storyGroups = [];   // [{userId,name,avatar,stories:[...]}]
let viewingGroup = null;
let viewingIndex = 0;
let storyAutoTimer = null;
let newStoryMedia = null;
let newStoryType = 'photo';
let selectedBg = 'linear-gradient(135deg,#DC143C,#003893)';

const STORY_BGS = [
  'linear-gradient(135deg,#DC143C,#003893)',
  'linear-gradient(135deg,#ff9a9e,#fad0c4)',
  'linear-gradient(135deg,#2193b0,#6dd5ed)',
  'linear-gradient(135deg,#134e5e,#71b280)',
  'linear-gradient(135deg,#4b134f,#c94b4b)',
  'linear-gradient(135deg,#141e30,#243b55)'
];

async function loadStories() {
  try {
    const data = await api('/api/stories');
    const list = $('storyList');
    let html = `
      <div class="story-row my-story" onclick="${data.mine ? `openStoryGroup('mine')` : 'openAddStory()'}">
        <div class="story-ring ${data.mine ? 'has-story' : 'add'}">
          <div class="avatar">${avatarHtml(me.avatar, me.name)}</div>
          ${data.mine ? '' : '<span class="add-plus">+</span>'}
        </div>
        <div>
          <div class="chat-item-name">मेरो Story</div>
          <div class="user-item-sub">${data.mine ? toNepaliNum(data.mine.stories.length) + ' story • थप्न यहाँ थिच्नुहोस्' : 'Story थप्नुहोस्'}</div>
        </div>
        ${data.mine ? '<button class="icon-btn" onclick="event.stopPropagation();openAddStory()">➕</button>' : ''}
      </div>`;
    storyGroups = data.others;
    window._myStoryGroup = data.mine;
    if (data.others.length) {
      html += '<p class="story-section-label">हालका Stories</p>';
      html += data.others.map((g, i) => {
        const allViewed = g.stories.every(s => s.viewed);
        return `
        <div class="story-row" onclick="openStoryGroup(${i})">
          <div class="story-ring ${allViewed ? 'viewed' : 'has-story'}">
            <div class="avatar">${avatarHtml(g.avatar, g.name)}</div>
          </div>
          <div>
            <div class="chat-item-name">${esc(g.name)}</div>
            <div class="user-item-sub">${fmtTime(g.stories[g.stories.length-1].created_at)}</div>
          </div>
        </div>`;
      }).join('');
    } else {
      html += '<div class="empty-state"><p>अरूको story छैन</p><p class="sub">साथीहरूले story राखेपछि यहाँ देखिन्छ</p></div>';
    }
    list.innerHTML = html;
  } catch {}
}

function openAddStory() {
  showModal('addStoryModal');
  newStoryMedia = null;
  $('storyPreview').classList.add('hidden');
  $('storyTextInput').value = '';
  storyType('photo');
  renderBgPicker();
}

function storyType(t) {
  newStoryType = t;
  $('stPhoto').classList.toggle('active', t === 'photo');
  $('stText').classList.toggle('active', t === 'text');
  $('storyPhotoPane').classList.toggle('hidden', t !== 'photo');
  $('storyTextPane').classList.toggle('hidden', t !== 'text');
}

function renderBgPicker() {
  $('bgPicker').innerHTML = STORY_BGS.map(bg =>
    `<button class="bg-swatch ${bg === selectedBg ? 'sel' : ''}" style="background:${bg}" onclick="pickBg(this,'${bg.replace(/'/g, "\\'")}')"></button>`
  ).join('');
}

function pickBg(el, bg) {
  selectedBg = bg;
  document.querySelectorAll('.bg-swatch').forEach(b => b.classList.remove('sel'));
  el.classList.add('sel');
}

$('storyFileInput').addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file) return;
  compressImage(file, 900, 0.8, dataUrl => {
    newStoryMedia = dataUrl;
    $('storyPreview').src = dataUrl;
    $('storyPreview').classList.remove('hidden');
  });
  e.target.value = '';
});

async function postStory() {
  try {
    if (newStoryType === 'photo') {
      if (!newStoryMedia) { alert('Photo छान्नुहोस्'); return; }
      await api('/api/stories', { method: 'POST', body: JSON.stringify({ media: newStoryMedia }) });
    } else {
      const text = $('storyTextInput').value.trim();
      if (!text) { alert('केही लेख्नुहोस्'); return; }
      await api('/api/stories', { method: 'POST', body: JSON.stringify({ text, bg: selectedBg }) });
    }
    closeModals();
    loadStories();
  } catch (e) { alert(e.message); }
}

function openStoryGroup(idx) {
  viewingGroup = idx === 'mine' ? window._myStoryGroup : storyGroups[idx];
  if (!viewingGroup) return;
  viewingGroup._isMine = idx === 'mine';
  viewingIndex = 0;
  $('storyViewer').classList.remove('hidden');
  showStory();
}

function showStory() {
  const g = viewingGroup, s = g.stories[viewingIndex];
  if (!s) { closeStoryViewer(); return; }
  $('storyUserAvatar').innerHTML = avatarHtml(g.avatar, g.name);
  $('storyUserName').textContent = g._isMine ? 'मेरो Story' : g.name;
  $('storyTime').textContent = fmtDate(s.created_at) + ' ' + fmtTime(s.created_at);
  $('storyDeleteBtn').style.display = g._isMine ? 'flex' : 'none';
  // progress bars
  $('storyProgress').innerHTML = g.stories.map((_, i) =>
    `<div class="sp-bar ${i < viewingIndex ? 'done' : ''} ${i === viewingIndex ? 'active' : ''}"></div>`
  ).join('');
  const content = $('storyContent');
  if (s.media) {
    content.style.background = '#000';
    content.innerHTML = `<img src="${s.media}" alt="">`;
  } else {
    content.style.background = s.bg || STORY_BGS[0];
    content.innerHTML = `<div class="story-text">${esc(s.text)}</div>`;
  }
  // mark viewed + views bar
  if (!g._isMine) {
    api('/api/stories/' + s.id + '/view', { method: 'POST' }).catch(() => {});
    s.viewed = true;
    $('storyViewsBar').classList.add('hidden');
  } else {
    api('/api/stories/' + s.id + '/views').then(d => {
      $('storyViewCount').textContent = toNepaliNum(d.views.length);
      $('storyViewsBar').classList.remove('hidden');
      window._curStoryViews = d.views;
    }).catch(() => {});
  }
  clearTimeout(storyAutoTimer);
  storyAutoTimer = setTimeout(() => nextStory(), 5000);
}

function nextStory(e) {
  if (e) {
    const rect = $('storyContent').getBoundingClientRect();
    if (e.clientX - rect.left < rect.width / 3) { prevStory(); return; }
  }
  if (viewingIndex < viewingGroup.stories.length - 1) { viewingIndex++; showStory(); }
  else closeStoryViewer();
}

function prevStory() {
  if (viewingIndex > 0) { viewingIndex--; showStory(); }
}

function closeStoryViewer() {
  clearTimeout(storyAutoTimer);
  $('storyViewer').classList.add('hidden');
  loadStories();
}

async function deleteCurrentStory() {
  const s = viewingGroup?.stories[viewingIndex];
  if (!s) return;
  if (!confirm('यो story हटाउने?')) return;
  try {
    await api('/api/stories/' + s.id, { method: 'DELETE' });
    viewingGroup.stories.splice(viewingIndex, 1);
    if (!viewingGroup.stories.length) closeStoryViewer();
    else { if (viewingIndex >= viewingGroup.stories.length) viewingIndex--; showStory(); }
  } catch (e) { alert(e.message); }
}

function showStoryViews() {
  clearTimeout(storyAutoTimer);
  showModal('storyViewsModal');
  const views = window._curStoryViews || [];
  $('storyViewsList').innerHTML = views.length ? views.map(v => `
    <div class="user-item">
      <div class="avatar">${avatarHtml(v.avatar, v.name)}</div>
      <div><div class="user-item-name">${esc(v.name)}</div>
      <div class="user-item-sub">${fmtTime(v.viewed_at)}</div></div>
    </div>`).join('') : '<p style="text-align:center;color:#888;padding:20px">अहिलेसम्म कसैले हेरेको छैन</p>';
}

// ============ New chat / group ============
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
      <div class="user-item" onclick='startDirectChat(${JSON.stringify(u).replace(/'/g, "&#39;")})'>
        <div class="avatar">${avatarHtml(u.avatar, u.name)}</div>
        <div><div class="user-item-name">${esc(u.name)}</div>
        <div class="user-item-sub">+977 ${esc(u.phone)} • ${esc(u.about || '')}</div></div>
      </div>`).join('') : '<p style="text-align:center;color:#888;padding:20px">कोही भेटिएन</p>';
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
        <div class="avatar">${avatarHtml(u.avatar, u.name)}</div>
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
  if (!name) { alert('Group को नाम लेख्नुहोस्'); return; }
  if (!selectedGroupMembers.size) { alert('कम्तिमा १ member छान्नुहोस्'); return; }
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
  toggleChatMenu();
  if (currentChat?.type !== 'group') return;
  showModal('membersModal');
  try {
    const data = await api('/api/groups/' + currentChat.group.id + '/members');
    $('membersList').innerHTML = data.members.map(m => `
      <div class="user-item">
        <div class="avatar">${avatarHtml(m.avatar, m.name)}</div>
        <div><div class="user-item-name">${esc(m.name)}${m.id === me.id ? ' (You)' : ''}</div>
        <div class="user-item-sub">+977 ${esc(m.phone)}</div></div>
      </div>`).join('');
  } catch {}
}

// ============ Profile ============
let newAvatarData = null;

function openProfile() {
  showModal('profileModal');
  $('profileName').value = me.name;
  $('profileAbout').value = me.about || '';
  $('profilePhone').textContent = '🇳🇵 +977-' + me.phone;
  $('profileAvatarPreview').innerHTML = avatarHtml(me.avatar, me.name);
  newAvatarData = null;
}

$('avatarInput').addEventListener('change', e => {
  const file = e.target.files[0];
  if (!file) return;
  compressImage(file, 300, 0.8, dataUrl => {
    newAvatarData = dataUrl;
    $('profileAvatarPreview').innerHTML = `<img class="av-img" src="${dataUrl}" alt="">`;
  });
  e.target.value = '';
});

async function saveProfile() {
  try {
    const body = { name: $('profileName').value.trim(), about: $('profileAbout').value.trim() };
    if (newAvatarData) body.avatar = newAvatarData;
    const data = await api('/api/me', { method: 'PUT', body: JSON.stringify(body) });
    me = data.user;
    localStorage.setItem('nepchat_user', JSON.stringify(me));
    renderMeAvatar();
    closeModals();
  } catch (e) { alert(e.message); }
}

// ============ Settings / Privacy Controls ============
function getSetting(key) {
  return me?.settings?.[key];
}

function openSettings() {
  showModal('settingsModal');
  const s = me.settings || {};
  $('setLastSeen').checked = s.lastSeen !== false;
  $('setReadReceipts').checked = s.readReceipts !== false;
  $('setSound').checked = s.sound !== false;
  $('setCalls').checked = s.calls !== false;
  $('setStories').checked = s.stories !== false;
  $('nepaliDate').textContent = nepaliDateStr();
}

async function saveSettings() {
  const settings = {
    lastSeen: $('setLastSeen').checked,
    readReceipts: $('setReadReceipts').checked,
    sound: $('setSound').checked,
    calls: $('setCalls').checked,
    stories: $('setStories').checked
  };
  try {
    const data = await api('/api/me/settings', { method: 'PUT', body: JSON.stringify(settings) });
    me.settings = data.settings;
    localStorage.setItem('nepchat_user', JSON.stringify(me));
  } catch {}
}

// ============ Modal utils ============
function showModal(id) {
  $('modalOverlay').classList.remove('hidden');
  document.querySelectorAll('.modal').forEach(m => m.classList.add('hidden'));
  $(id).classList.remove('hidden');
}

function closeModals(e) {
  if (e && e.target !== $('modalOverlay')) return;
  $('modalOverlay').classList.add('hidden');
}

// ============ Init ============
if (token && me) {
  api('/api/me').then(d => { me = d.user; startApp(); }).catch(() => logout());
}
