import { randomUUID } from "node:crypto";

export type UserId = string;

export type User = {
  id: UserId;
  phone: string;
  displayName: string;
  visibleNearby: boolean;
  lastSeenAt: number;
  lastLat?: number;
  lastLng?: number;
  social?: {
    instagram?: string;
    snapchat?: string;
    x?: string;
    tiktok?: string;
    linkedin?: string;
    website?: string;
  };
};

export type FriendRequest = {
  id: string;
  fromUserId: UserId;
  toUserId: UserId;
  createdAt: number;
  status: "pending" | "accepted" | "rejected";
};

export type Message = {
  id: string;
  roomId: string;
  fromUserId: UserId;
  toUserId: UserId;
  body: string;
  createdAt: number;
};

function roomIdFor(a: string, b: string) {
  return [a, b].sort().join(":");
}

function haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number) {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLon / 2);
  const a = s1 * s1 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * s2 * s2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export class InMemoryStore {
  private otpByPhone = new Map<string, { otp: string; expiresAt: number }>();
  private usersById = new Map<UserId, User>();
  private userIdByPhone = new Map<string, UserId>();
  private friendRequestsById = new Map<string, FriendRequest>();
  private messagesByRoomId = new Map<string, Message[]>();

  upsertOtp(phone: string, otp: string, ttlMs: number) {
    this.otpByPhone.set(phone, { otp, expiresAt: Date.now() + ttlMs });
  }

  verifyOtp(phone: string, otp: string): boolean {
    const v = this.otpByPhone.get(phone);
    if (!v) return false;
    if (Date.now() > v.expiresAt) return false;
    return v.otp === otp;
  }

  upsertUserByPhone(phone: string): User {
    const existingId = this.userIdByPhone.get(phone);
    if (existingId) {
      const u = this.usersById.get(existingId)!;
      u.lastSeenAt = Date.now();
      return u;
    }
    const id = randomUUID();
    const user: User = {
      id,
      phone,
      displayName: `User ${phone.slice(-4)}`,
      visibleNearby: false,
      lastSeenAt: Date.now()
    };
    this.usersById.set(id, user);
    this.userIdByPhone.set(phone, id);
    return user;
  }

  getUser(userId: string) {
    return this.usersById.get(userId);
  }

  updateProfile(
    userId: string,
    patch: Partial<Pick<User, "displayName" | "visibleNearby" | "social">> & { lastLat?: number; lastLng?: number }
  ) {
    const u = this.usersById.get(userId);
    if (!u) return null;
    if (typeof patch.displayName === "string") u.displayName = patch.displayName;
    if (typeof patch.visibleNearby === "boolean") u.visibleNearby = patch.visibleNearby;
    if (patch.social) u.social = { ...(u.social ?? {}), ...patch.social };
    if (typeof patch.lastLat === "number") u.lastLat = patch.lastLat;
    if (typeof patch.lastLng === "number") u.lastLng = patch.lastLng;
    u.lastSeenAt = Date.now();
    return u;
  }

  listNearbyUsers(userId: string, lat: number, lng: number, radiusMeters: number) {
    const me = this.usersById.get(userId);
    if (!me) return [];
    const now = Date.now();
    const recencyMs = 2 * 60 * 1000;
    const out: Array<{ user: User; distanceMeters: number; isFriend: boolean; hasPendingRequest: boolean }> = [];
    for (const u of this.usersById.values()) {
      if (u.id === userId) continue;
      if (!u.visibleNearby) continue;
      if (!u.lastLat || !u.lastLng) continue;
      if (now - u.lastSeenAt > recencyMs) continue;

      const dist = haversineMeters(lat, lng, u.lastLat, u.lastLng);
      if (dist > radiusMeters) continue;

      const isFriend = this.areFriends(userId, u.id);
      const hasPendingRequest =
        this.findPendingRequest(userId, u.id) !== null || this.findPendingRequest(u.id, userId) !== null;
      out.push({ user: u, distanceMeters: dist, isFriend, hasPendingRequest });
    }
    out.sort((a, b) => a.distanceMeters - b.distanceMeters);
    return out;
  }

  private findPendingRequest(fromUserId: string, toUserId: string) {
    for (const fr of this.friendRequestsById.values()) {
      if (fr.status !== "pending") continue;
      if (fr.fromUserId === fromUserId && fr.toUserId === toUserId) return fr;
    }
    return null;
  }

  sendFriendRequest(fromUserId: string, toUserId: string) {
    if (fromUserId === toUserId) throw new Error("Cannot friend yourself");
    const from = this.usersById.get(fromUserId);
    const to = this.usersById.get(toUserId);
    if (!from || !to) throw new Error("User not found");
    if (this.areFriends(fromUserId, toUserId)) throw new Error("Already friends");
    if (this.findPendingRequest(fromUserId, toUserId) || this.findPendingRequest(toUserId, fromUserId)) {
      throw new Error("Pending request already exists");
    }
    const fr: FriendRequest = {
      id: randomUUID(),
      fromUserId,
      toUserId,
      createdAt: Date.now(),
      status: "pending"
    };
    this.friendRequestsById.set(fr.id, fr);
    return fr;
  }

  listIncomingRequests(userId: string) {
    const out: FriendRequest[] = [];
    for (const fr of this.friendRequestsById.values()) {
      if (fr.toUserId === userId && fr.status === "pending") out.push(fr);
    }
    out.sort((a, b) => b.createdAt - a.createdAt);
    return out;
  }

  acceptRequest(userId: string, requestId: string) {
    const fr = this.friendRequestsById.get(requestId);
    if (!fr) throw new Error("Request not found");
    if (fr.toUserId !== userId) throw new Error("Not your request");
    if (fr.status !== "pending") throw new Error("Request not pending");
    fr.status = "accepted";
    return fr;
  }

  areFriends(a: string, b: string) {
    for (const fr of this.friendRequestsById.values()) {
      if (fr.status !== "accepted") continue;
      const ok =
        (fr.fromUserId === a && fr.toUserId === b) ||
        (fr.fromUserId === b && fr.toUserId === a);
      if (ok) return true;
    }
    return false;
  }

  listFriends(userId: string) {
    const friends: User[] = [];
    for (const fr of this.friendRequestsById.values()) {
      if (fr.status !== "accepted") continue;
      if (fr.fromUserId === userId) {
        const u = this.usersById.get(fr.toUserId);
        if (u) friends.push(u);
      } else if (fr.toUserId === userId) {
        const u = this.usersById.get(fr.fromUserId);
        if (u) friends.push(u);
      }
    }
    friends.sort((a, b) => a.displayName.localeCompare(b.displayName));
    return friends;
  }

  addMessage(fromUserId: string, toUserId: string, body: string) {
    if (!this.areFriends(fromUserId, toUserId)) throw new Error("Not friends");
    const from = this.usersById.get(fromUserId);
    const to = this.usersById.get(toUserId);
    if (!from || !to) throw new Error("User not found");
    const roomId = roomIdFor(fromUserId, toUserId);
    const msg: Message = {
      id: randomUUID(),
      roomId,
      fromUserId,
      toUserId,
      body,
      createdAt: Date.now()
    };
    const arr = this.messagesByRoomId.get(roomId) ?? [];
    arr.push(msg);
    this.messagesByRoomId.set(roomId, arr);
    return msg;
  }

  listMessages(userId: string, otherUserId: string) {
    if (!this.areFriends(userId, otherUserId)) throw new Error("Not friends");
    const roomId = roomIdFor(userId, otherUserId);
    return this.messagesByRoomId.get(roomId) ?? [];
  }
}

