import type { Suggestion } from './commands';

/**
 * The input at the bottom: no box — just handwritten "Type something…" with a
 * blinking cursor, floating over the scene (like the reference).
 */
export class InputField {
  readonly el: HTMLDivElement;
  /** False while something else (the drawing sheet) takes the keyboard. */
  enabled = true;
  private input: HTMLInputElement;
  private textEl: HTMLSpanElement;
  private ghostEl = document.createElement('span');
  private listEl = document.createElement('div');
  private options: Suggestion[] = [];
  private selected = 0;
  private hintEl: HTMLDivElement;
  private hintTimer = 0;

  /** What is typed but not sent yet. */
  get draft(): string {
    return this.input.value;
  }

  /** `suggest`: ways to go on with what is typed. */
  constructor(
    parent: HTMLElement,
    private onSubmit: (text: string) => void,
    private suggest: (text: string) => Suggestion[] = () => [],
    private placeholder = 'Type something...',
  ) {
    this.el = document.createElement('div');
    this.el.className = 'qi-input';
    this.textEl = document.createElement('span');
    this.textEl.className = 'qi-placeholder';
    this.textEl.textContent = this.placeholder;
    const caret = document.createElement('span');
    caret.className = 'qi-caret';
    this.input = document.createElement('input');
    this.input.type = 'text';
    this.input.autocomplete = 'off';
    this.input.spellcheck = false;
    this.input.maxLength = 200;
    this.ghostEl.className = 'qi-ghost';
    this.el.append(this.textEl, caret, this.ghostEl, this.input);
    parent.appendChild(this.el);
    this.listEl.className = 'qi-suggest';
    this.listEl.setAttribute('role', 'listbox');
    parent.appendChild(this.listEl);

    this.hintEl = document.createElement('div');
    this.hintEl.className = 'qi-hint';
    parent.appendChild(this.hintEl);

    this.el.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.focus();
    });
    this.input.addEventListener('input', () => this.changed());
    this.input.addEventListener('blur', () => this.listEl.replaceChildren());
    this.input.addEventListener('focus', () => this.changed());
    this.input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const v = this.input.value.trim();
        this.input.value = '';
        this.changed();
        if (v) this.onSubmit(v);
      } else if (e.key === 'Tab' && this.options.length) {
        e.preventDefault();
        this.accept(this.selected);
      } else if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && this.options.length) {
        e.preventDefault();
        this.choose(this.selected + (e.key === 'ArrowDown' ? 1 : -1));
      } else if (e.key === 'Escape') {
        this.input.blur();
      }
      if (e.key !== 'F2') e.stopPropagation(); // F2 opens the debug panel
    });
    // typing anywhere goes to the input (unless a debug field has focus)
    window.addEventListener('keydown', (e) => {
      if (!this.enabled) return;
      const tgt = e.target as HTMLElement;
      if (tgt && (tgt.tagName === 'INPUT' || tgt.tagName === 'SELECT' || tgt.tagName === 'TEXTAREA')) return;
      if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== '`') this.focus();
    });
    this.focus();
  }

  focus(): void {
    this.input.focus({ preventScroll: true });
  }

  /** What is typed has changed: look for ways to go on. */
  private changed(): void {
    this.options = this.suggest(this.input.value);
    this.selected = 0;
    this.render();
  }

  private choose(i: number): void {
    this.selected = (i + this.options.length) % this.options.length;
    this.render();
  }

  private accept(i: number): void {
    const option = this.options[i];
    if (!option) return;
    this.input.value = option.text;
    this.changed();
    this.focus();
  }

  private renderList(): void {
    this.listEl.replaceChildren(
      ...this.options.map((o, i) => {
        const row = document.createElement('div');
        row.className = 'qi-option';
        row.setAttribute('role', 'option');
        row.setAttribute('aria-selected', String(i === this.selected));
        const help = document.createElement('span');
        help.className = 'qi-option-help';
        help.textContent = o.help;
        row.append(o.label, help);
        row.addEventListener('pointerdown', (e) => {
          e.preventDefault(); // keep the keyboard
          this.accept(i);
        });
        return row;
      }),
    );
  }

  private render(): void {
    const v = this.input.value;
    const next = this.options[this.selected]?.text ?? '';
    this.ghostEl.textContent = next.toLowerCase().startsWith(v.toLowerCase()) ? next.slice(v.length) : '';
    this.renderList();
    this.el.classList.toggle('has-text', v.length > 0);
    this.textEl.className = v ? 'qi-text' : 'qi-placeholder';
    this.textEl.textContent = v || this.placeholder;
  }

  hint(text: string, ms = 2600): void {
    this.hintEl.textContent = text;
    this.hintEl.classList.add('show');
    window.clearTimeout(this.hintTimer);
    this.hintTimer = window.setTimeout(() => this.hintEl.classList.remove('show'), ms);
  }
}
