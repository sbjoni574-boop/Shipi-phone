# NepChat 🇳🇵 — नेपालको आफ्नै Chat App

WhatsApp jaisa **full-featured real-time chat app** — specially Nepal ke liye banaya gaya!

## ✨ Features

### 🔐 OTP Registration System
- 📱 Nepal mobile number (+977 98XXXXXXXX) se register
- 6-digit OTP verification (5 min validity, 5 attempts limit)
- Demo mode: OTP screen par dikhta hai (real SMS gateway easily integrate ho sakta hai)

### 🪪 Best Profile System
- Profile **photo (avatar)** upload — auto-compress
- Naam, About edit
- Doosre user ka profile bhi dekh sakte hain (avatar tap karke)

### 📞 Audio & Video Calls (WebRTC)
- Real peer-to-peer **audio call** aur **video call**
- Ringtone/ringback sounds, mute 🎤, camera on/off 📹
- Call timer, accept/reject/end controls
- Nepal-themed call screen (Himalaya silhouette)

### 📋 Call History
- Sab calls ka record — incoming ↙️ / outgoing ↗️ / missed
- Call duration, date/time
- Tap karke wapas call karo (callback)

### ⚙️ Control (Privacy Settings)
- Last Seen on/off
- Read Receipts on/off
- Notification sound on/off
- Call permission control
- Story visibility control

### 📸 Story System (24 hours)
- Photo story ya **text story** (6 Nepal-themed backgrounds)
- Instagram-jaisa story viewer with progress bars
- Kisne dekha (view list) — sirf apni story par
- Story delete option
- 24 ghante baad auto-expire

### 🔒 Secret Chat (Hide + Lock)
- **Chat Hide** 🙈 — chat list se chhupao, "लुकाइएका chats" button se dekho
- **Chat Lock** 🔒 — 4-digit PIN lagao, PIN bina chat nahi khulta
- PIN bcrypt-hashed server par, wrong PIN par error
- Locked chat ka preview bhi hidden rehta hai

### 🇳🇵 Nepal Culture
- नेपाली भाषा UI (Devanagari)
- Time-based Nepali greetings — शुभ प्रभात 🌄 / नमस्ते 🙏 / शुभ सन्ध्या 🌆
- Festival banner — दशैं, तिहार, होली, तीज, ल्होसार shubhkamna
- नेपाली मिति (Bikram Sambat, approximate)
- नेपाली अंक (१२३...) unread badges me
- 🦚 Nepali sticker phrases — "मम खाने हो?", "दाल भात पावर!", "जय नेपाल!" etc.
- Nepal flag colors (Crimson + Blue) theme, Himalaya visuals

### 💬 Core Chat
- Real-time messaging (Socket.IO), ✓✓ ticks (sent/delivered/read)
- Online/offline + last seen, typing indicator
- Group chats, photo sharing (auto-compress), user search

## 🛠️ Tech Stack

| Layer | Technology |
|-------|-----------|
| Backend | Node.js + Express |
| Real-time + Call Signaling | Socket.IO |
| Calls | WebRTC (P2P, Google STUN) |
| Database | SQLite (better-sqlite3) |
| Auth | JWT + bcrypt + OTP |
| Frontend | Vanilla HTML/CSS/JS |

## 🚀 Kaise Chalayein

```bash
npm install
npm start
```

Browser: `http://localhost:3000`

## 📖 Kaise Use Karein

1. **Register** — Number daalo → OTP pao (demo me screen par) → naam/password → Account ban gaya
2. **Chat** — ✏️ se naya chat, 👥 se group
3. **Call** — Chat kholo → 📞 (audio) ya 📹 (video)
4. **Story** — 📸 Stories tab → "Story थप्नुहोस्"
5. **Secret Chat** — Chat kholo → ⋮ menu → 🙈 Hide ya 🔒 Lock (4-digit PIN)
6. **Settings** — ⚙️ se privacy controls

## 📁 Project Structure

```
webapp/
├── server.js          # Express + Socket.IO + WebRTC signaling + SQLite
├── package.json
├── public/
│   ├── index.html     # UI: auth+OTP, chat, calls, stories, modals
│   ├── style.css      # Nepal-themed CSS
│   └── app.js         # Frontend: chat, WebRTC, stories, secret chat
└── nepchat.db         # SQLite (auto-created)
```

## 🔒 Security Notes

- Passwords & chat-lock PINs bcrypt-hashed
- OTP: 5 min expiry, max 5 attempts
- JWT tokens 30 din valid — production me `JWT_SECRET` env var set karein
- Demo OTP response me aata hai — production me SMS gateway (e.g. Sparrow SMS) lagayein

---
Made with ❤️ for Nepal 🏔️ जय नेपाल!
