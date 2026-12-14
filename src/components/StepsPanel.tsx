import type { Page } from '../core/types';

interface Props {
  page: Page;
  selectedCount: number;
  /** Step currently being previewed in the editor, if any. */
  previewStepIndex: number | null;
  onAddStep: () => void;
  onRenameStep: (stepId: string, title: string) => void;
  onStepNote: (stepId: string, note: string) => void;
  onDeleteStep: (stepId: string) => void;
  onMoveStep: (stepId: string, dir: 1 | -1) => void;
  onPreviewStep: (stepIndex: number) => void;
}

/**
 * Story steps for the current page: each step reveals a set of objects
 * during presentation. Add a step from the current selection, then order
 * and title the beats of the explanation.
 */
export function StepsPanel(p: Props) {
  const steps = p.page.steps ?? [];
  return (
    <section className="steps-panel">
      <div className="section-head">
        <span>🎬 Story steps</span>
        <span className="muted small">{steps.length}</span>
      </div>
      <button
        className="btn wide"
        disabled={p.selectedCount === 0}
        onClick={p.onAddStep}
        title="Create a step that reveals the currently selected objects"
      >
        ＋ Step from selection{p.selectedCount > 0 ? ` (${p.selectedCount})` : ''}
      </button>
      {steps.length === 0 && (
        <p className="muted small">
          No steps yet — presentation shows the whole page at once. Select some
          objects and add a step to reveal your explanation beat by beat.
          Objects in no step are visible from the start.
        </p>
      )}
      <div className="step-list">
        {steps.map((step, i) => (
          <div
            key={step.id}
            className={`step-row ${p.previewStepIndex === i ? 'is-previewing' : ''}`}
          >
            <div className="step-row-main">
              <span className="step-num">{i + 1}</span>
              <input
                className="step-title"
                value={step.title}
                aria-label={`Step ${i + 1} title`}
                onChange={(e) => p.onRenameStep(step.id, e.target.value)}
              />
              <span className="muted small" title="Objects revealed by this step">
                {step.objectIds.length} obj
              </span>
              <span className="step-actions">
                <button
                  className="layer-toggle"
                  title="Preview framing + reveal in editor"
                  onClick={() => p.onPreviewStep(i)}
                >
                  ▶
                </button>
                <button
                  className="layer-toggle"
                  title="Move step earlier"
                  disabled={i === 0}
                  onClick={() => p.onMoveStep(step.id, -1)}
                >
                  ↑
                </button>
                <button
                  className="layer-toggle"
                  title="Move step later"
                  disabled={i === steps.length - 1}
                  onClick={() => p.onMoveStep(step.id, 1)}
                >
                  ↓
                </button>
                <button
                  className="layer-toggle"
                  title="Delete step"
                  onClick={() => p.onDeleteStep(step.id)}
                >
                  ×
                </button>
              </span>
            </div>
            <textarea
              className="step-note"
              rows={2}
              placeholder="Speaker note (shown while presenting)…"
              value={step.note ?? ''}
              onChange={(e) => p.onStepNote(step.id, e.target.value)}
            />
          </div>
        ))}
      </div>
    </section>
  );
}
