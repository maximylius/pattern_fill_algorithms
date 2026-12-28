// npm install framer-motion lucide-react
import React, { useState, useRef } from "react";
import { motion, AnimatePresence, useMotionValue } from "framer-motion";
import { Layers, X, GripVertical, Minimize2, MessageSquare, Bot, Settings, HelpCircle } from "lucide-react";

// --- Configuration Constants ---
const BUBBLE_SIZE = 60;
const BUBBLE_GAP = 12;
const HOTZONE_WIDTH = 200; // Pixels on the right edge that trigger squeezing

// Initial Mock Data for our panels/bubbles
const INITIAL_PANELS = [
  { id: "ai-assistant", title: "AI Bot", icon: Bot, color: "from-blue-500 to-indigo-600", isMinimized: false, x: 100, y: 150 },
  { id: "chat", title: "Messages", icon: MessageSquare, color: "from-emerald-500 to-teal-600", isMinimized: true, x: 200, y: 300 },
  { id: "settings", title: "Settings", icon: Settings, color: "from-purple-500 to-pink-600", isMinimized: false, x: 300, y: 450 },
];

export default function App() {
  const [panels, setPanels] = useState(INITIAL_PANELS);
  
  // Track dragging state for the bubble reordering system
  const [activeDraggedBubbleId, setActiveDraggedBubbleId] = useState(null);
  const [bubbleOrder, setBubbleOrder] = useState(INITIAL_PANELS.map(p => p.id));
  const [draggedBubbleY, setDraggedBubbleY] = useState(0);

  // Track panel states for the squeezing mechanics
  const [squeezingPanelId, setSqueezingPanelId] = useState(null);
  const [squeezeProgress, setSqueezeProgress] = useState(0); // 0 to 1

  const containerRef = useRef(null);

  // --- Helper: Calculate Bubble Stack Positions ---
  const getBubbleTargetY = (panelId) => {
    const minimizedCount = panels.filter(p => p.isMinimized).length;
    const indexInOrder = bubbleOrder.filter(id => panels.find(p => p.id === id).isMinimized).indexOf(panelId);
    
    if (indexInOrder === -1) return 0;
    
    // Center the stack vertically on the right side of the screen
    const totalStackHeight = (minimizedCount * BUBBLE_SIZE) + ((minimizedCount - 1) * BUBBLE_GAP);
    const screenHeight = typeof window !== "undefined" ? window.innerHeight : 800;
    const startY = (screenHeight - totalStackHeight) / 2;
    
    return startY + indexInOrder * (BUBBLE_SIZE + BUBBLE_GAP);
  };

  // --- Actions ---
  const minimizePanel = (id) => {
    setPanels(prev => prev.map(p => p.id === id ? { ...p, isMinimized: true } : p));
  };

  const expandPanel = (id) => {
    setPanels(prev => prev.map(p => p.id === id ? { ...p, isMinimized: false, x: window.innerWidth - 450, y: getBubbleTargetY(id) - 100 } : p));
  };

  // --- Reordering Logic during Bubble Drag ---
  const handleBubbleDrag = (id, info) => {
    setDraggedBubbleY(info.point.y);
    const minimizedBubbles = bubbleOrder.filter(pId => panels.find(p => p.id === pId).isMinimized);
    
    // Find which slot the cursor is currently hovering closest to
    let closestIndex = minimizedBubbles.indexOf(id);
    let minDistance = Infinity;

    minimizedBubbles.forEach((pId, idx) => {
      if (pId === id) return;
      const slotY = getBubbleTargetY(pId);
      const distance = Math.abs(info.point.y - (slotY + BUBBLE_SIZE / 2));
      if (distance < minDistance && distance < BUBBLE_SIZE) {
        minDistance = distance;
        closestIndex = idx;
      }
    });

    const currentIndex = minimizedBubbles.indexOf(id);
    if (closestIndex !== currentIndex && closestIndex !== -1) {
      // Rearrange the global bubble order array to trigger fluid shifting layout animations
      const newOrder = [...bubbleOrder];
      const actualCurrentIdx = newOrder.indexOf(id);
      const actualTargetIdx = newOrder.indexOf(minimizedBubbles[closestIndex]);
      
      newOrder.splice(actualCurrentIdx, 1);
      newOrder.splice(actualTargetIdx, 0, id);
      setBubbleOrder(newOrder);
    }
  };

  return (
    <div ref={containerRef} className="relative w-screen h-screen overflow-hidden bg-slate-950 text-slate-100 font-sans select-none">
      
      {/* Background Graphic Grid */}
      <div className="absolute inset-0 bg-[linear-gradient(to_right,#0f172a_1px,transparent_1px),linear-gradient(to_bottom,#0f172a_1px,transparent_1px)] bg-[size:4rem_4rem] [mask-image:radial-gradient(ellipse_60%_50%_at_50%_0%,#000_70%,transparent_100%)]" />
      
      {/* --- INVISIBLE HOTZONE INDICATOR --- */}
      <div 
        className={`absolute right-0 top-0 h-full border-l transition-all duration-300 pointer-events-none z-10 ${
          squeezingPanelId ? "bg-indigo-500/5 border-indigo-500/30 w-[200px]" : "border-transparent w-0"
        }`}
      >
        {squeezingPanelId && (
          <div className="absolute inset-y-0 left-4 flex flex-col justify-center items-start text-xs font-semibold tracking-wider text-indigo-400 uppercase animate-pulse">
            <span>Squeeze Zone</span>
            <span className="text-[10px] text-slate-500 mt-1">Cross 50% to collapse</span>
          </div>
        )}
      </div>

      {/* --- GHOST BUBBLE PREVIEW --- */}
      <AnimatePresence>
        {squeezingPanelId && squeezeProgress > 0.5 && (
          <motion.div
            initial={{ opacity: 0, scale: 0.8, x: 20 }}
            animate={{ opacity: 0.4, scale: 1, x: 0 }}
            exit={{ opacity: 0, scale: 0.8 }}
            className="absolute right-3 border-2 border-dashed border-indigo-400 rounded-2xl flex items-center justify-center z-20 bg-indigo-500/10"
            style={{
              width: BUBBLE_SIZE,
              height: BUBBLE_SIZE,
              top: getBubbleTargetY(squeezingPanelId),
            }}
          >
            {React.createElement(panels.find(p => p.id === squeezingPanelId).icon, { className: "w-5 h-5 text-indigo-400 animate-bounce" })}
          </motion.div>
        )}
      </AnimatePresence>

      {/* --- FLOATING PANELS LAYER --- */}
      {panels.map((panel) => {
        if (panel.isMinimized) return null;

        const isCurrentlySqueezing = squeezingPanelId === panel.id;
        // Base dimensions of our simple panel mockup
        const baseWidth = 320;
        const baseHeight = 200;

        return (
          <motion.div
            key={panel.id}
            drag
            dragMomentum={true}
            dragTransition={{ power: 0.2, bounceStiffness: 200, bounceDamping: 15 }}
            // Bound inside screen viewport margins
            dragConstraints={{ left: 20, top: 20, right: window.innerWidth - 340, bottom: window.innerHeight - 220 }}
            initial={{ x: panel.x, y: panel.y, opacity: 0, scale: 0.9 }}
            animate={{ 
              opacity: 1, 
              scale: 1,
              // When actively squeezing via mouse input, we manually clamp the width via inline state overriding
              width: isCurrentlySqueezing ? Math.max(BUBBLE_SIZE + 20, baseWidth * (1 - squeezeProgress)) : baseWidth,
            }}
            style={{ x: panel.x, y: panel.y }}
            onDrag={(event, info) => {
              const screenWidth = window.innerWidth;
              const cursorX = info.point.x;
              const distanceToEdge = screenWidth - cursorX;

              // Check if cursor entered the Spring Hotzone on the right edge
              if (distanceToEdge <= HOTZONE_WIDTH) {
                setSqueezingPanelId(panel.id);
                // Calculate normalized penetration progress (0 = entering zone, 1 = touching edge)
                const progress = 1 - (distanceToEdge / HOTZONE_WIDTH);
                setSqueezeProgress(progress);
              } else {
                if (isCurrentlySqueezing) {
                  setSqueezingPanelId(null);
                  setSqueezeProgress(0);
                }
              }
            }}
            onDragEnd={(event, info) => {
              const screenWidth = window.innerWidth;
              const cursorX = info.point.x;
              const velocityX = info.velocity.x;

              // Rule 1: High Velocity Toss towards the right edge triggers auto-minimize
              if (velocityX > 600 && cursorX > screenWidth - 350) {
                minimizePanel(panel.id);
              } 
              // Rule 2: If slow-dragged and released past the 50% squish threshold
              else if (squeezingPanelId === panel.id && squeezeProgress > 0.5) {
                minimizePanel(panel.id);
              }
              // Otherwise, update persistent canvas coordinates
              else {
                setPanels(prev => prev.map(p => p.id === panel.id ? { ...p, x: info.point.x - 160, y: info.point.y - 20 } : p));
              }
              setSqueezingPanelId(null);
              setSqueezeProgress(0);
            }}
            className={`absolute rounded-2xl bg-slate-900 border overflow-hidden shadow-2xl flex flex-col z-30 touch-none transition-shadow ${
              isCurrentlySqueezing 
                ? squeezeProgress > 0.5 
                  ? "border-indigo-500 shadow-indigo-500/20 ring-2 ring-indigo-500/30" 
                  : "border-slate-700 shadow-black"
                : "border-slate-800 shadow-black"
            }`}
            style={{ height: baseHeight }}
          >
            {/* Panel Header (Becomes the structural center of the Bubble on warp) */}
            <div className={`p-4 bg-gradient-to-r ${panel.color} flex items-center justify-between cursor-grab active:cursor-grabbing text-white`}>
              <div className="flex items-center gap-3 min-w-0">
                <panel.icon className="w-5 h-5 flex-shrink-0" />
                <span className="font-medium tracking-wide text-sm truncate">{panel.title}</span>
              </div>
              <div className="flex items-center gap-1 opacity-80 hover:opacity-100 transition-opacity">
                <button 
                  onClick={() => minimizePanel(panel.id)} 
                  className="p-1 rounded hover:bg-white/10 transition-colors"
                >
                  <Minimize2 className="w-4 h-4" />
                </button>
              </div>
            </div>
            {/* Panel Content Body */}
            <div className="p-4 flex-grow">
              <span className="text-lg font-semibold tracking-tight text-slate-200">Hello World</span>
              <p className="text-xs text-slate-500 mt-1 max-w-[80%] truncate">
                {isCurrentlySqueezing ? "Squishing Content..." : "Drag me to the edge or toss me!"}
              </p>
            </div>
          </motion.div>
        );
      })}

      {/* --- MINIMIZED BUBBLES STACK LAYER --- */}
      <div className="absolute right-3 top-0 h-full pointer-events-none flex items-center z-40">
        <div className="relative h-full w-[60px]">
          {panels.map((panel) => {
            if (!panel.isMinimized) return null;

            const isBeingDragged = activeDraggedBubbleId === panel.id;
            const targetY = getBubbleTargetY(panel.id);

            return (
              <motion.div
                key={panel.id}
                layoutId={`panel-warp-${panel.id}`} // Fluid layout animations cross-component
                drag="Y"
                onDragStart={() => setActiveDraggedBubbleId(panel.id)}
                onDrag={(event, info) => handleBubbleDrag(panel.id, info)}
                onDragEnd={() => setActiveDraggedBubbleId(null)}
                // Snapping Spring Physics configuration
                animate={{
                  y: isBeingDragged ? draggedBubbleY - BUBBLE_SIZE / 2 : targetY,
                  x: 0,
                  scale: isBeingDragged ? 1.1 : 1,
                  zIndex: isBeingDragged ? 50 : 40,
                }}
                transition={{
                  type: "spring",
                  stiffness: 350,
                  damping: 25,
                  mass: 0.8
                }}
                className={`absolute pointer-events-auto rounded-2xl bg-gradient-to-br ${panel.color} text-white shadow-lg cursor-grab active:cursor-grabbing flex items-center justify-center group`}
                style={{
                  width: BUBBLE_SIZE,
                  height: BUBBLE_SIZE,
                }}
                onClick={() => {
                  // Prevent expanding if the user was dragging it
                  if (!isBeingDragged) expandPanel(panel.id);
                }}
                whileHover={{ scale: 1.08 }}
                whileTap={{ scale: 0.95 }}
              >
                {/* Visual indicator handle on hover inside bubble */}
                <div className="absolute -left-1 opacity-0 group-hover:opacity-40 transition-opacity">
                  <GripVertical className="w-3 h-3" />
                </div>

                {/* Persistent Title Icon Anchor */}
                <panel.icon className="w-6 h-6 drop-shadow" />

                {/* Tooltip on Hover */}
                <div className="absolute right-16 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800 text-xs font-medium text-slate-200 opacity-0 scale-95 origin-right group-hover:opacity-100 group-hover:scale-100 transition-all pointer-events-none shadow-xl shadow-black/40 whitespace-nowrap">
                  {panel.title}
                </div>
              </motion.div>
            );
          })}
        </div>
      </div>

      {/* Instruction Overlay Dashboard */}
      <div className="absolute bottom-6 left-6 max-w-sm p-5 rounded-2xl bg-slate-900/80 border border-slate-800/80 backdrop-blur-md shadow-xl text-slate-400 text-xs z-50 space-y-3">
        <div className="flex items-center gap-2 text-slate-200 font-medium text-sm">
          <Layers className="w-4 h-4 text-indigo-400" />
          <span>Interactive Playground Controls</span>
        </div>
        <ul className="space-y-1.5 list-disc list-inside">
          <li><strong className="text-slate-300">Toss:</strong> Drag open panels quickly toward the right wall to snap collapse.</li>
          <li><strong className="text-slate-300">Squeeze:</strong> Push panel slowly into right edge until ghost bubble appears, then release.</li>
          <li><strong className="text-slate-300">Reorder Stack:</strong> Drag a minimized bubble vertically over others to watch them shift dynamically.</li>
        </ul>
      </div>
    </div>
  );
}


