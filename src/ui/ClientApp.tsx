"use client";
import dynamic from "next/dynamic";

// The simulator is browser-only (WebGL, rAF clock); skip prerendering.
const App = dynamic(() => import("./App"), {
  ssr: false,
  loading: () => (
    <div className="grid h-screen place-items-center bg-abyss text-mist">
      <div className="lbl animate-pulse">Initialising Maritime Command…</div>
    </div>
  ),
});

export default function ClientApp() {
  return <App />;
}
