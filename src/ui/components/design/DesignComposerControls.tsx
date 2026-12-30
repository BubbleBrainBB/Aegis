import { useEffect, useState } from "react";
import { LayoutGrid, Palette } from "../icons";
import { DesignStylesDialog } from "./DesignStylesDialog";
import { DEFAULT_COMPOSER_CHOICE, useDesignStore } from "../../store/useDesignStore";
import { useAppStore } from "../../store/useAppStore";

const MAX_VARIANTS = 4;
const control =
  "inline-flex h-8 items-center gap-1 rounded-full px-2 text-[12.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-tertiary)] hover:text-[var(--text-primary)]";

/**
 * The design composer's own controls, beside the attach button: a style
 * guide for the agent to follow, and how many distinct directions to draw
 * (1× is one).
 */
export function DesignComposerControls({ sessionId, documentId }: { sessionId: string; documentId?: string }) {
  const choice = useDesignStore((s) => s.composer[sessionId]) ?? DEFAULT_COMPOSER_CHOICE;
  const setChoice = useDesignStore((s) => s.setComposerChoice);
  const cwd = useAppStore((s) => s.sessions[sessionId]?.projectCwd ?? s.sessions[sessionId]?.cwd ?? null);
  // What was saved for this conversation, or the open design's own style when nothing was picked.
  // Only a conversation that has not started names its project folder, so the project's own style resolves;
  // a started one is on record with its project.
  const draftCwd = useAppStore((s) => (s.sessions[sessionId]?.isDraft ? cwd : null));
  useEffect(() => {
    void useDesignStore.getState().loadComposerChoice(sessionId, documentId, draftCwd);
  }, [sessionId, documentId, draftCwd]);
  const [picking, setPicking] = useState(false);
  // The name gives way when the row is tight (design.css); hovering says it in full.
  const chosen = [choice.styleName ? `Style: ${choice.styleName}` : "", choice.templateName ? `Template: ${choice.templateName}` : ""].filter(Boolean).join(" · ");
  return (
    <>
      <button
        type="button"
        className={`${control} ${choice.styleId ? "text-[var(--text-primary)]" : ""}`}
        onClick={() => setPicking(true)}
        title={chosen || "Choose a style guide"}
        data-design-style-button
      >
        <Palette className="h-[15px] w-[15px] flex-shrink-0" strokeWidth={1.6} />
        <span className="min-w-0 max-w-[140px] truncate" data-design-style-name>
          {[choice.styleName ?? "Styles", choice.templateName].filter(Boolean).join(" · ")}
        </span>
      </button>
      <button
        type="button"
        className={control}
        onClick={() => setChoice(sessionId, { ...choice, variants: (choice.variants % MAX_VARIANTS) + 1 })}
        title={choice.variants > 1 ? `${choice.variants} directions for each new board` : "One direction (click for more)"}
        aria-label={`Variations: ${choice.variants}`}
        data-design-variants
      >
        <LayoutGrid className="h-[14px] w-[14px] flex-shrink-0" strokeWidth={1.6} />
        <span className="tabular-nums">{choice.variants}×</span>
      </button>
      {picking ? (
        <DesignStylesDialog
          sessionId={sessionId}
          cwd={cwd}
          value={choice.styleId}
          templateValue={choice.templateId}
          onPickTemplate={(template) => {
            setChoice(sessionId, { ...choice, templateId: template?.id, templateName: template?.name });
            setPicking(false);
          }}
          onClose={() => setPicking(false)}
          onPick={(style) => {
            setChoice(sessionId, { ...choice, styleId: style?.id, styleName: style?.name, inherited: false, noStyle: !style });
            setPicking(false);
          }}
        />
      ) : null}
    </>
  );
}
