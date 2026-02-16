## Nearby Friends (Web)

Web app to find nearby users (GPS radius), send/accept friend requests, then chat in real time.

### What’s included
- **Phone OTP login**: demo mode (OTP is printed in server logs).
- **Nearby discovery**: users appear only when they toggle **Visible nearby**.
- **Friend requests**: send + accept.
- **Real-time chat**: WebSocket.
- **Social links**: each profile has optional links you can share after becoming friends.

### Requirements
- Node.js 18+ (recommended 20+)

### Run
In one terminal:

```bash
cd server
npm install
npm run dev
```

Then open:
- `http://localhost:3000`

### Notes
- This is a minimal demo with an **in-memory database**. Restarting the server clears users/messages.
- Location is only used for nearby matching and is not stored persistently.
