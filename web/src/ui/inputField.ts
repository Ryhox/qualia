/**
 * The input at the bottom: no box — just handwritten "Type something…" with a
 * blinking cursor, floating over the scene (like the reference).
 */
export class InputField {
  readonly el: HTMLDivElement;
  private input: HTMLInputElement;
  private textEl: HTMLSpanElement;
  private hintEl: HTMLDivElement;
  private hintTimer = 0;

  constructor(parent: HTMLElement, private onSubmit: (text: string) => void, placeholder = 'Type something...') {
    this.el = document.createElement('div');
    this.el.className = 'qi-input';
    this.textEl = document.createElement('span');
    this.textEl.className = 'qi-placeholder';
    this.textEl.textContent = placeholder;
    const caret = document.createElement('span');
    caret.className = 'qi-caret';
    this.input = document.createElement('input');
    this.input.type = 'text';
    this.input.autocomplete = 'off';
    this.input.spellcheck = false;
    this.input.maxLength = 200;
    this.el.append(this.textEl, caret, this.input);
    parent.appendChild(this.el);

    this.hintEl = document.createElement('div');
    this.hintEl.className = 'qi-hint';
    parent.appendChild(this.hintEl);

    this.el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.focus();
    });
    this.input.addEventListener('input', () => this.render(placeholder));
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const v = this.input.value.trim();
        this.input.value = '';
        this.render(placeholder);
        if (v) this.onSubmit(v);
      } else if (e.key === 'Escape') {
        this.input.blur();
      }
      e.stopPropagation();
    });
    // typing anywhere goes to the input (unless a debug field has focus)
    window.addEventListener('keydown', (e) => {
      const tgt = e.target as HTMLElement;
      if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'SELECT' || tgt.tagName === 'TEXTAREA')) return;
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== '`') this.focus();
    });
    this.focus();
  }

  focus(): void {
    this.input.focus({ preventScroll: true });
  }

  private render(placeholder: string): void {
    const v = this.input.value;
    this.el.classList.toggle('has-text', v.length > 0);
    this.textEl.className = v ? 'qi-text' : 'qi-placeholder';
    this.textEl.textContent = v || placeholder;
  }

  hint(text: string, ms = 2600): void {
    this.hintEl.textContent = text;
    this.hintEl.classList.add('show');
    window.clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => this.hintEl.classList.remove('show'), ms);
  }
}
