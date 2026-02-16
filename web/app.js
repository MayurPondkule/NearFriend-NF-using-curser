const api = (path, opts = {}) =>
  fetch(path, {
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    ...opts
  }).then(async (r) => {
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) throw new Error(j.error || "error");
    return j.data;
  });

const el = (id) => document.getElementById(id);

let me = null;
let coords = null;
let ws = null;

function setStatus(text) {
  el("authStatus").textContent = text;
}

function setScreen(screen) {
  const login = el("loginScreen");
  const app = el("appScreen");
  if (screen === "login") {
    login.classList.remove("hidden");
    app.classList.add("hidden");
  } else {
    login.classList.add("hidden");
    app.classList.remove("hidden");
  }
}

function setActiveTab(tabId) {
  document.querySelectorAll(".tab").forEach((b) => b.classList.remove("active"));
  document.querySelectorAll("[id$='Tab']").forEach((p) => p.classList.add("hidden"));
  const btn = document.querySelector(`.tab[data-tab="${tabId}"]`);
  if (btn) btn.classList.add("active");
  const panel = el(tabId);
  if (panel) panel.classList.remove("hidden");
}

async function checkMe() {
  try {
    const { user } = await api("/api/me");
    me = user;
    setStatus(`Logged in as ${user.displayName}`);
    setScreen("app");
    el("logoutBtn").disabled = false;
    el("displayName").value = user.displayName || "";
    el("visibleNearby").checked = !!user.visibleNearby;
    el("instagram").value = user.social?.instagram || "";
    el("website").value = user.social?.website || "";
    connectWs();
    setActiveTab("nearbyTab");
    refreshNearby();
    refreshIncoming();
    refreshFriends();
  } catch {
    me = null;
    setStatus("Not logged in");
    setScreen("login");
    el("logoutBtn").disabled = true;
    closeWs();
  }
}

async function sendOtp() {
  const phone = el("phone").value.trim();
  if (!phone) return alert("Enter phone");
  await api("/api/auth/send-otp", { method: "POST", body: JSON.stringify({ phone }) });
  el("authHint").textContent = "OTP sent (check server logs).";
}

async function verifyOtp() {
  const phone = el("phone").value.trim();
  const otp = el("otp").value.trim();
  if (!phone || !otp) return alert("Enter phone + OTP");
  await api("/api/auth/verify-otp", { method: "POST", body: JSON.stringify({ phone, otp }) });
  el("authHint").textContent = "Logged in!";
  checkMe();
}

async function saveProfile() {
  const displayName = el("displayName").value.trim() || undefined;
  const visibleNearby = el("visibleNearby").checked;
  await api("/api/me", { method: "POST", body: JSON.stringify({ displayName, visibleNearby }) });
  await checkMe();
}

async function saveSocial() {
  await api("/api/me", {
    method: "POST",
    body: JSON.stringify({
      social: {
        instagram: el("instagram").value.trim() || undefined,
        website: el("website").value.trim() || undefined
      }
    })
  });
  await checkMe();
}

function getLocation() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("Geolocation not supported"));
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      },
      (err) => reject(err),
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 2000 }
    );
  });
}

async function updateLocationOnly() {
  try {
    coords = await getLocation();
  } catch (e) {
    console.warn(e);
    alert("Location permission denied or unavailable.");
    return;
  }
  // Update server with latest location (no UI change).
  await api("/api/me", { method: "POST", body: JSON.stringify({ lat: coords.lat, lng: coords.lng }) });
}

async function refreshNearby() {
  try {
    coords = await getLocation();
  } catch (e) {
    console.warn(e);
    alert("Location permission denied or unavailable.");
    return;
  }
  const radius = Number(el("radius").value);
  const { nearby } = await api(`/api/nearby?lat=${coords.lat}&lng=${coords.lng}&radiusMeters=${radius}`);
  const list = el("nearbyList");
  const hint = el("nearbyHint");
  list.innerHTML = "";
  if (nearby.length === 0) {
    hint.textContent = "No nearby users within radius.";
    return;
  }
  hint.textContent = `${nearby.length} nearby`;
  for (const u of nearby) {
    const div = document.createElement("div");
    div.className = "item";
    div.innerHTML = `
      <div class="title">
        <b>${u.displayName}</b>
        <span class="muted">${u.distanceMeters} m</span>
      </div>
      <div class="actions">
        ${
          u.isFriend
            ? `<button class="secondary" disabled>Already friends</button>`
            : u.hasPendingRequest
              ? `<button class="secondary" disabled>Request pending</button>`
              : `<button data-id="${u.id}" class="good sendReq">Send request</button>`
        }
      </div>
    `;
    list.appendChild(div);
  }
  list.querySelectorAll(".sendReq").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const toUserId = btn.getAttribute("data-id");
      try {
        await api("/api/friend-requests", { method: "POST", body: JSON.stringify({ toUserId }) });
        refreshNearby();
        refreshIncoming();
      } catch (e) {
        alert(e.message);
      }
    })
  );
}

async function refreshIncoming() {
  const { incoming } = await api("/api/friend-requests/incoming");
  const list = el("incomingList");
  const hint = el("incomingHint");
  list.innerHTML = "";
  if (incoming.length === 0) {
    hint.textContent = "No incoming requests.";
    return;
  }
  hint.textContent = `${incoming.length} pending`;
  for (const fr of incoming) {
    const div = document.createElement("div");
    div.className = "item";
    div.innerHTML = `
      <div class="title">
        <b>${fr.fromDisplayName}</b>
        <span class="muted">${new Date(fr.createdAt).toLocaleTimeString()}</span>
      </div>
      <div class="actions">
        <button class="good acceptReq" data-id="${fr.id}">Accept</button>
      </div>
    `;
    list.appendChild(div);
  }
  list.querySelectorAll(".acceptReq").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const requestId = btn.getAttribute("data-id");
      await api("/api/friend-requests/accept", { method: "POST", body: JSON.stringify({ requestId }) });
      refreshIncoming();
      refreshFriends();
      refreshNearby();
    })
  );
}

async function refreshFriends() {
  const { friends } = await api("/api/friends");
  const list = el("friendsList");
  const hint = el("friendsHint");
  const select = el("chatFriend");
  list.innerHTML = "";
  select.innerHTML = "";
  if (friends.length === 0) {
    hint.textContent = "No friends yet.";
    return;
  }
  hint.textContent = `${friends.length} friends`;
  for (const f of friends) {
    const div = document.createElement("div");
    div.className = "item";
    const socials = [];
    if (f.social?.instagram) socials.push(`Instagram: ${f.social.instagram}`);
    if (f.social?.website) socials.push(`Website: ${f.social.website}`);
    div.innerHTML = `
      <div class="title">
        <b>${f.displayName}</b>
      </div>
      <div class="muted">${socials.join(" · ") || "No socials shared"}</div>
    `;
    list.appendChild(div);

    const opt = document.createElement("option");
    opt.value = f.id;
    opt.textContent = f.displayName;
    select.appendChild(opt);
  }
}

async function loadChat() {
  const otherUserId = el("chatFriend").value;
  if (!otherUserId) return;
  const { messages } = await api(`/api/messages?otherUserId=${otherUserId}`);
  renderMessages(messages);
}

function renderMessages(msgs) {
  const box = el("messages");
  box.innerHTML = "";
  for (const m of msgs) {
    const div = document.createElement("div");
    div.className = "msg" + (m.fromUserId === me?.id ? " me" : "");
    const time = new Date(m.createdAt).toLocaleTimeString();
    div.innerHTML = `<div class="bubble">${m.body}<div class="small">${time}</div></div>`;
    box.appendChild(div);
  }
  box.scrollTop = box.scrollHeight;
}

async function sendChat() {
  const otherUserId = el("chatFriend").value;
  const body = el("chatBody").value.trim();
  if (!otherUserId || !body) return;
  await api("/api/messages", { method: "POST", body: JSON.stringify({ toUserId: otherUserId, body }) });
  el("chatBody").value = "";
}

function connectWs() {
  closeWs();
  ws = new WebSocket(`${location.origin.replace("http", "ws")}/ws`);
  el("wsStatus").textContent = "WebSocket: connecting…";
  ws.onopen = () => {
    el("wsStatus").textContent = "WebSocket: connected";
  };
  ws.onclose = () => {
    el("wsStatus").textContent = "WebSocket: disconnected";
  };
  ws.onmessage = (ev) => {
    try {
      const msg = JSON.parse(ev.data);
      if (msg.type === "friend_request_received") {
        refreshIncoming();
      } else if (msg.type === "friend_request_accepted") {
        refreshFriends();
      } else if (msg.type === "message") {
        loadChat();
      }
    } catch (e) {
      console.warn("ws msg parse err", e);
    }
  };
}

function closeWs() {
  if (ws) ws.close();
  ws = null;
}

async function logout() {
  await api("/api/auth/logout", { method: "POST" });
  me = null;
  closeWs();
  checkMe();
}

// Bind events
el("sendOtpBtn").onclick = sendOtp;
el("verifyOtpBtn").onclick = verifyOtp;
el("saveProfileBtn").onclick = saveProfile;
el("saveSocialBtn").onclick = saveSocial;
el("refreshNearbyBtn").onclick = refreshNearby;
el("pingLocationBtn").onclick = updateLocationOnly;
el("refreshIncomingBtn").onclick = refreshIncoming;
el("refreshFriendsBtn").onclick = refreshFriends;
el("logoutBtn").onclick = logout;
el("loadChatBtn").onclick = loadChat;
el("sendChatBtn").onclick = sendChat;
el("chatBody").addEventListener("keydown", (e) => {
  if (e.key === "Enter") sendChat();
});

document.querySelectorAll(".tab").forEach((btn) => {
  btn.addEventListener("click", () => {
    const tabId = btn.getAttribute("data-tab");
    if (!tabId) return;
    setActiveTab(tabId);
    if (tabId === "nearbyTab") refreshNearby();
    if (tabId === "requestsTab") refreshIncoming();
    if (tabId === "friendsTab") refreshFriends();
  });
});

checkMe();

