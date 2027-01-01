<div align="center">

# ✦ MERIDIAN

### **Your Living Visual Identity, Social Network & Permanent Creative Archive**

*Built for creators who refuse to lose years of memories to sudden platform bans — and designed for a market ready for a real alternative.*

[![Next.js](https://img.shields.io/badge/Next.js-15-000000?style=for-the-badge&logo=next.js&logoColor=white)](https://nextjs.org/)
[![React](https://img.shields.io/badge/React-19-149ECA?style=for-the-badge&logo=react&logoColor=white)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-v4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)](https://tailwindcss.com/)
[![Architecture](https://img.shields.io/badge/Security-Hardened-eb6a52?style=for-the-badge)](#security--privacy-architecture)

[**The Problem**](#-the-problem-statement) · [**Why Meridian Wins**](#-how-meridian-is-different-from-instagram) · [**Core Features**](#-core-platform-features) · [**Architecture**](#-system-overview) · [**Security**](#-security--privacy-architecture) · [**Quick Start**](#-getting-started)

</div>

---

## 📌 The Problem Statement

Today, millions of creators, students, photographers, and everyday users treat **Instagram** as their primary digital identity and life archive. That dependency carries two major structural problems:

1. **Sudden Account Deletions With Zero Backup Continuity**  
   Automated moderation sweeps routinely flag, lock, or permanently delete legitimate accounts without transparent human review. When an account disappears, **years of photographs, curated highlights, creative work, and social connections vanish overnight** — because users have no living backup space that preserves both their archive and their social presence.

2. **A Single-Platform Monopoly in India**  
   Ever since **TikTok was banned in India**, short-form video, visual storytelling, and everyday social discovery consolidated overwhelmingly around **one incumbent platform**. With virtually only one major competitor dominating social media in India, creators face shrinking organic reach, rigid uniform profile grids, and zero alternative spaces tailored for permanent visual identity.

> **Meridian** was created to solve both problems: a **creator-first social platform and living backup sanctuary** that combines everyday social connection (**Stories, Reels, Posts, DMs, and Communities**) with an expressive, permanent **Postcard Deck & Vision Board** identity that belongs to the creator.

---

## ⚡ How Meridian Is Different From Instagram

Meridian keeps every familiar social workflow effortless while upgrading the profile from a uniform thumbnail grid into an **interactive editorial archive**:

| Dimension | Traditional Social Platforms (Instagram) | ✦ Meridian |
| :--- | :--- | :--- |
| **Core Purpose** | Ephemeral algorithmic feed consumption | **Social network + permanent visual backup archive** |
| **Profile Identity** | Identical static 3-column square grid for everyone | **Interactive Postcard Deck** — each card shifts the entire app's ambient mood palette |
| **Personal Curation** | Chronological dump mixed with ads & reels | **The Archival Table (Vision Board)** — custom albums, `Fixed` or `Messy` editorial layouts, and 60fps `<canvas>` ambient drift (`Water`, `Desert`, `Snow`, `Calm`) |
| **Profile Music** | Short clip tied to a single bio line or story; stops immediately when navigating | **Persistent Cross-Tab Soundtrack & Playlist** — attach a featured song *and* full Spotify playlist; music keeps playing across tabs until you close (`×`) it |
| **Creator Content Protection** | Easy right-click / drag-save / unwatermarked scraping | **Built-In `PrivacyShield` & Visitor Watermarks** — anti-copy, anti-print, focus-blur deterrents, and optional `@handle` watermarks |
| **Media Metadata Freedom** | Cluttered caption-heavy posting flows | **Zero Forced Titles or Locations** — upload pure visual frames, stories, and up to **200 MB** reels cleanly on your own terms |
| **Messaging Control** | Noisy inbox & unsolicited DMs | **3-Tier Split Inbox** (`Messages`, `Communities`, `Requests`) with granular follower/mutual DM permissions |

---

## ✨ Core Platform Features

### 1. Living Profile, Postcard Deck & Vision Board
- **Interactive Postcard Deck:** Showcase up to 12 signature cards with custom theme accents that dynamically tint the entire viewport backdrop.
- **The Archival Table:** A dedicated 30-frame Vision Board organized by user-created albums, instant `Fixed` / `Messy` layout switching, bookmarking, and a GPU-friendly HTML5 `<canvas>` particle atmosphere.
- **24-Hour Note Cloud & Story Highlights:** Post expiring status thoughts paired with music above your avatar, and pin permanent photo or video highlights to your profile bar.

### 2. Vertical Scroll-Snap Reels & 24-Hour Stories
- **High-Capacity Streaming Reels:** Drag-and-drop video or photo reels (supporting direct binary streaming up to **200 MB**) with live upload progress, viewport-aware autoplay, HTTP Range streaming, likes, comments, reposts, saves, reporting, and external embed cards.
- **24-Hour Photo & Video Stories:** Full-screen auto-advancing story rings on the Home feed with progress bars, audio toggle, and automatic 24-hour expiration cleanup.

### 3. Home Feed, Split-Screen Threads & Smart Sharing
- **Instagram-Style Split-Screen Comment Threads:** Expand any post into a full split-screen viewer supporting nested replies, comment likes, author moderation, and per-account comment permissions.
- **One-Click Share to Followed People & Communities:** Share any post or reel directly to people you follow (automatically opening or reusing a DM thread), search any `@username` live, post into Communities, or copy deep links.
- **Private Saved Collection:** Every post, reel, and bookmarked Vision Board frame you save is organized privately under **Profile → Saved** (and **More → Saved**), visible strictly to the account owner.

### 4. Split Inbox: Direct Messages, Requests & Communities
- **Directional Message Requests:** Non-mutual outreach lands cleanly in **Requests** with `Accept` / `Delete` controls for the recipient and `Sent` / `Cancel` status for the sender, while mutual followers connect directly in **Messages**.
- **Community Spaces:** Create or join topic-focused communities with pinned announcements and member management, topped by a live 24-hour notes strip.

### 5. Complete Social Graph & Account Controls
- **Live Followers & Following Modals:** Clickable follower and following lists on every profile with instant search, **Follow / Follow back / Following** toggles, and one-click follower removal — synced live with the **Notifications** drawer.
- **Granular Privacy & Lifecycle Management:** Private profile lock, comment/DM audience rules (`Everyone`, `Followers`, `Mutuals`, `No One`), account blocking, handle updates with automatic attribution sync, password management, and full self-service account deletion.

---

## 🧭 System Overview

```mermaid
flowchart LR
    Client["Next.js 15 + React 19 Client\n(Living Profile · Home · Reels · Inbox)"]
    Auth["Identity & Verification Layer\n(Real Email OTP · Opaque Sessions)"]
    API["Next.js App Router API\n(Access Control · Origin & Rate Guards)"]
    DB[("Cloud & Local SQLite\n(Turso libSQL · WAL Fallback)")]
    Vault[("Cloud Media Vault\n(Cloudinary CDN · Range Fallback)")]

    Client <-->|"HTTPS / Same-Origin JSON & Streams"| API
    API <--> Auth
    API <--> DB
    API <--> Vault
```

---

## 🛡️ Security & Privacy Architecture

Meridian is engineered with a **defense-in-depth** posture from authentication down to media delivery:

- **Real Email OTP Verification & Recovery:** Cryptographically generated one-time verification codes delivered via real SMTP mail for **Account Signup**, **2-Step Login Verification**, and **Password Recovery**, with automatic rollback of unverified registrations if mail delivery fails.
- **Non-Blocking Memory-Hard Password Security:** Passwords are protected with salted, memory-hard `scrypt` derivation offloaded to worker threads and verified in constant time to prevent timing side channels and event-loop stalls under concurrent traffic.
- **Server-Verified Opaque Sessions:** Stateless client tokens are avoided; sessions use high-entropy random identifiers stored only as cryptographic digests on the server and delivered via `HttpOnly` cookies.
- **Cross-Origin & Abuse Protections:** State-changing routes enforce strict origin verification, sliding-window request throttling, and strict input sanitization against XSS and injection vectors.
- **Verified Media Streaming & Copyright Compliance:** Uploaded media undergoes binary file-signature inspection rather than trusting client MIME headers. Unlicensed desktop audio uploads are blocked in favor of official Spotify embeds.
- **Strict Access Isolation:** Private-profile boundaries and bidirectional block lists are enforced server-side across profiles, feeds, reels, stories, saved collections, search results, media streams, and direct messages.

---

## 🧰 Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Framework** | Next.js 15 (App Router) |
| **UI & Rendering** | React 19, Tailwind CSS v4, Lucide Icons, HTML5 2D Canvas |
| **Language** | TypeScript 5.8 (Strict Mode) |
| **Backend & Persistence** | Next.js Route Handlers, Turso Cloud SQLite (`@libsql/client`) with local `WAL` fallback |
| **Media Vault & CDN** | Cloudinary Signed Direct Streaming (up to 200 MB HD video) with local Range fallback |
| **Transactional Email** | Brevo HTTPS API, Resend API, or Nodemailer SMTP |
| **Music Integration** | Official Spotify Embeds & oEmbed Metadata Resolution (No paid API key required) |

---

## 🚀 Getting Started

### Prerequisites
- **Node.js** `>= 22.5.0`
- **npm** `>= 10.0.0`
- An SMTP-capable email account (e.g., a Gmail account with a 16-character Google App Password) for real OTP email delivery

### 1. Clone & Install

```bash
git clone https://github.com/nischal-mainali-07/meridian.git
cd meridian
npm install
```

### 2. Configure Environment Variables

Copy [.env.example](./.env.example) to `.env.local` (which is git-ignored and **never** committed):

```bash
cp .env.example .env.local
```

Update `.env.local` with your own mail sender settings:

| Variable | Required | Description |
| :--- | :---: | :--- |
| `TURSO_DATABASE_URL` | Recommended | Permanent Turso Cloud SQLite URL (`libsql://...`; falls back to local disk if omitted) |
| `TURSO_AUTH_TOKEN` | Recommended | Turso database authentication token (**never** commit this value) |
| `CLOUDINARY_CLOUD_NAME` | Recommended | Cloudinary cloud name for permanent photo & 200 MB video storage |
| `CLOUDINARY_API_KEY` | Recommended | Cloudinary API key for signed browser uploads |
| `CLOUDINARY_API_SECRET` | Recommended | Cloudinary API secret (**never** commit this value) |
| `BREVO_API_KEY` | Cloud Option | Transactional HTTPS email key for hosts that block outbound SMTP ports |
| `SMTP_HOST` | Local Option | Your SMTP server hostname (for example `smtp.gmail.com`) |
| `SMTP_PORT` | Local Option | SMTP port (`465` for implicit TLS or `587` for STARTTLS) |
| `SMTP_USER` | Local Option | Sender email address used to dispatch OTP verification emails |
| `SMTP_PASS` | Local Option | App-specific SMTP password (**never** commit this value) |
| `EMAIL_FROM` | Optional | Custom sender display header (defaults to `"Meridian <SMTP_USER>"`) |
| `SEED_DEMO_DATA` | Optional | Set to `false` on production deployments to start with an empty database |

> **Security Note:** Keep `.env.local` and the runtime `data/` directory strictly local or mounted on a private persistent volume. Both are excluded via [.gitignore](./.gitignore).

### 3. Run Locally

```bash
# Start development server
npm run dev

# Run strict TypeScript validation
npm run typecheck

# Build & start optimized production server
npm run build
npm run start
```

Open `http://localhost:3000` in your browser.

---

## 📁 High-Level Project Structure

```text
meridian/
├── app/
│   ├── api/                  # Authenticated REST & streaming route handlers
│   ├── embed/                # Public-only reel embed player
│   ├── explore/              # Live creator & visual frame discovery
│   ├── feed/                 # Vertical scroll-snap Reels viewer & uploader
│   ├── home/                 # 24h Stories bar, Home feed & split-screen threads
│   ├── login/                # Sign In, Sign Up, 2-Step OTP & Password Recovery
│   ├── messaging-community/  # Split DM, Communities & Message Requests inbox
│   ├── profile/              # Postcard Deck, Vision Board, Story Bar & Saved view
│   └── settings/             # Account details, security, privacy & block controls
├── services/                 # Core auth, verification, database & music helpers
├── shared/                   # Persistent AppShell, MusicContext, ThemeContext & UI modals
└── .env.example              # Safe environment configuration template
```

---

<div align="center">

Designed & engineered as a creator-owned visual archive and social platform.

</div>
