import express from "express";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import cors from "cors";
import cookieParser from "cookie-parser";
import { WebSocketServer } from "ws";
import jwt from "jsonwebtoken";
import { InMemoryStore } from "./store.js";
import { clearAuthCookie, issueToken, requireAuth, setAuthCookie, type AuthedRequest } from "./auth.js";
import {
  FriendRequestAcceptSchema,
  FriendRequestCreateSchema,
  NearbyQuerySchema,
  SendMessageSchema,
  SendOtpSchema,
  UpdateProfileSchema,
  VerifyOtpSchema
} from "./schemas.js";

const store = new InMemoryStore();
const app = express();
app.use(express.json());
app.use(cookieParser());
app.use(cors({ origin: true, credentials: true }));

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const webDir = path.resolve(__dirname, "../../web");

app.use("/", express.static(webDir));

function ok<T>(res: express.Response, data: T) {
  return res.json({ ok: true, data });
}

function bad(res: express.Response, status: number, error: string) {
  return res.status(status).json({ ok: false, error });
}

app.post("/api/auth/send-otp", (req, res) => {
  const parsed = SendOtpSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, 400, "invalid_request");
  const { phone } = parsed.data;
  const otp = String(Math.floor(100000 + Math.random() * 900000));
  store.upsertOtp(phone, otp, 5 * 60 * 1000);
  // Demo mode: print OTP in server logs.
  console.log(`[OTP] phone=${phone} otp=${otp}`);
  return ok(res, { sent: true });
});

app.post("/api/auth/verify-otp", (req, res) => {
  const parsed = VerifyOtpSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, 400, "invalid_request");
  const { phone, otp } = parsed.data;
  const valid = store.verifyOtp(phone, otp);
  if (!valid) return bad(res, 401, "invalid_otp");
  const user = store.upsertUserByPhone(phone);
  const token = issueToken(user.id);
  setAuthCookie(res, token);
  return ok(res, { user });
});

app.post("/api/auth/logout", (req, res) => {
  clearAuthCookie(res);
  return ok(res, { loggedOut: true });
});

app.get("/api/me", requireAuth, (req: AuthedRequest, res) => {
  const me = store.getUser(req.userId!);
  if (!me) return bad(res, 401, "unauthorized");
  return ok(res, { user: me });
});

app.post("/api/me", requireAuth, (req: AuthedRequest, res) => {
  const parsed = UpdateProfileSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, 400, "invalid_request");
  const { displayName, visibleNearby, lat, lng, social } = parsed.data;
  const updated = store.updateProfile(req.userId!, {
    displayName,
    visibleNearby,
    social,
    lastLat: lat,
    lastLng: lng
  });
  if (!updated) return bad(res, 401, "unauthorized");
  return ok(res, { user: updated });
});

app.get("/api/nearby", requireAuth, (req: AuthedRequest, res) => {
  const parsed = NearbyQuerySchema.safeParse(req.query);
  if (!parsed.success) return bad(res, 400, "invalid_request");
  const { lat, lng, radiusMeters } = parsed.data;
  store.updateProfile(req.userId!, { lastLat: lat, lastLng: lng });
  const nearby = store.listNearbyUsers(req.userId!, lat, lng, radiusMeters).map((x) => ({
    id: x.user.id,
    displayName: x.user.displayName,
    distanceMeters: Math.round(x.distanceMeters),
    isFriend: x.isFriend,
    hasPendingRequest: x.hasPendingRequest
  }));
  return ok(res, { nearby });
});

app.post("/api/friend-requests", requireAuth, (req: AuthedRequest, res) => {
  const parsed = FriendRequestCreateSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, 400, "invalid_request");
  try {
    const fr = store.sendFriendRequest(req.userId!, parsed.data.toUserId);
    broadcastToUser(fr.toUserId, { type: "friend_request_received" });
    return ok(res, { request: fr });
  } catch (e) {
    return bad(res, 400, (e as Error).message);
  }
});

app.get("/api/friend-requests/incoming", requireAuth, (req: AuthedRequest, res) => {
  const incoming = store.listIncomingRequests(req.userId!).map((fr) => ({
    id: fr.id,
    fromUserId: fr.fromUserId,
    fromDisplayName: store.getUser(fr.fromUserId)?.displayName ?? "Unknown",
    createdAt: fr.createdAt
  }));
  return ok(res, { incoming });
});

app.post("/api/friend-requests/accept", requireAuth, (req: AuthedRequest, res) => {
  const parsed = FriendRequestAcceptSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, 400, "invalid_request");
  try {
    const fr = store.acceptRequest(req.userId!, parsed.data.requestId);
    broadcastToUser(fr.fromUserId, { type: "friend_request_accepted", otherUserId: fr.toUserId });
    broadcastToUser(fr.toUserId, { type: "friend_request_accepted", otherUserId: fr.fromUserId });
    return ok(res, { accepted: true });
  } catch (e) {
    return bad(res, 400, (e as Error).message);
  }
});

app.get("/api/friends", requireAuth, (req: AuthedRequest, res) => {
  const friends = store.listFriends(req.userId!).map((u) => ({
    id: u.id,
    displayName: u.displayName,
    social: u.social ?? {}
  }));
  return ok(res, { friends });
});

app.get("/api/messages", requireAuth, (req: AuthedRequest, res) => {
  const otherUserId = String(req.query.otherUserId ?? "");
  if (!otherUserId) return bad(res, 400, "invalid_request");
  try {
    const msgs = store.listMessages(req.userId!, otherUserId).map((m) => ({
      id: m.id,
      fromUserId: m.fromUserId,
      toUserId: m.toUserId,
      body: m.body,
      createdAt: m.createdAt
    }));
    return ok(res, { messages: msgs });
  } catch (e) {
    return bad(res, 400, (e as Error).message);
  }
});

app.post("/api/messages", requireAuth, (req: AuthedRequest, res) => {
  const parsed = SendMessageSchema.safeParse(req.body);
  if (!parsed.success) return bad(res, 400, "invalid_request");
  try {
    const msg = store.addMessage(req.userId!, parsed.data.toUserId, parsed.data.body);
    broadcastToUser(msg.fromUserId, { type: "message", message: msg });
    broadcastToUser(msg.toUserId, { type: "message", message: msg });
    return ok(res, { message: msg });
  } catch (e) {
    return bad(res, 400, (e as Error).message);
  }
});

const server = http.createServer(app);

type WsClient = {
  userId: string;
  ws: import("ws").WebSocket;
};

const clientsByUserId = new Map<string, Set<WsClient>>();

function broadcastToUser(userId: string, payload: unknown) {
  const clients = clientsByUserId.get(userId);
  if (!clients) return;
  const txt = JSON.stringify(payload);
  for (const c of clients) {
    if (c.ws.readyState === c.ws.OPEN) c.ws.send(txt);
  }
}

const wss = new WebSocketServer({ server, path: "/ws" });
wss.on("connection", (ws, req) => {
  // Auth via cookie in initial HTTP upgrade request.
  const cookie = req.headers.cookie ?? "";
  const token = cookie
    .split(";")
    .map((s) => s.trim())
    .find((kv) => kv.startsWith("nf_token="))
    ?.split("=")[1];

  if (!token) {
    ws.close();
    return;
  }

  // Reuse JWT verification logic without express middleware.
  let userId: string | null = null;
  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET ?? "dev-secret-change-me") as { sub?: string };
    userId = decoded.sub ?? null;
  } catch {
    userId = null;
  }
  if (!userId) {
    ws.close();
    return;
  }

  const client: WsClient = { userId, ws };
  const set = clientsByUserId.get(userId) ?? new Set<WsClient>();
  set.add(client);
  clientsByUserId.set(userId, set);

  ws.send(JSON.stringify({ type: "hello", userId }));

  ws.on("message", (raw) => {
    // currently no client->server messages needed; keep for future.
    try {
      JSON.parse(raw.toString());
    } catch {
      // ignore
    }
  });

  ws.on("close", () => {
    const s = clientsByUserId.get(userId!);
    if (!s) return;
    s.delete(client);
    if (s.size === 0) clientsByUserId.delete(userId!);
  });
});

const port = Number(process.env.PORT ?? 3000);
server.listen(port, () => {
  console.log(`Server running on http://localhost:${port}`);
});

