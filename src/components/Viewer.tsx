import React, { useEffect, useRef, useState, useCallback } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { socket } from "../socket";
import { Maximize, Loader2, ArrowLeft, EyeOff, Keyboard, Volume2, VolumeX } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";

export default function Viewer() {
  const { sessionId } = useParams<{ sessionId: string }>(); // This now corresponds to hostId
  const hostId = sessionId;
  
  const navigate = useNavigate();
  
  const [status, setStatus] = useState<"connecting" | "waiting" | "active" | "ended" | "error" | "unauthorized">("connecting");
  const [sessionTitle, setSessionTitle] = useState("Connecting...");
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  const [isKeyboardActive, setIsKeyboardActive] = useState(false);
  const [isAudioMuted, setIsAudioMuted] = useState(true);
  const [isAudioAvailable, setIsAudioAvailable] = useState(false);
  
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  
  const mediaSourceRef = useRef<MediaSource | null>(null);
  const sourceBufferRef = useRef<SourceBuffer | null>(null);
  const chunkQueue = useRef<ArrayBuffer[]>([]);

  // We use a raw image object to decode WebP strings before drawing to canvas for performance
  const imageObj = useRef<HTMLImageElement | null>(null);

  const sendPointerEvent = useCallback((e: React.PointerEvent<HTMLCanvasElement>, type: string) => {
    if (status !== 'active' || !canvasRef.current || !hostId) return;
    const rect = canvasRef.current.getBoundingClientRect();
    
    // Calculate relative coordinates 0.0 to 1.0 based on the canvas bounds
    const x = (e.clientX - rect.left) / rect.width;
    const y = (e.clientY - rect.top) / rect.height;
    
    let resolvedType = type;
    if (type === 'mousemove' && e.buttons > 0) {
      resolvedType = 'mousedrag';
    }

    // Only send if within bounds
    if (x >= 0 && x <= 1 && y >= 0 && y <= 1) {
       socket.emit("input_event", { 
          hostId, 
          type: resolvedType, 
          x, 
          y,
          button: e.button,
          buttons: e.buttons
       });
    }
  }, [status, hostId]);

  const handleKeyDown = useCallback((e: KeyboardEvent) => {
    if (status !== 'active' || !hostId) return;
    socket.emit("input_event", { hostId, type: "keydown", key: e.key });
  }, [status, hostId]);

  useEffect(() => {
    socket.connect();
    imageObj.current = new Image();

    // Setup MediaSource for audio
    const initMediaSource = () => {
      if (typeof window !== "undefined" && window.MediaSource) {
        const ms = new MediaSource();
        mediaSourceRef.current = ms;
        
        if (audioRef.current) {
          audioRef.current.src = URL.createObjectURL(ms);
        }

        ms.addEventListener('sourceopen', () => {
          if (!mediaSourceRef.current) return;
          try {
            const sb = ms.addSourceBuffer('audio/webm;codecs=opus');
            sourceBufferRef.current = sb;
            
            sb.addEventListener('updateend', () => {
              if (chunkQueue.current.length > 0 && !sb.updating) {
                try {
                  if (mediaSourceRef.current?.readyState === 'open') {
                    sb.appendBuffer(chunkQueue.current.shift()!);
                  }
                } catch (e) {
                  console.error("Error appending audio buffer", e);
                }
              }
            });
          } catch (err) {
            console.error("Error adding source buffer", err);
          }
        });
      }
    };

    initMediaSource();

    if (!hostId) {
      setStatus("error");
      setErrorMsg("No host ID provided.");
      return;
    }

    const token = localStorage.getItem(`host_token_${hostId}`);
    if (!token) {
      setStatus("unauthorized");
      setErrorMsg("No pairing token found. Please discover the device again.");
      return;
    }

    socket.emit("join_host", { hostId, token }, (res: any) => {
      if (res.success) {
        setStatus("active"); // Direct to active since host must be sharing to join
        setSessionTitle(res.name);
      } else {
        if (res.error === "unauthorized") {
           setStatus("unauthorized");
           localStorage.removeItem(`host_token_${hostId}`);
           setErrorMsg("Trust token expired or revoked.");
        } else {
           setStatus("error");
           setErrorMsg(res.error || "Failed to join session");
        }
      }
    });

    socket.on("frame", (frame: string) => {
      setStatus("active");
      
      if (imageObj.current && canvasRef.current) {
        imageObj.current.onload = () => {
          const canvas = canvasRef.current;
          if (!canvas) return;
          const ctx = canvas.getContext("2d");
          if (!ctx) return;
          
          // Match canvas resolution to incoming frame
          if (canvas.width !== imageObj.current!.width || canvas.height !== imageObj.current!.height) {
            canvas.width = imageObj.current!.width;
            canvas.height = imageObj.current!.height;
          }
          
          ctx.drawImage(imageObj.current!, 0, 0);
        };
        imageObj.current.src = frame;
      }
    });

    socket.on("audio_chunk", (chunk: ArrayBuffer) => {
      setIsAudioAvailable(true);
      if (!sourceBufferRef.current || mediaSourceRef.current?.readyState !== 'open') {
        chunkQueue.current.push(chunk);
        return;
      }

      if (!sourceBufferRef.current.updating && chunkQueue.current.length === 0) {
        try {
          sourceBufferRef.current.appendBuffer(chunk);
        } catch (e) {
          console.error("Direct append error", e);
        }
      } else {
        chunkQueue.current.push(chunk);
      }
    });

    socket.on("session_ended", () => {
      setStatus("ended");
    });

    socket.on("disconnect", () => {
      if (status !== "ended" && status !== "error" && status !== "unauthorized") {
        setStatus("connecting");
        // We will try reconnecting automatically once socket.io reconnects
        // Usually we wait for connect event to re-send join_host
      }
    });

    const handleReconnect = () => {
      if (status !== 'ended' && status !== 'error' && status !== 'unauthorized') {
         socket.emit("join_host", { hostId, token }, (res: any) => {
           if (res.success) setStatus("active");
         });
      }
    };
    
    socket.on("connect", handleReconnect);

    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    
    document.addEventListener("fullscreenchange", handleFullscreenChange);
    document.addEventListener("keydown", handleKeyDown);

    return () => {
      socket.off("frame");
      socket.off("audio_chunk");
      socket.off("session_ended");
      socket.off("disconnect");
      socket.off("connect", handleReconnect);
      socket.disconnect();
      document.removeEventListener("fullscreenchange", handleFullscreenChange);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [hostId, handleKeyDown]);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      containerRef.current?.requestFullscreen().catch(err => {
        console.error("Error attempting to enable fullscreen:", err);
      });
    } else {
      document.exitFullscreen();
    }
  };

  const toggleKeyboard = () => {
    setIsKeyboardActive(prev => {
      if (!prev) {
        // small timeout to ensure focus works on mobile
        setTimeout(() => inputRef.current?.focus(), 50);
      } else {
        inputRef.current?.blur();
      }
      return !prev;
    });
  };

  return (
    <div 
      ref={containerRef}
      className={`relative bg-neutral-950 flex flex-col ${isFullscreen ? 'h-screen w-screen' : 'min-h-screen'}`}
    >
      {/* Header Bar (hidden in fullscreen unless hovered/active, but keep simple for now) */}
      {!isFullscreen && (
        <header className="absolute top-0 left-0 right-0 z-50 flex items-center justify-between p-4 bg-gradient-to-b from-black/80 to-transparent pointer-events-none">
          <div className="flex items-center gap-4 pointer-events-auto">
            <button 
              onClick={() => navigate("/")}
              className="p-2 bg-black/40 hover:bg-black/80 backdrop-blur border border-white/10 rounded-xl transition-colors text-white"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2">
              <div className={`w-2 h-2 rounded-full ${status === 'active' ? 'bg-emerald-500 animate-pulse' : 'bg-neutral-500'}`} />
              <h1 className="font-medium text-sm text-white/90 drop-shadow-md">{sessionTitle}</h1>
            </div>
          </div>
          
          <div className="pointer-events-auto flex items-center gap-2">
             {isAudioAvailable && (
               <button 
                  onClick={() => {
                    const toMute = !isAudioMuted;
                    setIsAudioMuted(toMute);
                    if (audioRef.current) {
                      audioRef.current.muted = toMute;
                      if (!toMute) {
                         audioRef.current.play().catch(e => console.error("Audio playback failed:", e));
                      }
                    }
                  }}
                  className={`p-2 backdrop-blur border rounded-xl transition-colors ${!isAudioMuted ? 'bg-indigo-500/80 border-indigo-400 text-white' : 'bg-black/40 hover:bg-black/80 border-white/10 text-white'}`}
                  title="Toggle Audio"
                >
                  {!isAudioMuted ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                </button>
             )}
             <button 
                onClick={toggleKeyboard}
                className={`p-2 backdrop-blur border rounded-xl transition-colors ${isKeyboardActive ? 'bg-indigo-500/80 border-indigo-400 text-white' : 'bg-black/40 hover:bg-black/80 border-white/10 text-white'}`}
                title="Toggle Virtual Keyboard"
              >
                <Keyboard className="w-4 h-4" />
              </button>
             <button 
                onClick={toggleFullscreen}
                className="p-2 bg-black/40 hover:bg-black/80 backdrop-blur border border-white/10 rounded-xl transition-colors text-white"
                title="Fullscreen"
              >
                <Maximize className="w-4 h-4" />
              </button>
          </div>
        </header>
      )}

      {/* Invisible Input for Mobile Keyboard */}
      <input 
        ref={inputRef}
        type="text" 
        className="opacity-0 absolute -z-10" 
        style={{ top: '-1000px' }}
        onBlur={() => setIsKeyboardActive(false)}
        value=""
        onChange={(e) => {
           const char = e.target.value;
           if (char.length > 0 && status === 'active' && hostId) {
              const lastChar = char[char.length - 1];
              socket.emit("input_event", { hostId, type: "keydown", key: lastChar });
              e.target.value = "";
           }
        }}
      />
      
      {/* Audio player */}
      <audio ref={audioRef} autoPlay muted className="hidden" />

      {/* Main Viewing Area */}
      <div className="flex-1 w-full h-full relative overflow-hidden flex items-center justify-center bg-black touch-none">
        <canvas 
          ref={canvasRef}
          onPointerMove={(e) => sendPointerEvent(e, "mousemove")}
          onPointerDown={(e) => sendPointerEvent(e, "mousedown")}
          onPointerUp={(e) => sendPointerEvent(e, "mouseup")}
          onContextMenu={(e) => e.preventDefault()}
          className={`max-w-full max-h-full object-contain ${status !== 'active' ? 'opacity-0' : 'opacity-100'}`}
        />

        {/* State Overlays */}
        <AnimatePresence>
          {status !== "active" && (
            <motion.div 
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="absolute inset-0 flex items-center justify-center bg-neutral-950/80 backdrop-blur-sm z-30"
            >
              <div className="text-center flex flex-col items-center gap-4">
                {status === "connecting" && (
                  <>
                    <Loader2 className="w-8 h-8 animate-spin text-neutral-500" />
                    <p className="text-neutral-400 text-sm font-medium tracking-wide animate-pulse">Connecting to network...</p>
                  </>
                )}

                {status === "waiting" && (
                  <>
                     <div className="w-16 h-16 rounded-full bg-indigo-500/10 border border-indigo-500/20 flex flex-col items-center justify-center">
                        <Loader2 className="w-6 h-6 text-indigo-400 rotate-180 animate-spin" />
                     </div>
                     <div>
                       <h3 className="text-white text-lg font-medium mb-1">Waiting for host</h3>
                       <p className="text-neutral-500 text-sm">Validating connection</p>
                     </div>
                  </>
                )}

                {status === "ended" && (
                   <>
                     <div className="w-16 h-16 rounded-full bg-red-500/10 border border-red-500/20 flex flex-col items-center justify-center">
                        <EyeOff className="w-6 h-6 text-red-500" />
                     </div>
                     <div>
                       <h3 className="text-white text-lg font-medium mb-1">Session Ended</h3>
                       <p className="text-neutral-500 text-sm">The host has stopped sharing this device.</p>
                     </div>
                     <button onClick={() => navigate("/")} className="mt-4 px-6 py-2 bg-white/10 hover:bg-white/20 text-white rounded-lg transition-colors text-sm font-medium">
                       Return Home
                     </button>
                  </>
                )}

                {(status === "error" || status === "unauthorized") && (
                   <>
                     <div className="w-16 h-16 rounded-full bg-red-500/10 border border-red-500/20 flex flex-col items-center justify-center">
                        <EyeOff className="w-6 h-6 text-red-500" />
                     </div>
                     <div>
                       <h3 className="text-white text-lg font-medium mb-1">Connection Refused</h3>
                       <p className="text-neutral-500 text-sm max-w-xs">{errorMsg}</p>
                     </div>
                     <button onClick={() => navigate("/")} className="mt-4 px-6 py-2 bg-white/10 hover:bg-white/20 text-white rounded-lg transition-colors text-sm font-medium">
                       Return to Discovery
                     </button>
                  </>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      
      {/* Helper to exit fullscreen easily on touch */}
      {isFullscreen && (
        <div className="absolute top-4 right-4 z-50">
          <button 
              onClick={toggleFullscreen}
              className="p-3 bg-black/60 backdrop-blur border border-white/20 rounded-xl text-white font-medium text-sm"
            >
              Exit Fullscreen
          </button>
        </div>
      )}
    </div>
  );
}
