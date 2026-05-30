import React, { useEffect, useRef, useState } from "react";
import { MonitorPlay, Settings, Users, Square, Activity, Lock, Search } from "lucide-react";
import { motion } from "motion/react";
import { socket } from "../socket";
import { ScreenShareSettings } from "../types";

// Helper to generate IDs
const generateId = () => Math.random().toString(36).substring(2, 10);
const generatePin = () => Math.floor(1000 + Math.random() * 9000).toString();

export default function Dashboard() {
  const [hostId, setHostId] = useState<string>("");
  const [hostName, setHostName] = useState<string>("My PC");
  const [pin, setPin] = useState<string>("");
  
  const [isSharing, setIsSharing] = useState(false);
  const [viewerCount, setViewerCount] = useState(0);
  
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const intervalRef = useRef<number | null>(null);
  
  const [remotePointer, setRemotePointer] = useState<{x: number, y: number, state?: 'up' | 'down' | 'drag', button?: number} | null>(null);
  const [remoteKeyLog, setRemoteKeyLog] = useState<{key: string, uid: number}[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const audioRecorderRef = useRef<MediaRecorder | null>(null);

  const [settings, setSettings] = useState<ScreenShareSettings>({
    fps: 15,
    quality: 0.7,
    scale: 1,
  });

  const [stats, setStats] = useState({
    fps: 0,
    bandwithKbps: 0
  });

  useEffect(() => {
    // Load identity
    let savedId = localStorage.getItem("sb_host_id");
    let savedPin = localStorage.getItem("sb_host_pin");
    let savedName = localStorage.getItem("sb_host_name") || "My PC";
    
    if (!savedId) {
      savedId = generateId();
      localStorage.setItem("sb_host_id", savedId);
    }
    if (!savedPin) {
      savedPin = generatePin();
      localStorage.setItem("sb_host_pin", savedPin);
    }
    
    setHostId(savedId);
    setPin(savedPin);
    setHostName(savedName);

    socket.connect();
    
    // Register upon connection automatically if sharing
    const onConnect = () => {
      if (isSharing) {
        socket.emit("register_host", { hostId: savedId, name: savedName, pin: savedPin, isSharing: true, settings });
      }
    };
    
    socket.on("connect", onConnect);
    socket.on("viewer_joined", ({ count }) => setViewerCount(count));
    socket.on("viewer_left", ({ count }) => setViewerCount(count));

    socket.on("input_event", (event) => {
      if (['mousemove', 'mousedown', 'mouseup', 'mousedrag'].includes(event.type)) {
        let state = 'up';
        if (event.type === 'mousedown') state = 'down';
        if (event.type === 'mousedrag') state = 'drag';
        
        setRemotePointer(prev => ({ 
           x: event.x, 
           y: event.y,
           state: (event.type === 'mousemove' && prev?.state === 'down') ? 'down' : (state as 'up'|'down'|'drag'),
           button: event.button
        }));
      } else if (event.type === 'keydown') {
        setRemoteKeyLog(prev => [...prev.slice(-4), {key: event.key, uid: Date.now()}]);
      }
    });

    return () => {
      stopSharing();
      socket.off("connect", onConnect);
      socket.off("viewer_joined");
      socket.off("viewer_left");
      socket.off("input_event");
      socket.disconnect();
    };
  }, []); // Only run once on mount

  const updateHostName = (newName: string) => {
     setHostName(newName);
     localStorage.setItem("sb_host_name", newName);
     if (isSharing) {
        socket.emit("register_host", { hostId, name: newName, pin, isSharing, settings });
     }
  };

  const startSharing = async () => {
    setErrorMsg(null);
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
        throw new Error("Screen sharing is not supported in this browser environment. If you are in Google AI Studio, please click the 'Open in New Tab' button above the preview.");
      }
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          frameRate: { ideal: settings.fps, max: settings.fps },
          width: { ideal: 1920 * settings.scale, max: 2560 }, // allow scalable
        },
        audio: {
          suppressLocalAudioPlayback: false,
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        } as any
      });
      
      streamRef.current = stream;
      
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
      }

      // Stream stops externally (e.g. Chrome "Stop Sharing" button)
      stream.getVideoTracks()[0].onended = () => {
        stopSharing();
      };

      // Register and broadcast presence
      setIsSharing(true);
      startBroadcasting(hostId, stream);
      
      socket.emit("register_host", { 
         hostId, 
         name: hostName, 
         pin, 
         isSharing: true, 
         settings 
      });
      
      // Map audio track and start MediaRecorder if exists
      const audioTracks = stream.getAudioTracks();
      if (audioTracks.length > 0) {
        try {
          const audioStream = new MediaStream([audioTracks[0]]);
          const options = { mimeType: 'audio/webm;codecs=opus' };
          if (MediaRecorder.isTypeSupported(options.mimeType)) {
            const recorder = new MediaRecorder(audioStream, options);
            recorder.ondataavailable = async (e) => {
              if (e.data.size > 0) {
                 const buffer = await e.data.arrayBuffer();
                 socket.emit("audio_chunk", { hostId, chunk: buffer });
              }
            };
            recorder.start(100); // 100ms chunks
            audioRecorderRef.current = recorder;
          }
        } catch (audioErr) {
          console.error("Audio recording failed to start:", audioErr);
        }
      }

    } catch (err: any) {
      console.error("Error sharing screen:", err);
      setErrorMsg(err.message || "Failed to share screen. Permission might be denied.");
    }
  };

  const startBroadcasting = (hid: string, stream: MediaStream) => {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    
    const track = stream.getVideoTracks()[0];
    
    let lastTime = performance.now();
    let frames = 0;
    let bytesSent = 0;
    
    const sendFrame = () => {
      if (!isSharing && !stream.active) return;
      
      const settingsRef = track.getSettings();
      if (settingsRef.width && settingsRef.height) {
        canvas.width = Math.floor(settingsRef.width * settings.scale);
        canvas.height = Math.floor(settingsRef.height * settings.scale);
        
        if (videoRef.current) {
          ctx.drawImage(videoRef.current, 0, 0, canvas.width, canvas.height);
          // MJPEG style websocket frame sending using WEBP
          const quality = settings.quality;
          const frameData = canvas.toDataURL("image/webp", quality);
          bytesSent += frameData.length;
          frames++;
          socket.emit("stream_frame", { hostId: hid, frame: frameData });
        }
      }
    };
    
    // FPS interval based loop
    const frameIntervalMs = 1000 / settings.fps;
    intervalRef.current = window.setInterval(sendFrame, frameIntervalMs);
    
    // Stats calculation loop
    const statInterval = window.setInterval(() => {
      const now = performance.now();
      const elapsed = (now - lastTime) / 1000;
      setStats({
        fps: Math.round(frames / elapsed),
        bandwithKbps: Math.round(((bytesSent * 8) / 1024) / elapsed)
      });
      frames = 0;
      bytesSent = 0;
      lastTime = now;
    }, 1000);
    
    // Store it alongside intervalRef to clear it later
    (intervalRef as any).statInterval = statInterval;
  };

  const stopSharing = () => {
    if (audioRecorderRef.current) {
      audioRecorderRef.current.stop();
      audioRecorderRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(t => t.stop());
      streamRef.current = null;
    }
    if (intervalRef.current) {
      clearInterval(intervalRef.current);
      clearInterval((intervalRef as any).statInterval);
      intervalRef.current = null;
    }
    socket.emit("stop_sharing");
    setIsSharing(false);
    setViewerCount(0);
    setStats({ fps: 0, bandwithKbps: 0 });
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  };

  return (
    <div className="min-h-screen p-6 xl:p-12 relative flex flex-col md:flex-row gap-6">
      <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-indigo-600/10 rounded-full blur-[128px] -z-10" />
      <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-rose-600/5 rounded-full blur-[128px] -z-10" />

      {/* Main Content */}
      <div className="flex-1 flex flex-col gap-6">
        <header className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex flex-col">
            <input 
               type="text" 
               value={hostName}
               onChange={(e) => updateHostName(e.target.value)}
               className="text-2xl font-semibold tracking-tight bg-transparent focus:outline-none focus:border-b border-indigo-500 hover:border-b border-white/20 transition-all text-white placeholder-neutral-500 h-9"
               placeholder="Enter PC Name"
            />
            <p className="text-sm text-neutral-400">Your device is discoverable when sharing is active.</p>
          </div>
          
          <div className="flex items-center gap-3">
            {isSharing ? (
              <button 
                onClick={stopSharing}
                className="flex items-center gap-2 bg-red-500/10 text-red-500 border border-red-500/20 px-4 py-2 rounded-xl text-sm font-medium hover:bg-red-500/20 transition-colors"
              >
                <Square className="w-4 h-4" /> Stop Sharing
              </button>
            ) : (
              <button 
                onClick={startSharing}
                className="flex items-center gap-2 bg-white text-black px-4 py-2 rounded-xl text-sm font-medium hover:bg-neutral-200 transition-colors shadow-lg shadow-white/5"
              >
                <MonitorPlay className="w-4 h-4" /> Start Sharing
              </button>
            )}
          </div>
        </header>

        {/* Live Preview Panel */}
        <div className="flex-1 min-h-[400px] relative bg-black/40 backdrop-blur-xl border border-white/10 rounded-3xl overflow-hidden flex flex-col shadow-2xl shadow-black/80">
          {!isSharing && (
            <div className="absolute inset-0 flex flex-col items-center justify-center text-neutral-500 z-10 p-8 text-center bg-black/40">
              <div className="w-16 h-16 rounded-full bg-white/5 flex items-center justify-center mb-4">
                <MonitorPlay className="w-6 h-6 text-white/50" />
              </div>
              <h3 className="text-lg font-medium text-white mb-2">Ready to broadcast</h3>
              <p className="text-sm max-w-sm mb-4">Click 'Start Sharing' to choose a window or screen. It will be seamlessly discovered by clients on the network.</p>
              
              {errorMsg && (
                 <div className="bg-red-500/10 border border-red-500/20 text-red-400 p-4 rounded-xl text-sm max-w-md">
                   {errorMsg}
                 </div>
              )}
            </div>
          )}
          <div className="relative w-full h-full flex items-center justify-center">
            <video 
              ref={videoRef} 
              autoPlay 
              muted 
              playsInline
              className={`max-w-full max-h-full object-contain ${!isSharing ? "opacity-0 absolute" : "opacity-100"}`}
            />
            
            {/* Visualizer for remote input */}
            {remotePointer && isSharing && (
              <div 
                className={`absolute w-4 h-4 rounded-full border shadow-lg pointer-events-none transform -translate-x-1/2 -translate-y-1/2 transition-all duration-75 z-50 flex items-center justify-center
                  ${remotePointer.button === 2 ? 'bg-blue-500/80 border-blue-200' : 'bg-red-500/80 border-white'}
                  ${remotePointer.state === 'down' || remotePointer.state === 'drag' ? 'scale-75' : 'scale-100 opacity-50'}
                `}
                style={{ left: `${remotePointer.x * 100}%`, top: `${remotePointer.y * 100}%` }}
              />
            )}
            
            {/* Keystrokes Log */}
            {remoteKeyLog.length > 0 && isSharing && (
               <div className="absolute bottom-6 left-6 flex gap-2 overflow-hidden max-w-full">
                 {remoteKeyLog.map(log => (
                   <div key={log.uid} className="bg-black/60 backdrop-blur text-white px-3 py-1.5 rounded-lg border border-white/20 font-mono text-sm animate-pulse whitespace-nowrap">
                     {log.key === " " ? "Space" : log.key}
                   </div>
                 ))}
               </div>
            )}
            
            {isSharing && (
              <div className="absolute top-4 left-4 right-4 bg-black/60 backdrop-blur px-4 py-3 rounded-xl border border-white/10 text-xs text-neutral-300 flex items-start gap-3 mt-12 md:mt-0">
                <Search className="w-5 h-5 shrink-0 text-indigo-400 mt-0.5" />
                <div>
                   <span className="font-medium text-white mb-1 block tracking-wide">Network Discovery Active</span>
                   Open the ScreenBridge app on any device format. It will auto-detect this PC. You no longer need to copy/paste IPs or links. Viewers authorize instantly using the Pairing Code.
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Side Panel (Settings & Stats) */}
      <div className="w-full md:w-80 flex flex-col gap-6 h-full">
        {/* Persistent Pairing Box */}
        <motion.div 
          className="bg-indigo-500/10 border border-indigo-500/20 p-6 rounded-3xl relative overflow-hidden"
        >
          <div className="absolute -right-4 -top-4 text-indigo-400/10">
             <Lock className="w-32 h-32" />
          </div>
          
          <div className="relative z-10">
             <div className="flex justify-between items-center mb-6">
                <h3 className="text-sm font-semibold tracking-wider uppercase text-indigo-300/80">Pairing Code</h3>
                <div className={`flex items-center gap-1.5 px-2 py-1 rounded-full text-xs font-semibold uppercase tracking-wider
                  ${isSharing ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/10 text-neutral-400'}
                `}>
                  <span className={`w-1.5 h-1.5 rounded-full ${isSharing ? 'bg-emerald-400 animate-pulse' : 'bg-neutral-500'}`} />
                  {isSharing ? 'Live' : 'Offline'}
                </div>
             </div>
             
             <div className="flex justify-center items-center gap-3 mb-6">
                 {pin.split('').map((char, i) => (
                    <div key={i} className="w-12 h-14 bg-black/40 border border-indigo-500/30 rounded-xl flex items-center justify-center text-2xl font-mono font-bold text-white shadow-inner shadow-black">
                       {char}
                    </div>
                 ))}
             </div>
             
             <div className="bg-black/20 p-3 rounded-xl border border-white/5 flex items-center gap-3">
                <div className="p-2 bg-indigo-500/20 rounded-lg">
                   <Users className="w-4 h-4 text-indigo-300" />
                </div>
                <div>
                  <div className="text-[10px] text-neutral-400 tracking-widest uppercase font-semibold">Active Viewers</div>
                  <div className="font-mono text-lg font-medium leading-none mt-0.5">{viewerCount}</div>
                </div>
             </div>
          </div>
        </motion.div>

        <div className="bg-white/5 border border-white/10 p-5 rounded-3xl flex-1 flex flex-col gap-6 backdrop-blur-xl">
          <div className="flex items-center gap-2 border-b border-white/10 pb-4">
            <Settings className="w-4 h-4 text-neutral-400" />
            <h2 className="text-sm font-medium">Stream Settings</h2>
          </div>

          <div className="space-y-5">
            <div className="space-y-3">
              <div className="flex justify-between text-sm">
                <span className="text-neutral-400">Target Framerate</span>
                <span className="font-mono text-neutral-200">{settings.fps} FPS</span>
              </div>
              <input 
                type="range" 
                min="5" max="30" step="5"
                value={settings.fps}
                onChange={e => setSettings(s => ({ ...s, fps: parseInt(e.target.value) }))}
                className="w-full accent-indigo-500 h-1.5 bg-white/10 rounded-full appearance-none cursor-pointer"
                disabled={isSharing}
              />
            </div>

            <div className="space-y-3">
              <div className="flex justify-between text-sm">
                <span className="text-neutral-400">Image Quality (WebP)</span>
                <span className="font-mono text-neutral-200">{Math.round(settings.quality * 100)}%</span>
              </div>
              <input 
                type="range" 
                min="0.1" max="1" step="0.1"
                value={settings.quality}
                onChange={e => setSettings(s => ({ ...s, quality: parseFloat(e.target.value) }))}
                className="w-full accent-indigo-500 h-1.5 bg-white/10 rounded-full appearance-none cursor-pointer"
              />
            </div>

            <div className="space-y-3">
              <div className="flex justify-between text-sm">
                <span className="text-neutral-400">Resolution Scale</span>
                <span className="font-mono text-neutral-200">{settings.scale}x</span>
              </div>
              <input 
                type="range" 
                min="0.25" max="1" step="0.25"
                value={settings.scale}
                onChange={e => setSettings(s => ({ ...s, scale: parseFloat(e.target.value) }))}
                className="w-full accent-indigo-500 h-1.5 bg-white/10 rounded-full appearance-none cursor-pointer"
                disabled={isSharing}
              />
            </div>
          </div>
        </div>

        {/* Live Stats */}
        <div className="bg-white/5 border border-white/10 p-5 rounded-3xl backdrop-blur-xl">
           <div className="flex items-center gap-2 border-b border-white/10 pb-4 mb-4">
            <Activity className="w-4 h-4 text-neutral-400" />
            <h2 className="text-sm font-medium">Live Telemetry</h2>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="bg-black/40 border border-white/5 p-3 rounded-2xl flex flex-col gap-1">
              <span className="text-[10px] uppercase tracking-wider font-semibold text-neutral-500">Real FPS</span>
              <span className="font-mono text-lg text-white">{stats.fps}</span>
            </div>
            <div className="bg-black/40 border border-white/5 p-3 rounded-2xl flex flex-col gap-1">
              <span className="text-[10px] uppercase tracking-wider font-semibold text-neutral-500">Uplink</span>
              <span className="font-mono text-lg text-white">{stats.bandwithKbps} <span className="text-[10px] text-neutral-400">kbps</span></span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
