/** Lines starting with / are for the world, not for her. */
export interface Command {
  name: string;
  help: string;
  /** What could come after it. */
  args?: () => string[];
  run: (arg: string) => void;
}

/** One way to go on typing. */
export interface Suggestion {
  /** The whole line, completed. */
  text: string;
  label: string;
  help: string;
}

const MOST = 7;

export class Commands {
  constructor(private list: Command[], private unknown: (text: string) => void) {}

  static is(text: string): boolean {
    return text.startsWith('/');
  }

  suggest(text: string): Suggestion[] {
    if (!Commands.is(text)) return [];
    const [, name, gap, arg] = /^\/(\S*)(\s*)(.*)$/.exec(text)!;
    if (!gap) {
      return this.list
        .filter((c) => c.name.startsWith(name.toLowerCase()))
        .map((c) => ({ text: `/${c.name}${c.args ? ' ' : ''}`, label: `/${c.name}`, help: c.help }));
    }
    const command = this.find(name);
    const options = [...new Set(command?.args?.() ?? [])].sort();
    return options
      .filter((o) => o.toLowerCase().startsWith(arg.toLowerCase()))
      .slice(0, MOST)
      .map((o) => ({ text: `/${command!.name} ${o}`, label: o, help: '' }));
  }

  run(text: string): void {
    const [, name, arg] = /^\/(\S*)\s*(.*)$/.exec(text)!;
    const command = this.find(name);
    if (command) command.run(arg.trim());
    else this.unknown(this.list.map((c) => `/${c.name}`).join('   '));
  }

  private find(name: string): Command | undefined {
    return this.list.find((c) => c.name === name.toLowerCase());
  }
}
