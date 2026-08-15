# NepChat 🇳🇵 — Nepal ka Apna Chat App

WhatsApp jaisa **real-time public chat app** — specially Nepal ke liye banaya gaya!

## ✨ Features

- 📱 **Nepal Phone Login** — +977 mobile number (98XXXXXXXX) se register/login
- 💬 **Real-time Messaging** — Socket.IO se instant message delivery
- ✓✓ **Message Ticks** — Sent (✓), Delivered (✓✓), Read (blue ✓✓) — bilkul WhatsApp jaisa
- 🟢 **Online/Offline Status** — Live presence + last seen
- ✍️ **Typing Indicator** — "typing..." dikhta hai
- 👥 **Group Chats** — Group banao, members add karo
- 📷 **Photo Sharing** — Images bhejein (auto-compress)
- 🔍 **User Search** — Naam ya number se users khojein
- 😀 **Profile** — Naam aur About edit karein
- 🔔 **Notification Sound** — Naya message aane par
- 📱 **Fully Responsive** — Mobile aur desktop dono par perfect
- 🇳🇵 **Nepal Theme** — Crimson & Blue (Nepal flag colors) + Nepali language UI

## 🛠️ Tech Stack

| Layer | Technology |
|-------|-----------|
| Backend | Node.js + Express |
| Real-time | Socket.IO |
| Database | SQLite (better-sqlite3) |
| Auth | JWT + bcrypt |
| Frontend | Vanilla HTML/CSS/JS (no framework needed) |

## 🚀 Kaise Chalayein (How to Run)

```bash
npm install
npm start
```

Phir browser mein kholen: `http://localhost:3000`

## 📖 Kaise Use Karein

1. **Register** — Apna naam, Nepal mobile number (98XXXXXXXX) aur password daalein
2. **New Chat** — ✏️ button dabakar kisi bhi registered user se chat shuru karein
3. **New Group** — 👥 button se group banayein
4. **Photo** — 📎 se image bhejein

## 📁 Project Structure

```
webapp/
├── server.js          # Express + Socket.IO + SQLite backend
├── package.json
├── public/
│   ├── index.html     # Main UI (auth + chat)
│   ├── style.css      # WhatsApp-style Nepal-themed CSS
│   └── app.js         # Frontend logic
└── nepchat.db         # SQLite database (auto-created)
```

## 🔒 Security Notes

- Passwords bcrypt se hashed hote hain
- JWT tokens 30 din valid
- Production mein `JWT_SECRET` environment variable set karein

---
Made with ❤️ for Nepal 🏔️
