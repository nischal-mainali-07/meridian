# Meridian — Living Visual Identity & Social Archive Platform

A full-stack Next.js 15 social platform combining an editorial **Postcard Deck & Vision Board** profile experience with **24-hour Stories**, **Vertical Scroll-Snap Reels**, **Home Photo Feed**, **Explore Search**, and **Direct Messages & Communities**.

## Core Features

- **Authentication & Sessions:** `scrypt` password hashing, SHA-256 hashed session tokens in SQLite, `HttpOnly` cookies, live unique `@handle` validation, and sliding-window rate limiting.
- **Living Profile (`/profile`):** Interactive multi-card Postcard Deck with global mood color themes, 30-frame Archival Vision Board (`Fixed` / `Messy` layouts + 60fps HTML5 `<canvas>` ambient drift), 24-hour notes with Spotify track embeds, scrollable Story Highlights, and `PrivacyShield` anti-copy deterrents.
- **Home Feed & 24h Stories (`/home`):** Multi-user 24-hour story rings with auto-advancing full-screen viewer, photo posts, likes, bookmarks, comments, sharing, and creator suggestions.
- **Reels (`/feed`):** Vertical scroll-snap video/photo reels with HTTP `206` Range streaming, viewport-aware autoplay, likes, comments, reposts, saves, reporting, deep links, and iframe embeds (`/embed/reel/[id]`).
- **Messaging & Communities (`/messaging-community`):** Mutual DMs, directional Message Requests (outgoing vs. incoming Accept/Delete), Community groups, 24h inbox notes strip, and live updates.
- **Explore & Settings (`/explore`, `/settings`):** Debounced people & frame discovery with persistent search history, plus enforced account privacy, watermark, drift, and DM alert settings.

## Tech Stack

- **Frontend:** Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS v4, Lucide Icons, HTML5 Canvas
- **Backend & Database:** Next.js Route Handlers, built-in `node:sqlite` (WAL mode, foreign keys, transactions, indexes), streaming media vault with magic-byte verification and HTTP `206` Range support

## Run Locally

Requires **Node.js 22.5+**.

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

### Demo Accounts (Seeded on First Run)
- `julian@meridian.app` / `meridian123`
- `elena@meridian.app` / `meridian123`
- `sora@meridian.app` / `meridian123`
