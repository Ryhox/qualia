/** Top right: the way to the page that shows how far her language model is. */
export function createProgressLink(parent: HTMLElement, base: string): void {
  const a = document.createElement('a');
  a.className = 'qi-progress';
  a.href = `${base}progress${import.meta.env.DEV ? '' : '.html'}`;
  a.innerHTML = `<svg viewBox="0 0 46 20" aria-hidden="true">
    <path d="M3 5Q22 3 43 4.5Q45 10 43 15.5Q22 17 3 15.5Q1 10 3 5Z"/><path d="M6 13L10 7M11 13L15 7M16 13L20 7M21 13L25 7"/></svg>AI's progress`;
  parent.appendChild(a);
}
