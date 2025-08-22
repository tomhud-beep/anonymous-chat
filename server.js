// server.js
// Start with: node server.js

const express = require("express");
const http = require("http");
const { Server } = require("socket.io");
const path = require("path");

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: "*" },
});

// Serve static files (from public/)
app.use(express.static(path.join(__dirname, "public")));

// In-memory storage (for demo)
const rooms = new Map(); // roomName -> { users: Map(socketId -> {name}), messages: [] }

// Simple word filter
const BAD_WORDS = ["badword", "xxx"];
const clean = (s = "") => {
  let out = String(s)
    .replace(/[&<>\"']/g, (c) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[c]))
    .trim();
  for (const w of BAD_WORDS) {
    const re = new RegExp(`\\b${w}\\b`, "gi");
    out = out.replace(re, "***");
  }
  return out.slice(0, 2000);
};

const ensureRoom = (room) => {
  if (!rooms.has(room)) {
    rooms.set(room, { users: new Map(), messages: [] });
  }
  return rooms.get(room);
};

io.on("connection", (socket) => {
  let currentRoom = null;
  let displayName = `Anon-${Math.random().toString(36).slice(2, 6)}`;

  socket.on("setName", (name) => {
    const newName = clean(name).slice(0, 24) || displayName;
    displayName = newName;
    if (currentRoom) {
      const r = rooms.get(currentRoom);
      if (r) {
        r.users.set(socket.id, { name: displayName });
        io.to(currentRoom).emit("presence", Array.from(r.users.values()));
      }
    }
  });

  socket.on("listRooms", (_, cb) => {
    const list = Array.from(rooms.keys())
      .filter((r) => !r.startsWith("pm:"))
      .map((r) => ({
        name: r,
        users: rooms.get(r)?.users?.size || 0,
        last: rooms.get(r)?.messages?.at(-1)?.time || null,
      }))
      .slice(0, 50);
    cb?.(list);
  });

  socket.on("join", (room) => {
    room = clean(room || "lobby").toLowerCase();
    if (!room) room = "lobby";
    if (currentRoom) {
      socket.leave(currentRoom);
      const prev = rooms.get(currentRoom);
      if (prev) {
        prev.users.delete(socket.id);
        io.to(currentRoom).emit("presence", Array.from(prev.users.values()));
      }
    }

    const r = ensureRoom(room);
    currentRoom = room;
    socket.join(room);

    r.users.set(socket.id, { name: displayName });

    // send initial state
    socket.emit("joined", {
      room,
      messages: r.messages.slice(-100),
      users: Array.from(r.users.values()),
    });

    io.to(room).emit("system", {
      text: `${displayName} joined ${room}`,
      time: Date.now(),
    });
    io.to(room).emit("presence", Array.from(r.users.values()));
  });

  socket.on("message", (text) => {
    if (!currentRoom) return;
    const r = rooms.get(currentRoom);
    if (!r) return;
    const msg = {
      name: displayName,
      text: clean(text),
      time: Date.now(),
    };
    if (!msg.text) return;

    r.messages.push(msg);
    if (r.messages.length > 500) r.messages.shift();

    io.to(currentRoom).emit("message", msg);
  });

  socket.on("typing", (isTyping) => {
    if (!currentRoom) return;
    socket
      .to(currentRoom)
      .emit("typing", { name: displayName, isTyping: !!isTyping });
  });

  socket.on("disconnect", () => {
    if (!currentRoom) return;
    const r = rooms.get(currentRoom);
    if (!r) return;
    r.users.delete(socket.id);
    io.to(currentRoom).emit("presence", Array.from(r.users.values()));
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () =>
  console.log(`\nAnonymous chat running on http://localhost:${PORT}\n`)
);
