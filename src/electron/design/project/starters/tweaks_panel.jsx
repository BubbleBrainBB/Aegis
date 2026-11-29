/**
 * tweaks_panel.jsx: reactive design tweaks wired directly into Aegis Studio's
 * right-side Tweaks inspector (with an optional fallback button when opened
 * standalone in a browser).
 *
 * Load after React, ReactDOM and Babel:
 *   <script type="text/babel" src="tweaks_panel.jsx"></script>
 * Exports useTweaks and TweaksPanel to window.
 *
 * Put defaults inside an EDITMODE-BEGIN / EDITMODE-END comment block so Aegis persists user edits to disk:
 *   const TWEAK_DEFAULTS = { accent: "#d94e34", density: "comfortable", showWave: true };
 *
 * In your root component:
 *   function App() {
 *     const [tweaks, setTweaks] = useTweaks(TWEAK_DEFAULTS);
 *     return (
 *       <div style={{ "--accent": tweaks.accent }}>
 *         ...
 *         <TweaksPanel values={tweaks} onChange={setTweaks} />
 *       </div>
 *     );
 *   }
 */
(() => {
  const { useState, useEffect, useCallback } = React;

  function useTweaks(defaults) {
    const [values, setValues] = useState(() => Object.assign({}, defaults || {}));

    useEffect(() => {
      if (window.__aegisTweaks && typeof window.__aegisTweaks.register === "function") {
        window.__aegisTweaks.register(defaults || {}, (next) => {
          setValues((prev) => Object.assign({}, prev, next));
        });
      }
      const onEvent = (e) => {
        if (e && e.detail && typeof e.detail === "object") {
          setValues((prev) => Object.assign({}, prev, e.detail));
        }
      };
      window.addEventListener("aegis:tweaks", onEvent);
      return () => window.removeEventListener("aegis:tweaks", onEvent);
    }, []);

    const update = useCallback((patch) => {
      setValues((prev) => {
        const next = typeof patch === "function" ? patch(prev) : Object.assign({}, prev, patch);
        if (window.__aegisTweaks && typeof window.__aegisTweaks.set === "function") {
          window.__aegisTweaks.set(next);
        }
        return next;
      });
    }, []);

    return [values, update];
  }

  // Inside Aegis Studio, Tweaks live in the right-side Inspector panel so the
  // canvas stays clean. Outside Aegis Studio (standalone browser), a compact
  // floating pill lets the viewer adjust values.
  function TweaksPanel({ values, onChange, labels = {} }) {
    const [open, setOpen] = useState(false);
    const inAegisStudio = window.parent !== window && Boolean(window.__aegisHost);
    if (inAegisStudio || !values || !Object.keys(values).length) return null;

    return (
      <div data-aegis-ignore style={{ position: "fixed", top: 14, right: 14, zIndex: 50, font: "12px/1.4 system-ui, sans-serif" }}>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          style={{
            height: 30, padding: "0 12px", borderRadius: 8, border: "1px solid rgba(0,0,0,.12)",
            background: "rgba(255,255,255,.9)", backdropFilter: "blur(12px)", cursor: "pointer", fontWeight: 500,
          }}
        >
          Tweaks
        </button>
        {open && (
          <div style={{
            marginTop: 6, width: 240, padding: 12, borderRadius: 10, border: "1px solid rgba(0,0,0,.1)",
            background: "rgba(255,255,255,.96)", boxShadow: "0 8px 24px rgba(0,0,0,.12)", display: "grid", gap: 10,
          }}>
            {Object.entries(values).map(([key, val]) => {
              const title = labels[key] || key;
              if (typeof val === "boolean") {
                return (
                  <label key={key} style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <span>{title}</span>
                    <input type="checkbox" checked={val} onChange={(e) => onChange({ [key]: e.target.checked })} />
                  </label>
                );
              }
              if (typeof val === "number") {
                return (
                  <label key={key} style={{ display: "grid", gap: 4 }}>
                    <span>{title}: {val}</span>
                    <input type="number" value={val} onChange={(e) => onChange({ [key]: Number(e.target.value) })} />
                  </label>
                );
              }
              const isHex = typeof val === "string" && /^#[0-9a-f]{6}$/i.test(val);
              return (
                <label key={key} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                  <span>{title}</span>
                  <input
                    type={isHex ? "color" : "text"}
                    value={String(val)}
                    onChange={(e) => onChange({ [key]: e.target.value })}
                    style={isHex ? { width: 28, height: 24, border: 0, padding: 0 } : { width: 110, padding: "2px 6px" }}
                  />
                </label>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  Object.assign(window, { useTweaks, TweaksPanel });
})();
