/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { BrowserRouter, Routes, Route } from "react-router-dom";
import Dashboard from "./components/Dashboard";
import Viewer from "./components/Viewer";
import Landing from "./components/Landing";

export default function App() {
  return (
    <BrowserRouter>
      <div className="min-h-screen bg-neutral-950 text-neutral-50 font-sans selection:bg-indigo-500/30">
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/host" element={<Dashboard />} />
          <Route path="/view/:sessionId" element={<Viewer />} />
        </Routes>
      </div>
    </BrowserRouter>
  );
}
