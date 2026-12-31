import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSessionUser, isCrossOriginWrite } from "@/services/database-auth/auth";
import {
  createNotification,
  getDb,
  isBlockedBetween,
  runInTransaction,
} from "@/services/database-auth/local-db";
import { checkRateLimit } from "@/services/database-auth/rate-limit";
import { sanitizeText } from "@/shared/utils/security";

interface ChannelRow {
  id: string;
  kind: string;
  name: string;
  subtitle: string;
  members: number;
  pinned_message: string;
  request_status: string;
  requester_id: string;
  peer_a_id: string;
  peer_b_id: string;
}

const MAX_MESSAGES_PER_CHANNEL = 100;

function isMutualFollow(db: ReturnType<typeof getDb>, userA: string, userB: string): boolean {
  if (!userA || !userB || userA === userB) return false;
  const ab = Boolean(
    db.prepare("SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?").get(userA, userB)
  );
  if (!ab) return false;
  return Boolean(
    db.prepare("SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?").get(userB, userA)
  );
}

function isChannelParticipant(
  db: ReturnType<typeof getDb>,
  ch: ChannelRow,
  userId: string
): boolean {
  if (ch.kind === "community") {
    return Boolean(
      db
        .prepare("SELECT 1 FROM channel_members WHERE channel_id = ? AND user_id = ?")
        .get(ch.id, userId)
    );
  }
  return ch.peer_a_id === userId || ch.peer_b_id === userId;
}

function checkDmPolicy(
  db: ReturnType<typeof getDb>,
  senderId: string,
  peerId: string,
  peerHandle: string
): { allowed: true } | { allowed: false; message: string } {
  const peerSettings = db
    .prepare(
      "SELECT COALESCE(allow_messages, 'everyone') AS allow_messages FROM user_settings WHERE user_id = ?"
    )
    .get(peerId) as { allow_messages: string } | undefined;
  const dmPolicy = peerSettings?.allow_messages ?? "everyone";

  if (dmPolicy === "mutuals" && !isMutualFollow(db, senderId, peerId)) {
    return {
      allowed: false,
      message: `${peerHandle} only accepts messages from mutual followers.`,
    };
  }
  if (dmPolicy === "followers") {
    const iFollowPeer = Boolean(
      db
        .prepare("SELECT 1 FROM follows WHERE follower_id = ? AND following_id = ?")
        .get(senderId, peerId)
    );
    if (!iFollowPeer) {
      return {
        allowed: false,
        message: `Follow ${peerHandle} first to send a message.`,
      };
    }
  }
  return { allowed: true };
}

function getOrCreateDmChannel(
  db: ReturnType<typeof getDb>,
  senderId: string,
  peer: { id: string; name: string; handle: string },
  now: number
): string {
  const existing = db
    .prepare(
      `SELECT id FROM channels
       WHERE kind = 'dm' AND ((peer_a_id = ? AND peer_b_id = ?) OR (peer_a_id = ? AND peer_b_id = ?))
       LIMIT 1`
    )
    .get(senderId, peer.id, peer.id, senderId) as { id: string } | undefined;

  if (existing) return existing.id;

  const isMutual = isMutualFollow(db, senderId, peer.id);
  const id = `dm-${crypto.randomUUID()}`;
  runInTransaction(db, () => {
    db.prepare(
      `INSERT INTO channels (id, kind, name, subtitle, members, pinned_message, request_status, requester_id, peer_a_id, peer_b_id)
       VALUES (?, 'dm', ?, ?, 2, '', ?, ?, ?, ?)`
    ).run(
      id,
      peer.name,
      peer.handle,
      isMutual ? "accepted" : "pending",
      isMutual ? "" : senderId,
      senderId,
      peer.id
    );
    db.prepare(
      "INSERT OR IGNORE INTO channel_members (channel_id, user_id, joined_at) VALUES (?, ?, ?)"
    ).run(id, senderId, now);
    db.prepare(
      "INSERT OR IGNORE INTO channel_members (channel_id, user_id, joined_at) VALUES (?, ?, ?)"
    ).run(id, peer.id, now);
  });

  return id;
}

export async function GET() {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false, channels: [] }, { status: 401 });
  }

  const db = getDb();
  const myId = session.id;

  const candidateChannels = db
    .prepare(
      `SELECT * FROM channels
       WHERE (kind = 'community' AND EXISTS (
         SELECT 1 FROM channel_members cm WHERE cm.channel_id = channels.id AND cm.user_id = ?
       ))
       OR (kind = 'dm' AND (peer_a_id = ? OR peer_b_id = ?))
       ORDER BY CASE WHEN kind = 'dm' THEN 0 ELSE 1 END, rowid DESC
       LIMIT 80`
    )
    .all(myId, myId, myId) as unknown as ChannelRow[];

  if (candidateChannels.length === 0) {
    return NextResponse.json({ ok: true, channels: [] });
  }

  const channelIds = candidateChannels.map((c) => c.id);
  const placeholders = channelIds.map(() => "?").join(",");

  // Bound per-channel payload using SQLite window function so 1,000-user channels never OOM
  const messages = db
    .prepare(
      `SELECT id, channel_id, sender, text, createdAt
       FROM (
         SELECT id,
                channel_id,
                sender_name AS sender,
                body AS text,
                created_at AS createdAt,
                ROW_NUMBER() OVER (PARTITION BY channel_id ORDER BY created_at DESC) AS rn
         FROM messages
         WHERE channel_id IN (${placeholders})
       )
       WHERE rn <= ?
       ORDER BY createdAt ASC`
    )
    .all(...channelIds, MAX_MESSAGES_PER_CHANNEL) as Array<{
    id: string;
    channel_id: string;
    sender: string;
    text: string;
    createdAt: number;
  }>;

  const msgsByChannel = new Map<
    string,
    Array<{ id: string; sender: string; text: string; createdAt: number; time: string }>
  >();
  for (const m of messages) {
    const list = msgsByChannel.get(m.channel_id) ?? [];
    list.push({
      id: m.id,
      sender: m.sender,
      text: m.text,
      createdAt: m.createdAt,
      time: new Date(m.createdAt).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
    });
    msgsByChannel.set(m.channel_id, list);
  }

  const peerStmt = db.prepare(
    "SELECT id, name, handle, avatar_url AS avatarUrl FROM users WHERE id = ?"
  );
  const countMembersStmt = db.prepare(
    "SELECT COUNT(*) as c FROM channel_members WHERE channel_id = ?"
  );

  const formatted: Array<Record<string, unknown>> = [];

  for (const ch of candidateChannels) {
    const id = String(ch.id);
    const kind = ch.kind === "dm" ? "dm" : "community";
    const chMsgs = msgsByChannel.get(id) ?? [];

    if (kind === "community") {
      const memberCount = (countMembersStmt.get(id) as { c: number }).c;
      formatted.push({
        id,
        kind,
        name: ch.name,
        subtitle: ch.subtitle ?? "",
        members: memberCount,
        pinnedMessage: ch.pinned_message ?? "",
        isOwner: ch.requester_id === myId,
        peerAvatarUrl: null,
        peerHandle: null,
        peerUserId: null,
        isMutual: false,
        isIncomingRequest: false,
        isOutgoingRequest: false,
        searchableInInbox: true,
        messages: chMsgs,
      });
      continue;
    }

    const peerId = ch.peer_a_id === myId ? ch.peer_b_id : ch.peer_a_id;
    if (peerId && isBlockedBetween(db, myId, peerId)) {
      continue;
    }

    const peer = peerId
      ? (peerStmt.get(peerId) as
          | { id: string; name: string; handle: string; avatarUrl: string }
          | undefined)
      : undefined;

    if (!peer) continue;

    const isMutual = isMutualFollow(db, myId, peer.id);
    const hasHistory = chMsgs.length > 0;
    const isAccepted = ch.request_status === "accepted" || isMutual;
    const requesterId = ch.requester_id ?? "";
    const isOutgoingRequest = !isAccepted && requesterId === myId;
    const isIncomingRequest = !isAccepted && requesterId !== "" && requesterId !== myId;
    const isDraftRequest = !isAccepted && !requesterId;

    formatted.push({
      id,
      kind,
      name: peer.name,
      subtitle: peer.handle,
      members: 2,
      pinnedMessage: ch.pinned_message ?? "",
      isOwner: true,
      peerAvatarUrl: peer.avatarUrl,
      peerHandle: peer.handle,
      peerUserId: peer.id,
      isMutual,
      isIncomingRequest,
      isOutgoingRequest: isOutgoingRequest || isDraftRequest,
      searchableInInbox: isMutual || hasHistory,
      messages: chMsgs,
    });
  }

  return NextResponse.json({ ok: true, channels: formatted });
}

export async function POST(request: Request) {
  if (isCrossOriginWrite(request)) {
    return NextResponse.json({ ok: false }, { status: 403 });
  }
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false, message: "Sign in to send messages." }, { status: 401 });
  }

  const rl = checkRateLimit(request, "messages_write", 60, 60 * 1000, session.id);
  if (!rl.allowed) {
    return NextResponse.json(
      { ok: false, message: "Sending messages too quickly. Please wait a moment." },
      { status: 429 }
    );
  }

  const db = getDb();

  try {
    const body = (await request.json()) as {
      action?:
        | "message"
        | "shareToUser"
        | "createChannel"
        | "acceptRequest"
        | "deleteChannel"
        | "addMemberToCommunity"
        | "updatePinnedMessage";
      channelId?: string;
      text?: string;
      kind?: "dm" | "community";
      name?: string;
      subtitle?: string;
      targetUserId?: string;
      pinnedMessage?: string;
    };

    if (body.action === "acceptRequest" && body.channelId) {
      const ch = db
        .prepare("SELECT * FROM channels WHERE id = ?")
        .get(body.channelId) as unknown as ChannelRow | undefined;
      if (!ch || ch.kind !== "dm") {
        return NextResponse.json({ ok: false, message: "Request not found." }, { status: 404 });
      }

      const isParticipant = ch.peer_a_id === session.id || ch.peer_b_id === session.id;
      if (!isParticipant || ch.requester_id === session.id) {
        return NextResponse.json(
          { ok: false, message: "Only the recipient can accept this message request." },
          { status: 403 }
        );
      }

      db.prepare("UPDATE channels SET request_status = 'accepted' WHERE id = ?").run(
        body.channelId
      );
      return NextResponse.json({ ok: true, accepted: true });
    }

    if (body.action === "deleteChannel" && body.channelId) {
      const ch = db
        .prepare("SELECT * FROM channels WHERE id = ?")
        .get(body.channelId) as unknown as ChannelRow | undefined;
      if (!ch) return NextResponse.json({ ok: false }, { status: 404 });

      if (!isChannelParticipant(db, ch, session.id)) {
        return NextResponse.json(
          { ok: false, message: "Forbidden: you are not a participant in this conversation." },
          { status: 403 }
        );
      }

      if (ch.kind === "community") {
        const memberCount = (
          db
            .prepare("SELECT COUNT(*) as c FROM channel_members WHERE channel_id = ?")
            .get(ch.id) as { c: number }
        ).c;

        if (ch.requester_id && ch.requester_id !== session.id && memberCount > 1) {
          db.prepare("DELETE FROM channel_members WHERE channel_id = ? AND user_id = ?").run(
            ch.id,
            session.id
          );
          db.prepare("UPDATE channels SET members = ? WHERE id = ?").run(
            Math.max(1, memberCount - 1),
            ch.id
          );
          return NextResponse.json({ ok: true, left: true });
        }
      }

      runInTransaction(db, () => {
        db.prepare("DELETE FROM messages WHERE channel_id = ?").run(ch.id);
        db.prepare("DELETE FROM channel_members WHERE channel_id = ?").run(ch.id);
        db.prepare("DELETE FROM channels WHERE id = ?").run(ch.id);
      });
      return NextResponse.json({ ok: true, deleted: true });
    }

    if (body.action === "addMemberToCommunity" && body.channelId && body.targetUserId) {
      const ch = db
        .prepare("SELECT * FROM channels WHERE id = ?")
        .get(body.channelId) as unknown as ChannelRow | undefined;
      if (!ch || ch.kind !== "community") {
        return NextResponse.json({ ok: false, message: "Community not found." }, { status: 404 });
      }
      if (!isChannelParticipant(db, ch, session.id)) {
        return NextResponse.json(
          { ok: false, message: "Only community members can add people." },
          { status: 403 }
        );
      }
      if (isBlockedBetween(db, session.id, body.targetUserId)) {
        return NextResponse.json(
          { ok: false, message: "Cannot add this account to the community." },
          { status: 403 }
        );
      }

      const targetUser = db
        .prepare("SELECT id, handle FROM users WHERE id = ?")
        .get(body.targetUserId) as { id: string; handle: string } | undefined;
      if (!targetUser) {
        return NextResponse.json({ ok: false, message: "User not found." }, { status: 404 });
      }

      const policy = checkDmPolicy(db, session.id, targetUser.id, targetUser.handle);
      if (!policy.allowed) {
        return NextResponse.json({ ok: false, message: policy.message }, { status: 403 });
      }

      const alreadyMember = db
        .prepare("SELECT 1 FROM channel_members WHERE channel_id = ? AND user_id = ?")
        .get(body.channelId, body.targetUserId);

      if (!alreadyMember) {
        db.prepare(
          "INSERT INTO channel_members (channel_id, user_id, joined_at) VALUES (?, ?, ?)"
        ).run(body.channelId, body.targetUserId, Date.now());
        const count = (
          db
            .prepare("SELECT COUNT(*) as c FROM channel_members WHERE channel_id = ?")
            .get(body.channelId) as { c: number }
        ).c;
        db.prepare("UPDATE channels SET members = ? WHERE id = ?").run(count, body.channelId);

        createNotification(
          db,
          body.targetUserId,
          session.id,
          session.handle,
          "messages",
          `added you to community "${ch.name}".`,
          `/messaging-community?channel=${encodeURIComponent(body.channelId)}`
        );
      }
      return NextResponse.json({ ok: true, added: true });
    }

    if (body.action === "updatePinnedMessage" && body.channelId) {
      const ch = db
        .prepare("SELECT * FROM channels WHERE id = ?")
        .get(body.channelId) as unknown as ChannelRow | undefined;
      if (!ch || !isChannelParticipant(db, ch, session.id)) {
        return NextResponse.json({ ok: false }, { status: 403 });
      }
      const pinned = sanitizeText(body.pinnedMessage ?? "", 160);
      db.prepare("UPDATE channels SET pinned_message = ? WHERE id = ?").run(
        pinned,
        body.channelId
      );
      return NextResponse.json({ ok: true, pinnedMessage: pinned });
    }

    // One-click Share to any followed/searched person (auto-creates DM channel if needed)
    if (body.action === "shareToUser" && body.targetUserId) {
      const text = sanitizeText(body.text ?? "", 800);
      if (!text) {
        return NextResponse.json({ ok: false, message: "Nothing to share." }, { status: 400 });
      }
      if (body.targetUserId === session.id) {
        return NextResponse.json(
          { ok: false, message: "Choose another person to share with." },
          { status: 400 }
        );
      }
      if (isBlockedBetween(db, session.id, body.targetUserId)) {
        return NextResponse.json(
          { ok: false, message: "Cannot share with this account." },
          { status: 403 }
        );
      }
      const peer = db
        .prepare("SELECT id, name, handle FROM users WHERE id = ?")
        .get(body.targetUserId) as { id: string; name: string; handle: string } | undefined;
      if (!peer) {
        return NextResponse.json({ ok: false, message: "User not found." }, { status: 404 });
      }

      const policy = checkDmPolicy(db, session.id, peer.id, peer.handle);
      if (!policy.allowed) {
        return NextResponse.json({ ok: false, message: policy.message }, { status: 403 });
      }

      const now = Date.now();
      const channelId = getOrCreateDmChannel(db, session.id, peer, now);
      const msgId = `m-${crypto.randomUUID()}`;
      db.prepare(
        "INSERT INTO messages (id, channel_id, sender_name, body, created_at) VALUES (?, ?, ?, ?, ?)"
      ).run(msgId, channelId, session.handle, text, now);

      const mutual = isMutualFollow(db, session.id, peer.id);
      const chRow = db
        .prepare("SELECT request_status, requester_id FROM channels WHERE id = ?")
        .get(channelId) as { request_status: string; requester_id: string } | undefined;
      const isAccepted = chRow?.request_status === "accepted" || mutual;

      if (!isAccepted && chRow && chRow.requester_id && chRow.requester_id !== session.id) {
        db.prepare("UPDATE channels SET request_status = 'accepted' WHERE id = ?").run(channelId);
      }

      createNotification(
        db,
        peer.id,
        session.id,
        session.handle,
        "messages",
        isAccepted
          ? `shared with you: ${text.slice(0, 44)}`
          : `sent you a message request: ${text.slice(0, 44)}`,
        `/messaging-community?channel=${encodeURIComponent(channelId)}`
      );

      return NextResponse.json({ ok: true, channelId, messageId: msgId });
    }

    if (body.action === "createChannel") {
      const name = sanitizeText(body.name ?? "", 40);
      const subtitle = sanitizeText(body.subtitle ?? "", 60);
      if (!name && !body.targetUserId) {
        return NextResponse.json({ ok: false, message: "Name required." }, { status: 400 });
      }
      const kind = body.kind === "dm" ? "dm" : "community";
      const now = Date.now();

      if (kind === "dm") {
        const handleLookup = subtitle.startsWith("@")
          ? subtitle
          : name.startsWith("@")
          ? name
          : "";
        const peer = body.targetUserId
          ? (db
              .prepare("SELECT id, name, handle FROM users WHERE id = ?")
              .get(body.targetUserId) as
              | { id: string; name: string; handle: string }
              | undefined)
          : handleLookup
          ? (db
              .prepare("SELECT id, name, handle FROM users WHERE lower(handle) = lower(?) LIMIT 1")
              .get(handleLookup) as
              | { id: string; name: string; handle: string }
              | undefined)
          : (db
              .prepare(
                "SELECT id, name, handle FROM users WHERE lower(handle) = lower(?) OR lower(name) = lower(?) LIMIT 1"
              )
              .get(`@${name}`, name) as
              | { id: string; name: string; handle: string }
              | undefined);

        if (!peer) {
          return NextResponse.json({ ok: false, message: "User not found." }, { status: 404 });
        }
        if (peer.id === session.id) {
          return NextResponse.json(
            { ok: false, message: "Choose another creator to start a direct message." },
            { status: 400 }
          );
        }
        if (isBlockedBetween(db, session.id, peer.id)) {
          return NextResponse.json(
            { ok: false, message: "Cannot start a conversation with this account." },
            { status: 403 }
          );
        }

        const policy = checkDmPolicy(db, session.id, peer.id, peer.handle);
        if (!policy.allowed) {
          return NextResponse.json({ ok: false, message: policy.message }, { status: 403 });
        }

        const id = getOrCreateDmChannel(db, session.id, peer, now);
        return NextResponse.json({ ok: true, id });
      }

      const id = `community-${crypto.randomUUID()}`;
      runInTransaction(db, () => {
        db.prepare(
          `INSERT INTO channels (id, kind, name, subtitle, members, pinned_message, request_status, requester_id, peer_a_id, peer_b_id)
           VALUES (?, 'community', ?, ?, 1, '', 'accepted', ?, '', '')`
        ).run(id, name, subtitle || "Community channel", session.id);
        db.prepare(
          "INSERT OR IGNORE INTO channel_members (channel_id, user_id, joined_at) VALUES (?, ?, ?)"
        ).run(id, session.id, now);
      });
      return NextResponse.json({ ok: true, id });
    }

    const text = sanitizeText(body.text ?? "", 800);
    if (!body.channelId || !text) {
      return NextResponse.json({ ok: false }, { status: 400 });
    }

    const ch = db
      .prepare("SELECT * FROM channels WHERE id = ?")
      .get(body.channelId) as unknown as ChannelRow | undefined;
    if (!ch) {
      return NextResponse.json({ ok: false, message: "Conversation not found." }, { status: 404 });
    }
    if (!isChannelParticipant(db, ch, session.id)) {
      return NextResponse.json(
        { ok: false, message: "Forbidden: you are not a member of this conversation." },
        { status: 403 }
      );
    }
    if (ch.kind === "dm") {
      const otherPeer = ch.peer_a_id === session.id ? ch.peer_b_id : ch.peer_a_id;
      if (otherPeer && isBlockedBetween(db, session.id, otherPeer)) {
        return NextResponse.json(
          { ok: false, message: "You cannot message a blocked account." },
          { status: 403 }
        );
      }
    }

    const id = `m-${crypto.randomUUID()}`;
    const now = Date.now();
    db.prepare(
      "INSERT INTO messages (id, channel_id, sender_name, body, created_at) VALUES (?, ?, ?, ?, ?)"
    ).run(id, body.channelId, session.handle, text, now);

    if (ch.kind === "dm") {
      const recipientId = ch.peer_a_id === session.id ? ch.peer_b_id : ch.peer_a_id;
      const mutual = recipientId ? isMutualFollow(db, session.id, recipientId) : false;
      let isAccepted = ch.request_status === "accepted" || mutual;

      if (!isAccepted) {
        if (!ch.requester_id) {
          db.prepare(
            "UPDATE channels SET requester_id = ?, request_status = 'pending' WHERE id = ?"
          ).run(session.id, body.channelId);
        } else if (ch.requester_id !== session.id) {
          db.prepare("UPDATE channels SET request_status = 'accepted' WHERE id = ?").run(
            body.channelId
          );
          isAccepted = true;
        }
      }

      if (recipientId) {
        createNotification(
          db,
          recipientId,
          session.id,
          session.handle,
          "messages",
          isAccepted
            ? `sent you a message: ${text.slice(0, 40)}`
            : `sent you a message request: ${text.slice(0, 40)}`,
          `/messaging-community?channel=${encodeURIComponent(body.channelId)}`
        );
      }
    }

    return NextResponse.json({
      ok: true,
      message: {
        id,
        sender: session.handle,
        text,
        createdAt: now,
        time: new Date(now).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      },
    });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
