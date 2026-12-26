import { escapeHtml as e } from './html';

const easing = 'cubic-bezier(0.22, 1, 0.36, 1)';
const duration = 360;
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

interface SegmentOption { value: string; label: string; attributes: Record<string, string> }

export function slidingSegments(id: string, label: string, value: string, options: SegmentOption[], className = '', disabled = false): string {
  const selected = Math.max(0, options.findIndex(option => option.value === value));
  return `<div id="${e(id)}" class="sliding-segments ${e(className)}" data-segments="${e(id)}" role="group" aria-label="${e(label)}" style="--segment-count:${options.length};--active-index:${selected}"><span class="segment-indicator" aria-hidden="true"></span>${options.map(option => `<button type="button" data-focus="segment-${e(id)}-${e(option.value)}" ${Object.entries(option.attributes).map(([key, text]) => `${key}="${e(text)}"`).join(' ')} class="${option.value === value ? 'selected' : ''}" aria-pressed="${option.value === value}" ${disabled ? 'disabled' : ''}>${e(option.label)}</button>`).join('')}</div>`;
}

interface PanelState { key: string; width: number; height: number }
export interface MotionSnapshot {
  segments: Map<string, number>;
  panels: Map<string, PanelState>;
}

export function captureMotion(): MotionSnapshot {
  const segments = new Map<string, number>();
  document.querySelectorAll<HTMLElement>('[data-segments]').forEach(group => {
    const marker = group.querySelector<HTMLElement>('.segment-indicator');
    if (!marker) return;
    const matrix = new DOMMatrixReadOnly(getComputedStyle(marker).transform);
    const width = marker.getBoundingClientRect().width;
    segments.set(group.dataset.segments!, width ? matrix.m41 / width : 0);
  });
  const panels = new Map<string, PanelState>();
  document.querySelectorAll<HTMLElement>('[data-motion-panel]').forEach(panel => {
    const rect = panel.getBoundingClientRect();
    panels.set(panel.dataset.motionPanel!, { key: panel.dataset.motionKey ?? '', width: rect.width, height: rect.height });
  });
  return { segments, panels };
}

export function syncSegments(scope: ParentNode = document): void {
  scope.querySelectorAll<HTMLElement>('[data-segments]').forEach(group => {
    const buttons = [...group.querySelectorAll<HTMLButtonElement>(':scope > button')];
    const index = buttons.findIndex(button => button.getAttribute('aria-pressed') === 'true');
    group.style.setProperty('--active-index', String(Math.max(0, index)));
  });
}

export function playMotion(snapshot: MotionSnapshot): void {
  syncSegments();
  if (reducedMotion()) return;
  document.querySelectorAll<HTMLElement>('[data-segments]').forEach(group => {
    const previous = snapshot.segments.get(group.dataset.segments!);
    const marker = group.querySelector<HTMLElement>('.segment-indicator');
    const next = Number(group.style.getPropertyValue('--active-index'));
    if (previous === undefined || !marker || Math.abs(previous - next) < 0.002) return;
    const width = marker.getBoundingClientRect().width;
    marker.animate([{ transform: `translateX(${previous * width}px)` }, { transform: `translateX(${next * width}px)` }], { duration, easing });
  });
  document.querySelectorAll<HTMLElement>('[data-motion-panel]').forEach(panel => {
    const previous = snapshot.panels.get(panel.dataset.motionPanel!);
    if (!previous || previous.key === panel.dataset.motionKey) return;
    const layer = panel.querySelector<HTMLElement>(':scope > [data-motion-layer]') ?? panel;
    const rect = panel.getBoundingClientRect();
    if (panel.dataset.motionType === 'reveal') {
      const opening = rect.width > previous.width;
      const distance = Math.max(previous.width, rect.width);
      panel.animate([{ width: `${previous.width}px` }, { width: `${rect.width}px` }], { duration, easing });
      layer.animate(opening ? [{ transform: `translateX(-${distance}px)`, opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }] : [{ transform: 'translateX(0)', opacity: 1 }, { transform: `translateX(-${distance}px)`, opacity: 0 }], { duration, easing });
    } else if (panel.dataset.motionType === 'module') {
      panel.animate([{ height: `${previous.height}px`, transform: 'translateX(-12px)' }, { height: `${rect.height}px`, transform: 'translateX(0)' }], { duration, easing });
    } else {
      layer.animate([{ transform: 'translateX(-40px)', opacity: 0 }, { transform: 'translateX(0)', opacity: 1 }], { duration, easing });
    }
  });
}

const detailAnimations = new WeakMap<HTMLDetailsElement, Animation>();
export function toggleDetail(details: HTMLDetailsElement): void {
  const body = details.querySelector<HTMLElement>('.question-score-editor');
  if (!body) return;
  const opening = !details.open || details.dataset.closing === 'true';
  const currentHeight = details.open ? body.getBoundingClientRect().height : 0;
  detailAnimations.get(details)?.cancel();
  details.dataset.closing = String(!opening);
  if (reducedMotion()) { details.open = opening; return; }
  details.open = true;
  const height = body.scrollHeight;
  const animation = body.animate(opening ? [{ height: `${currentHeight}px`, paddingTop: '0px', transform: 'translateX(-28px)', opacity: 0 }, { height: `${height}px`, paddingTop: '12px', transform: 'translateX(0)', opacity: 1 }] : [{ height: `${currentHeight}px`, paddingTop: '12px', transform: 'translateX(0)', opacity: 1 }, { height: '0px', paddingTop: '0px', transform: 'translateX(-28px)', opacity: 0 }], { duration, easing });
  detailAnimations.set(details, animation);
  void animation.finished.then(() => {
    if (detailAnimations.get(details) !== animation) return;
    details.open = opening;
    delete details.dataset.closing;
    detailAnimations.delete(details);
  }).catch(() => {});
}
