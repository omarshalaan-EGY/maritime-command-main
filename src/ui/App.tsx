"use client";
import dynamic from "next/dynamic";
import { useEffect } from "react";
import { startClock, useSim } from "@/sim/store";
import { Analytics } from "./Analytics";
import { audio } from "./audio";
import { Briefing, ChallengeModal } from "./Challenge";
import { ControlBar } from "./ControlBar";
import { DemoCaption, DemoDirector, gotoBeat, startDemo, stopDemo } from "./Demo";
import { IntelPanel } from "./IntelPanel";
import { ScenarioEditor } from "./ScenarioEditor";
import { SensorControl } from "./SensorControl";
import { SensorHealth } from "./SensorHealth";
import { AlarmCenter, ThreatConsole } from "./ThreatConsole";
import { TopBar } from "./TopBar";
import { TrainingPanel } from "./TrainingPanel";
import { VesselPanel } from "./VesselPanel";
import { ViewportOverlay } from "./ViewportOverlay";

const Scene = dynamic(() => import("@/three/Scene"), { ssr: false });

export const toggleFullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => undefined);

function PresenterStrip() {
  const beat = useSim((s) => s.demoBeat);
  const playing = useSim((s) => s.playing);
  const toggle = useSim((s) => s.toggle);
  return (
    <div className="pointer-events-auto absolute top-3 left-3 flex items-center gap-1 rounded-lg border border-white/10 bg-black/40 p-1 backdrop-blur">
      {beat !== null && (
        <>
          <button className="btn h-7 !px-2" onClick={() => gotoBeat(beat - 1)} title="Previous beat (PageUp)">
            ◀
          </button>
          <button className="btn h-7 !px-2" onClick={() => gotoBeat(beat + 1)} title="Next beat (PageDown)">
            ▶
          </button>
        </>
      )}
      <button className="btn h-7 w-9" onClick={toggle} title="Play / pause (Space)">
        {playing ? "❚❚" : "▶"}
      </button>
      <button className="btn h-7" onClick={toggleFullscreen} title="Fullscreen (F)">
        ⛶
      </button>
      <button className="btn h-7" onClick={() => (beat !== null ? stopDemo() : useSim.getState().togglePresentation(false))} title="Exit (Esc)">
        EXIT
      </button>
    </div>
  );
}

export default function App() {
  const view = useSim((s) => s.view);
  const presentation = useSim((s) => s.presentation);
  useEffect(() => startClock(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.("input, select, textarea")) return;
      const s = useSim.getState();
      if (e.code === "Space") {
        e.preventDefault();
        s.toggle();
      } else if (e.key === "ArrowRight") s.stepBy(e.shiftKey ? 30 : 1);
      else if (e.key === "ArrowLeft") s.stepBy(e.shiftKey ? -30 : -1);
      else if (e.key === "1") s.setCamera("tactical");
      else if (e.key === "2") s.setCamera("follow");
      else if (e.key === "3") s.setCamera("bridge");
      else if (e.key === "4") s.setCamera("free");
      else if ((e.key === "PageDown" || e.key === "n") && s.demoBeat !== null) gotoBeat(s.demoBeat + 1);
      else if ((e.key === "PageUp" || e.key === "b") && s.demoBeat !== null) gotoBeat(s.demoBeat - 1);
      else if (e.key === "Escape") {
        if (s.demoBeat !== null) stopDemo();
        else s.togglePresentation(false);
      } else if (e.key === "p") s.togglePresentation();
      else if (e.key === "t") s.toggleConsole();
      else if (e.key === "m") audio.setMuted(!audio.muted);
      else if (e.key === "f") void toggleFullscreen();
      else if (e.key === "d" && s.demoBeat === null) startDemo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // presentation mode collapses the panels with CSS only, so the 3D canvas is never remounted
  return (
    <div className={`grid h-screen w-screen overflow-hidden bg-abyss bg-[radial-gradient(ellipse_at_top,rgba(25,70,120,0.18),transparent_60%)] ${presentation ? "grid-rows-[minmax(0,1fr)]" : "grid-rows-[50px_minmax(0,1fr)_auto]"}`}>
      <div className={presentation ? "hidden" : "contents"}>
        <TopBar />
      </div>
      <div className={`relative grid min-h-0 grid-rows-[minmax(0,1fr)] ${presentation ? "grid-cols-[0_minmax(0,1fr)_0]" : "grid-cols-[minmax(260px,300px)_minmax(0,1fr)_minmax(290px,340px)] gap-2 px-2 pt-2"}`}>
        <aside className={`col-start-1 row-start-1 min-h-0 flex-col gap-2 ${presentation ? "hidden" : "flex"}`}>{view === "editor" ? <ScenarioEditor /> : view === "training" ? <TrainingPanel /> : view === "sensors" ? <SensorControl /> : <VesselPanel />}</aside>
        <main className={`relative col-start-2 row-start-1 min-h-0 overflow-hidden ${presentation ? "" : "glass rounded-lg"}`}>
          <Scene active={view !== "analytics" || presentation} />
          <ViewportOverlay />
          <DemoCaption />
          <AlarmCenter />
          <ThreatConsole />
          {presentation && <PresenterStrip />}
        </main>
        <aside className={`col-start-3 row-start-1 min-h-0 flex-col gap-2 ${presentation ? "hidden" : "flex"}`}>{view === "sensors" ? <SensorHealth /> : <IntelPanel />}</aside>
        {view === "analytics" && !presentation && (
          <div className="z-10 col-start-2 col-end-4 row-start-1 min-h-0">
            <Analytics />
          </div>
        )}
      </div>
      <div className={presentation ? "hidden" : "contents"}>
        <ControlBar />
      </div>
      <DemoDirector />
      <ChallengeModal />
      <Briefing />
    </div>
  );
}
