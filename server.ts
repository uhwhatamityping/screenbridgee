import express from "express";
import path from "path";
import { createServer } from "http";
import { Server } from "socket.io";

async function startServer() {
  const app = express();
  const PORT = 3000;
  
  const httpServer = createServer(app);
  
  const io = new Server(httpServer, {
    cors: {
      origin: "*",
      methods: ["GET", "POST"]
    },
    maxHttpBufferSize: 1e8 // Allow larger packets for WebP frames
  });

  // Basic API routes
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok" });
  });

  // State
  interface HostData {
    hostId: string;
    socketId: string;
    name: string;
    pin: string;
    trustedTokens: Set<string>;
    isSharing: boolean;
    settings: any;
    viewers: Map<string, string>; // viewerSocketId -> token
  }
  
  const hosts = new Map<string, HostData>(); // hostId -> HostData
  const socketToHostId = new Map<string, string>(); // socket.id -> hostId

  io.on("connection", (socket) => {
    console.log(`User connected: ${socket.id}`);
    
    // Viewer requests available hosts
    socket.on("get_hosts", (callback) => {
      const available = Array.from(hosts.values())
        .filter(h => h.isSharing && h.socketId)
        .map(h => ({ id: h.hostId, name: h.name }));
      callback(available);
    });

    // Host registers its presence
    socket.on("register_host", (data, callback) => {
      const { hostId, name, pin, isSharing, settings } = data;
      let host = hosts.get(hostId);
      if (!host) {
        host = { hostId, socketId: socket.id, name, pin, trustedTokens: new Set(), isSharing, settings, viewers: new Map() };
        hosts.set(hostId, host);
      } else {
        host.socketId = socket.id;
        host.name = name;
        host.pin = pin;
        host.isSharing = isSharing;
        host.settings = settings;
      }
      socketToHostId.set(socket.id, hostId);
      socket.join(`host_${hostId}`);
      
      io.emit("hosts_updated");
      if (typeof callback === "function") callback({ success: true });
    });

    // Viewer pairs with a host
    socket.on("pair", ({ hostId, pin }, callback) => {
      const host = hosts.get(hostId);
      if (!host) return callback({ success: false, error: "Host not found or offline" });
      if (host.pin !== pin) return callback({ success: false, error: "Invalid pairing code" });
      
      const token = Math.random().toString(36).substring(2, 10);
      host.trustedTokens.add(token);
      callback({ success: true, token });
    });

    // Viewer joins a session
    socket.on("join_host", ({ hostId, token }, callback) => {
      const host = hosts.get(hostId);
      if (!host) return callback({ success: false, error: "Host not found" });
      if (!host.trustedTokens.has(token)) return callback({ success: false, error: "unauthorized" });
      if (!host.isSharing) return callback({ success: false, error: "Host is not sharing their screen right now" });

      host.viewers.set(socket.id, token);
      socket.join(`view_${hostId}`);
      io.to(host.socketId).emit("viewer_joined", { count: host.viewers.size });
      callback({ success: true, name: host.name });
    });

    // Handle incoming video frames from Host
    socket.on("stream_frame", (data) => {
      const { hostId, frame } = data;
      socket.to(`view_${hostId}`).emit("frame", frame);
    });

    // Handle incoming audio chunks
    socket.on("audio_chunk", (data) => {
      const { hostId, chunk } = data;
      socket.to(`view_${hostId}`).emit("audio_chunk", chunk);
    });

    // Handle remote control input events from Viewer back to Host
    socket.on("input_event", (data) => {
      const { hostId, ...eventParams } = data;
      const host = hosts.get(hostId);
      if (host) {
        socket.to(host.socketId).emit("input_event", eventParams);
      }
    });

    // Host stops sharing
    socket.on("stop_sharing", () => {
      const hostId = socketToHostId.get(socket.id);
      if (hostId) {
        const host = hosts.get(hostId);
        if (host) {
          host.isSharing = false;
          io.to(`view_${hostId}`).emit("session_ended");
          host.viewers.clear();
          io.emit("hosts_updated");
        }
      }
    });

    socket.on("disconnect", () => {
      console.log(`User disconnected: ${socket.id}`);
      
      const hostId = socketToHostId.get(socket.id);
      if (hostId) {
        // This was a host
        const host = hosts.get(hostId);
        if (host) {
          host.socketId = "";
          host.isSharing = false;
          io.to(`view_${hostId}`).emit("session_ended");
          host.viewers.clear();
          io.emit("hosts_updated");
        }
        socketToHostId.delete(socket.id);
      } else {
        // Was this a viewer?
        for (const host of hosts.values()) {
          if (host.viewers.has(socket.id)) {
            host.viewers.delete(socket.id);
            io.to(host.socketId).emit("viewer_left", { count: host.viewers.size });
          }
        }
      }
    });
  });

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    // In production, serve the built dist directory
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    // SPA fallback
    app.get('*', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server", err);
});
