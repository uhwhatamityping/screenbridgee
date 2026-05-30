import React, { useEffect, useState, useRef } from "react";
import { MonitorSmartphone, ArrowRight, Signal, Monitor, Lock, Loader2, RefreshCcw } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { motion, AnimatePresence } from "motion/react";
import { socket } from "../socket";

export default function Landing() {
  const navigate = useNavigate();
  const [hosts, setHosts] = useState<{id: string, name: string}[]>([]);
  const [isScanning, setIsScanning] = useState(true);
  const [selectedHost, setSelectedHost] = useState<{id: string, name: string} | null>(null);
  const [pin, setPin] = useState(["", "", "", ""]);
  const [isPairing, setIsPairing] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");
  
  const pinRefs = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    socket.connect();
    
    const scan = () => {
      setIsScanning(true);
      socket.emit("get_hosts", (available: any[]) => {
        setHosts(available);
        setIsScanning(false);
      });
    };
    
    scan();
    
    socket.on("hosts_updated", scan);
    
    return () => {
      socket.off("hosts_updated", scan);
    };
  }, []);

  const handleSelectHost = (host: {id: string, name: string}) => {
    setErrorMsg("");
    // Check if we already have a token
    const token = localStorage.getItem(`host_token_${host.id}`);
    if (token) {
      navigate(`/view/${host.id}`);
    } else {
      setSelectedHost(host);
    }
  };
  
  const handlePinChange = (index: number, value: string) => {
    if (!/^\d*$/.test(value)) return;
    
    const newPin = [...pin];
    newPin[index] = value.substring(value.length - 1);
    setPin(newPin);
    
    if (value && index < 3) {
      pinRefs.current[index + 1]?.focus();
    }
    
    if (newPin.every(p => p.length === 1)) {
       submitPairing(newPin.join(''));
    }
  };
  
  const handlePinKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Backspace" && !pin[index] && index > 0) {
      pinRefs.current[index - 1]?.focus();
    }
  };

  const submitPairing = (fullPin: string) => {
    if (!selectedHost) return;
    setIsPairing(true);
    setErrorMsg("");
    
    socket.emit("pair", { hostId: selectedHost.id, pin: fullPin }, (res: any) => {
       setIsPairing(false);
       if (res.success) {
         localStorage.setItem(`host_token_${selectedHost.id}`, res.token);
         navigate(`/view/${selectedHost.id}`);
       } else {
         setErrorMsg(res.error || "Pairing failed");
         setPin(["", "", "", ""]);
         pinRefs.current[0]?.focus();
       }
    });
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center p-6 relative overflow-hidden">
      {/* Background elements */}
      <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-indigo-600/20 rounded-full blur-[128px] -z-10" />
      <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-rose-600/10 rounded-full blur-[128px] -z-10" />

      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: "easeOut" }}
        className="max-w-md w-full glass-card overflow-hidden rounded-3xl border border-white/5 bg-white/5 backdrop-blur-xl shadow-2xl flex flex-col"
      >
        <div className="p-8 pb-6 flex flex-col items-center text-center space-y-4">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-tr from-indigo-500 to-sky-400 flex items-center justify-center shadow-lg shadow-indigo-500/20">
            <MonitorSmartphone className="w-8 h-8 text-white" strokeWidth={2} />
          </div>
          
          <div className="space-y-1">
            <h1 className="text-2xl font-semibold tracking-tight text-white">ScreenBridge</h1>
            <p className="text-neutral-400 text-sm">Discover and control devices instantly.</p>
          </div>
        </div>
        
        <AnimatePresence mode="wait">
          {!selectedHost ? (
            <motion.div 
               key="discovery"
               initial={{ opacity: 0, x: -20 }}
               animate={{ opacity: 1, x: 0 }}
               exit={{ opacity: 0, x: -20 }}
               className="px-8 pb-8 flex flex-col"
            >
              <div className="flex items-center justify-between mb-4 mt-2">
                <span className="text-xs font-semibold text-neutral-400 uppercase tracking-widest">Available PCs</span>
                {isScanning && <Signal className="w-4 h-4 text-indigo-400 animate-pulse" />}
              </div>
              
              <div className="space-y-3 min-h-[140px] max-h-[300px] overflow-y-auto pr-2 custom-scroll">
                {hosts.length === 0 ? (
                  <div className="flex flex-col items-center justify-center h-32 border border-dashed border-white/10 rounded-2xl text-neutral-500 bg-black/20">
                     <RefreshCcw className={`w-5 h-5 mb-2 ${isScanning ? 'animate-spin' : ''}`} />
                     <span className="text-sm">No nearby hosts found</span>
                  </div>
                ) : (
                  hosts.map(host => (
                    <button 
                      key={host.id}
                      onClick={() => handleSelectHost(host)}
                      className="w-full flex items-center justify-between p-4 bg-white/5 hover:bg-white/10 border border-white/10 hover:border-indigo-500/50 rounded-2xl transition-all group"
                    >
                      <div className="flex items-center gap-3">
                         <div className="p-2 bg-indigo-500/20 text-indigo-300 rounded-xl">
                            <Monitor className="w-5 h-5" />
                         </div>
                         <span className="font-medium text-white group-hover:text-indigo-100 transition-colors">{host.name}</span>
                      </div>
                      <ArrowRight className="w-4 h-4 text-neutral-400 group-hover:text-white group-hover:translate-x-1 transition-all" />
                    </button>
                  ))
                )}
              </div>
              
              <div className="mt-8 pt-6 border-t border-white/10 gap-4 flex flex-col items-center">
                 <button
                    onClick={() => navigate("/host")}
                    className="group w-full font-medium py-3.5 px-6 rounded-xl hover:bg-white/10 transition-colors text-sm text-neutral-300 border border-white/10 flex items-center justify-center gap-2"
                  >
                    <span>Host this PC</span>
                  </button>
              </div>
            </motion.div>
          ) : (
             <motion.div 
               key="pairing"
               initial={{ opacity: 0, x: 20 }}
               animate={{ opacity: 1, x: 0 }}
               exit={{ opacity: 0, x: 20 }}
               className="px-8 pb-8 flex flex-col items-center text-center max-w-sm mx-auto"
            >
               <div className="p-3 bg-indigo-500/20 text-indigo-300 rounded-2xl mb-4">
                  <Lock className="w-6 h-6" />
               </div>
               <h2 className="text-xl font-medium text-white mb-2">Pair to {selectedHost.name}</h2>
               <p className="text-sm text-neutral-400 mb-6">Enter the 4-digit code shown on the host device to securely connect.</p>
               
               <div className="flex gap-3 mb-2 justify-center">
                 {pin.map((digit, i) => (
                   <input
                     key={i}
                     ref={el => pinRefs.current[i] = el}
                     type="text"
                     inputMode="numeric"
                     pattern="\d*"
                     value={digit}
                     onChange={e => handlePinChange(i, e.target.value)}
                     onKeyDown={e => handlePinKeyDown(i, e)}
                     className="w-12 h-14 bg-black/40 border border-white/10 rounded-xl text-center text-xl font-mono text-white focus:outline-none focus:border-indigo-500 focus:ring-1 focus:ring-indigo-500 transition-all font-semibold"
                     disabled={isPairing}
                   />
                 ))}
               </div>
               
               <div className="h-6 mt-2 mb-4">
                 {errorMsg && <p className="text-xs text-red-400 font-medium animate-pulse">{errorMsg}</p>}
                 {isPairing && <p className="text-xs text-indigo-400 font-medium flex items-center justify-center gap-1"><Loader2 className="w-3 h-3 animate-spin"/> Verifying...</p>}
               </div>
               
               <button 
                 onClick={() => {
                   setSelectedHost(null);
                   setPin(["", "", "", ""]);
                   setErrorMsg("");
                 }}
                 className="text-xs text-neutral-500 hover:text-white transition-colors py-2 px-4"
               >
                 Go Back
               </button>
            </motion.div>
          )}
        </AnimatePresence>
      </motion.div>
    </div>
  );
}
