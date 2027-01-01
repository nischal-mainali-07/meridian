import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSessionUser, isCrossOriginWrite } from "@/services/database-auth/auth";
import {
  createNotification,
  getDb,
  isBlockedBetween,
  type AppDb,
  type DbExecutor,
} from "@/services/database-auth/local-db";
import { checkRateLimit } from "@/services/database-auth/rate-limit";
import { sanitizeText } from "@/shared/utils/security";

interface ChannelRow {
  id: string;
  kind: string;
  name: string;
  subtitle: string;
  members: number;
  live_members?: number;
  pinned_message: string;
  request_status: string;
  requester_id: string;
  peer_a_id: string;
  peer_b_id: string;
}

const MAX_MESSAGES_PER_CHANNEL = 100;

async function isMutualFollow(
  db: DbExecutor,
  userA: string,
  userB: string
): Promise<boolean> {
  if (!userA || !userB || userA === userB) return false;
  const [ab, ba] = await Promise.all([
    db.get(
      "SELECT 1 AS hit FROM follows WHERE follower_id = ? AND following_id = ?",
      userA,
      userB
    ),
    db.get(
      "SELECT 1 AS hit FROM follows WHERE follower_id = ? AND following_id = ?",
      userB,
      userA
    ),
  ]);
  return Boolean(ab && ba);
}

async function isChannelParticipant(
  db: DbExecutor,
  ch: ChannelRow,
  userId: string
): Promise<boolean> {
  if (ch.kind === "community") {
    return Boolean(
      await db.get(
        "SELECT 1 AS hit FROM channel_members WHERE channel_id = ? AND user_id = ?",
        ch.id,
        userId
      )
    );
  }
  return ch.peer_a_id === userId || ch.peer_b_id === userId;
}

async function checkDmPolicy(
  db: DbExecutor,
  senderId: string,
  peerId: string,
  peerHandle: string
): Promise<{ allowed: true } | { allowed: false; message: string }> {
  const peerSettings = await db.get<{ allow_messages: string }>(
    "SELECT COALESCE(allow_messages, 'everyone') AS allow_messages FROM user_settings WHERE user_id = ?",
    peerId
  );
  const dmPolicy = peerSettings?.allow_messages ?? "everyone";

  if (dmPolicy === "mutuals" && !(await isMutualFollow(db, senderId, peerId))) {
    return {
      allowed: false,
      message: `${peerHandle} only accepts messages from mutual followers.`,
    };
  }
  if (dmPolicy === "followers") {
    const iFollowPeer = Boolean(
      await db.get(
        "SELECT 1 AS hit FROM follows WHERE follower_id = ? AND following_id = ?",
        senderId,
        peerId
      )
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

async function getOrCreateDmChannel(
  db: AppDb,
  senderId: string,
  peer: { id: string; name: string; handle: string },
  now: number
): Promise<string> {
  const existing = await db.get<{ id: string }>(
    `SELECT id FROM channels
     WHERE kind = 'dm' AND ((peer_a_id = ? AND peer_b_id = ?) OR (peer_a_id = ? AND peer_b_id = ?))
     LIMIT 1`,
    senderId,
    peer.id,
    peer.id,
    senderId
  );

  if (existing) return existing.id;

  const isMutual = await isMutualFollow(db, senderId, peer.id);
  const id = `dm-${crypto.randomUUID()}`;
  await db.batch([
    {
      sql: `INSERT INTO channels (id, kind, name, subtitle, members, pinned_message, request_status, requester_id, peer_a_id, peer_b_id)
            VALUES (?, 'dm', ?, ?, 2, '', ?, ?, ?, ?)`,
      args: [
        id,
        peer.name,
        peer.handle,
        isMutual ? "accepted" : "pending",
        isMutual ? "" : senderId,
        senderId,
        peer.id,
      ],
    },
    {
      sql: "INSERT OR IGNORE INTO channel_members (channel_id, user_id, joined_at) VALUES (?, ?, ?)",
      args: [id, senderId, now],
    },
    {
      sql: "INSERT OR IGNORE INTO channel_members (channel_id, user_id, joined_at) VALUES (?, ?, ?)",
      args: [id, peer.id, now],
    },
  ]);

  return id;
}

export async function GET() {
  const session = await getSessionUser();
  if (!session) {
    return NextResponse.json({ ok: false, channels: [] }, { status: 401 });
  }

  const db = await getDb();
  const myId = session.id;

  const candidateChannels = await db.all<ChannelRow>(
    `SELECT channels.*,
            (SELECT COUNT(*) FROM channel_members cm WHERE cm.channel_id = channels.id) AS live_members
     FROM channels
     WHERE (kind = 'community' AND EXISTS (
       SELECT 1 FROM channel_members cm WHERE cm.channel_id = channels.id AND cm.user_id = ?
     ))
     OR (kind = 'dm' AND (peer_a_id = ? OR peer_b_id = ?))
     ORDER BY CASE WHEN kind = 'dm' THEN 0 ELSE 1 END, rowid DESC
     LIMIT 80`,
    myId,
    myId,
    myId
  );

  if (candidateChannels.length === 0) {
    return NextResponse.json({ ok: true, channels: [] });
  }

  const channelIds = candidateChannels.map((c) => c.id);
  const channelPlaceholders = channelIds.map(() => "?").join(",");

  const peerIdSet = new Set<string>();
  for (const ch of candidateChannels) {
    if (ch.kind === "dm") {
      const pid = ch.peer_a_id === myId ? ch.peer_b_id : ch.peer_a_id;
      if (pid) peerIdSet.add(pid);
    }
  }
  const peerIds = Array.from(peerIdSet);
  const peerPlaceholders = peerIds.map(() => "?").join(",");

  const [messages, peers, blockedRows, mutualRows] = await Promise.all([
    db.all<{
      id: string;
      channel_id: string;
      sender: string;
      text: string;
      createdAt: number;
    }>(
      `SELECT id, channel_id, sender, text, createdAt
       FROM (
         SELECT id,
                channel_id,
                sender_name AS sender,
                body AS text,
                created_at AS createdAt,
                ROW_NUMBER() OVER (PARTITION BY channel_id ORDER BY created_at DESC) AS rn
         FROM messages
         WHERE channel_id IN (${channelPlaceholders})
       )
       WHERE rn <= ?
       ORDER BY createdAt ASC`,
      ...channelIds,
      MAX_MESSAGES_PER_CHANNEL
    ),
    peerIds.length > 0
      ? db.all<{ id: string; name: string; handle: string; avatarUrl: string }>(
          `SELECT id, name, handle, avatar_url AS avatarUrl FROM users WHERE id IN (${peerPlaceholders})`,
          ...peerIds
        )
      : Promise.resolve([]),
    peerIds.length > 0
      ? db.all<{ blocker_id: string; blocked_id: string }>(
          `SELECT blocker_id, blocked_id FROM blocked_users
           WHERE (blocker_id = ? AND blocked_id IN (${peerPlaceholders}))
              OR (blocked_id = ? AND blocker_id IN (${peerPlaceholders}))`,
          myId,
          ...peerIds,
          myId,
          ...peerIds
        )
      : Promise.resolve([]),
    peerIds.length > 0
      ? db.all<{ peer_id: string }>(
          `SELECT f1.following_id AS peer_id
           FROM follows f1
           JOIN follows f2 ON f2.follower_id = f1.following_id AND f2.following_id = f1.follower_id
           WHERE f1.follower_id = ? AND f1.following_id IN (${peerPlaceholders})`,
          myId,
          ...peerIds
        )
      : Promise.resolve([]),
  ]);

  const msgsByChannel = new Map<
    string,
    Array<{ id: string; sender: string; text: string; createdAt: number; time: string }>
  >();
  for (const m of messages) {
    const list = msgsByChannel.get(m.channel_id) ?? [];
    const ts = Number(m.createdAt);
    list.push({
      id: m.id,
      sender: m.sender,
      text: m.text,
      createdAt: ts,
      time: new Date(ts).toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      }),
    });
    msgsByChannel.set(m.channel_id, list);
  }

  const peerById = new Map(peers.map((p) => [p.id, p]));
  const blockedPeerIds = new Set<string>();
  for (const b of blockedRows) {
    blockedPeerIds.add(b.blocker_id === myId ? b.blocked_id : b.blocker_id);
  }
  const mutualPeerIds = new Set(mutualRows.map((r) => r.peer_id));

  const formatted: Array<Record<string, unknown>> = [];

  for (const ch of candidateChannels) {
    const id = String(ch.id);
    const kind = ch.kind === "dm" ? "dm" : "community";
    const chMsgs = msgsByChannel.get(id) ?? [];

    if (kind === "community") {
      formatted.push({
        id,
        kind,
        name: ch.name,
        subtitle: ch.subtitle ?? "",
        members: Number(ch.live_members ?? ch.members ?? 1),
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
    if (peerId && blockedPeerIds.has(peerId)) {
      continue;
    }

    const peer = peerId ? peerById.get(peerId) : undefined;
    if (!peer) continue;

    const isMutual = mutualPeerIds.has(peer.id);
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

  const db = await getDb();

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
      const ch = await db.get<ChannelRow>(
        "SELECT * FROM channels WHERE id = ?",
        body.channelId
      );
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

      await db.run(
        "UPDATE channels SET request_status = 'accepted' WHERE id = ?",
        body.channelId
      );
      return NextResponse.json({ ok: true, accepted: true });
    }

    if (body.action === "deleteChannel" && body.channelId) {
      const ch = await db.get<ChannelRow>(
        "SELECT * FROM channels WHERE id = ?",
        body.channelId
      );
      if (!ch) return NextResponse.json({ ok: false }, { status: 404 });

      if (!(await isChannelParticipant(db, ch, session.id))) {
        return NextResponse.json(
          { ok: false, message: "Forbidden: you are not a participant in this conversation." },
          { status: 403 }
        );
      }

      if (ch.kind === "community") {
        const countRow = await db.get<{ c: number }>(
          "SELECT COUNT(*) AS c FROM channel_members WHERE channel_id = ?",
          ch.id
        );
        const memberCount = Number(countRow?.c ?? 0);

        if (ch.requester_id && ch.requester_id !== session.id && memberCount > 1) {
          await db.batch([
            {
              sql: "DELETE FROM channel_members WHERE channel_id = ? AND user_id = ?",
              args: [ch.id, session.id],
            },
            {
              sql: "UPDATE channels SET members = ? WHERE id = ?",
              args: [Math.max(1, memberCount - 1), ch.id],
            },
          ]);
          return NextResponse.json({ ok: true, left: true });
        }
      }

      await db.batch([
        { sql: "DELETE FROM messages WHERE channel_id = ?", args: [ch.id] },
        { sql: "DELETE FROM channel_members WHERE channel_id = ?", args: [ch.id] },
        { sql: "DELETE FROM channels WHERE id = ?", args: [ch.id] },
      ]);
      return NextResponse.json({ ok: true, deleted: true });
    }

    if (body.action === "addMemberToCommunity" && body.channelId && body.targetUserId) {
      const ch = await db.get<ChannelRow>(
        "SELECT * FROM channels WHERE id = ?",
        body.channelId
      );
      if (!ch || ch.kind !== "community") {
        return NextResponse.json({ ok: false, message: "Community not found." }, { status: 404 });
      }
      if (!(await isChannelParticipant(db, ch, session.id))) {
        return NextResponse.json(
          { ok: false, message: "Only community members can add people." },
          { status: 403 }
        );
      }
      if (await isBlockedBetween(db, session.id, body.targetUserId)) {
        return NextResponse.json(
          { ok: false, message: "Cannot add this account to the community." },
          { status: 403 }
        );
      }

      const targetUser = await db.get<{ id: string; handle: string }>(
        "SELECT id, handle FROM users WHERE id = ?",
        body.targetUserId
      );
      if (!targetUser) {
        return NextResponse.json({ ok: false, message: "User not found." }, { status: 404 });
      }

      const policy = await checkDmPolicy(db, session.id, targetUser.id, targetUser.handle);
      if (!policy.allowed) {
        return NextResponse.json({ ok: false, message: policy.message }, { status: 403 });
      }

      const alreadyMember = await db.get(
        "SELECT 1 AS hit FROM channel_members WHERE channel_id = ? AND user_id = ?",
        body.channelId,
        body.targetUserId
      );

      if (!alreadyMember) {
        await db.run(
          "INSERT INTO channel_members (channel_id, user_id, joined_at) VALUES (?, ?, ?)",
          body.channelId,
          body.targetUserId,
          Date.now()
        );
        const countRow = await db.get<{ c: number }>(
          "SELECT COUNT(*) AS c FROM channel_members WHERE channel_id = ?",
          body.channelId
        );
        await db.run(
          "UPDATE channels SET members = ? WHERE id = ?",
          Number(countRow?.c ?? 1),
          body.channelId
        );

        await createNotification(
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
      const ch = await db.get<ChannelRow>(
        "SELECT * FROM channels WHERE id = ?",
        body.channelId
      );
      if (!ch || !(await isChannelParticipant(db, ch, session.id))) {
        return NextResponse.json({ ok: false }, { status: 403 });
      }
      const pinned = sanitizeText(body.pinnedMessage ?? "", 160);
      await db.run(
        "UPDATE channels SET pinned_message = ? WHERE id = ?",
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
      if (await isBlockedBetween(db, session.id, body.targetUserId)) {
        return NextResponse.json(
          { ok: false, message: "Cannot share with this account." },
          { status: 403 }
        );
      }
      const peer = await db.get<{ id: string; name: string; handle: string }>(
        "SELECT id, name, handle FROM users WHERE id = ?",
        body.targetUserId
      );
      if (!peer) {
        return NextResponse.json({ ok: false, message: "User not found." }, { status: 404 });
      }

      const policy = await checkDmPolicy(db, session.id, peer.id, peer.handle);
      if (!policy.allowed) {
        return NextResponse.json({ ok: false, message: policy.message }, { status: 403 });
      }

      const now = Date.now();
      const channelId = await getOrCreateDmChannel(db, session.id, peer, now);
      const msgId = `m-${crypto.randomUUID()}`;
      await db.run(
        "INSERT INTO messages (id, channel_id, sender_name, body, created_at) VALUES (?, ?, ?, ?, ?)",
        msgId,
        channelId,
        session.handle,
        text,
        now
      );

      const [mutual, chRow] = await Promise.all([
        isMutualFollow(db, session.id, peer.id),
        db.get<{ request_status: string; requester_id: string }>(
          "SELECT request_status, requester_id FROM channels WHERE id = ?",
          channelId
        ),
      ]);
      const isAccepted = chRow?.request_status === "accepted" || mutual;

      if (!isAccepted && chRow && chRow.requester_id && chRow.requester_id !== session.id) {
        await db.run(
          "UPDATE channels SET request_status = 'accepted' WHERE id = ?",
          channelId
        );
      }

      await createNotification(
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
          ? await db.get<{ id: string; name: string; handle: string }>(
              "SELECT id, name, handle FROM users WHERE id = ?",
              body.targetUserId
            )
          : handleLookup
          ? await db.get<{ id: string; name: string; handle: string }>(
              "SELECT id, name, handle FROM users WHERE lower(handle) = lower(?) LIMIT 1",
              handleLookup
            )
          : await db.get<{ id: string; name: string; handle: string }>(
              "SELECT id, name, handle FROM users WHERE lower(handle) = lower(?) OR lower(name) = lower(?) LIMIT 1",
              `@${name}`,
              name
            );

        if (!peer) {
          return NextResponse.json({ ok: false, message: "User not found." }, { status: 404 });
        }
        if (peer.id === session.id) {
          return NextResponse.json(
            { ok: false, message: "Choose another creator to start a direct message." },
            { status: 400 }
          );
        }
        if (await isBlockedBetween(db, session.id, peer.id)) {
          return NextResponse.json(
            { ok: false, message: "Cannot start a conversation with this account." },
            { status: 403 }
          );
        }

        const policy = await checkDmPolicy(db, session.id, peer.id, peer.handle);
        if (!policy.allowed) {
          return NextResponse.json({ ok: false, message: policy.message }, { status: 403 });
        }

        const id = await getOrCreateDmChannel(db, session.id, peer, now);
        return NextResponse.json({ ok: true, id });
      }

      const id = `community-${crypto.randomUUID()}`;
      await db.batch([
        {
          sql: `INSERT INTO channels (id, kind, name, subtitle, members, pinned_message, request_status, requester_id, peer_a_id, peer_b_id)
                VALUES (?, 'community', ?, ?, 1, '', 'accepted', ?, '', '')`,
          args: [id, name, subtitle || "Community channel", session.id],
        },
        {
          sql: "INSERT OR IGNORE INTO channel_members (channel_id, user_id, joined_at) VALUES (?, ?, ?)",
          args: [id, session.id, now],
        },
      ]);
      return NextResponse.json({ ok: true, id });
    }

    const text = sanitizeText(body.text ?? "", 800);
    if (!body.channelId || !text) {
      return NextResponse.json({ ok: false }, { status: 400 });
    }

    const ch = await db.get<ChannelRow>(
      "SELECT * FROM channels WHERE id = ?",
      body.channelId
    );
    if (!ch) {
      return NextResponse.json({ ok: false, message: "Conversation not found." }, { status: 404 });
    }
    if (!(await isChannelParticipant(db, ch, session.id))) {
      return NextResponse.json(
        { ok: false, message: "Forbidden: you are not a member of this conversation." },
        { status: 403 }
      );
    }
    if (ch.kind === "dm") {
      const otherPeer = ch.peer_a_id === session.id ? ch.peer_b_id : ch.peer_a_id;
      if (otherPeer && (await isBlockedBetween(db, session.id, otherPeer))) {
        return NextResponse.json(
          { ok: false, message: "You cannot message a blocked account." },
          { status: 403 }
        );
      }
    }

    const id = `m-${crypto.randomUUID()}`;
    const now = Date.now();
    await db.run(
      "INSERT INTO messages (id, channel_id, sender_name, body, created_at) VALUES (?, ?, ?, ?, ?)",
      id,
      body.channelId,
      session.handle,
      text,
      now
    );

    if (ch.kind === "dm") {
      const recipientId = ch.peer_a_id === session.id ? ch.peer_b_id : ch.peer_a_id;
      const mutual = recipientId ? await isMutualFollow(db, session.id, recipientId) : false;
      let isAccepted = ch.request_status === "accepted" || mutual;

      if (!isAccepted) {
        if (!ch.requester_id) {
          await db.run(
            "UPDATE channels SET requester_id = ?, request_status = 'pending' WHERE id = ?",
            session.id,
            body.channelId
          );
        } else if (ch.requester_id !== session.id) {
          await db.run(
            "UPDATE channels SET request_status = 'accepted' WHERE id = ?",
            body.channelId
          );
          isAccepted = true;
        }
      }

      if (recipientId) {
        await createNotification(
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
