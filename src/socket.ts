import { io } from "socket.io-client";

// Get the correct WebSocket URL based on where we are running
const getSocketUrl = () => {
  // If running in development or AI Studio preview
  if (typeof window !== "undefined") {
    // Rely on same host
    return "/";
  }
  return "http://localhost:3000";
};

export const socket = io(getSocketUrl(), {
  autoConnect: false,
});
