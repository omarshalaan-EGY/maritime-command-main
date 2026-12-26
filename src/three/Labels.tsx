"use client";
// Vessel labels as plain DOM positioned by projecting interpolated poses each frame (cheaper than per-label React roots).
import { useFrame } from "@react-three/fiber";
import { Vector3 } from "three";
import { engine, useSim } from "@/sim/store";
import { RISK_COLOR, deg3 } from "@/ui/format";
import { magnification } from "./Vessels";

const els = new Map<string, HTMLDivElement>();
const v = new Vector3();

export function LabelProjector() {
  useFrame(({ camera, size }) => {
    const st = useSim.getState();
    const show = st.layers.labels;
    for (const [i, p] of engine.sim.poses(engine.time).entries()) {
      const el = els.get(p.id);
      if (!el) continue;
      v.set(p.x, 0, -p.y);
      v.y = 24 * magnification(camera.position.distanceTo(v)) + 12;
      v.project(camera);
      if (!show || (i === 0 && st.cameraMode === "bridge") || v.z > 1 || Math.abs(v.x) > 1.2 || Math.abs(v.y) > 1.2) {
        el.style.display = "none";
        continue;
      }
      el.style.display = "";
      el.style.transform = `translate(${((v.x + 1) / 2) * size.width}px, ${((1 - v.y) / 2) * size.height}px) translate(-50%, -100%)`;
    }
  });
  return null;
}

export function VesselLabels() {
  const step = useSim((s) => s.step);
  const select = useSim((s) => s.select);
  useSim((s) => s.revision);
  const snap = engine.sim.at(step);
  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden">
      {snap.vessels.map((ves, i) => {
        // label sits on the real ship; values come from its radar/AIS track (association as on an ARPA overlay)
        const a = snap.assessments.find((x) => x.vesselId === ves.id);
        const c = i === 0 ? "#38e1ff" : a ? RISK_COLOR[a.risk] : "#5f7d99";
        return (
          <div
            key={ves.id}
            ref={(el) => {
              if (el) els.set(ves.id, el);
              else els.delete(ves.id);
            }}
            onClick={() => select(ves.id)}
            className="vessel-tag pointer-events-auto absolute top-0 left-0 cursor-pointer"
            style={{ borderColor: c, display: "none" }}
          >
            <span className="dot" style={{ background: c }} />
            <b>{ves.name}</b>
            <span>
              {i === 0 ? `${deg3(snap.own.heading)} · ${snap.own.speed.toFixed(1)} kn` : a ? `${deg3(a.course)} · ${a.speed.toFixed(1)} kn` : "no track"}
            </span>
          </div>
        );
      })}
    </div>
  );
}
