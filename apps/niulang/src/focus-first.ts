/**
 * The first field of a form that has just opened: focused and selected, once it has been drawn (two frames). Not when the
 * person is in one of the form's fields by then: on a slow computer the focus was taken out of the field they were
 * typing in, and what they typed landed in the first one (batch 46 item 1: a length of 40 became 40 copies).
 */
export function focusFirst(...selectors: string[]): void {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const b = selectors.map((x) => document.querySelector<HTMLElement>(x)).find((x) => x);
    if (!b || inForm(document.activeElement, b)) return;
    b.focus();
    if (b instanceof HTMLInputElement) b.select();
  }));
}

/** Whether `active` is a field of the form (its `data-testid`) that `first` is in. */
export function inForm(active: Element | null, first: Element): boolean {
  return !!active && /^(INPUT|SELECT|TEXTAREA)$/.test(active.tagName) && !!first.closest("[data-testid]")?.contains(active);
}
