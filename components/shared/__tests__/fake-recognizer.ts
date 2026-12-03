/** A made-up speech recognizer: it does exactly what a test tells it to, when it is told. No sound, no chance. */
type Result = { isFinal: boolean; 0: { transcript: string } };

export class FakeRecognizer {
  static made: FakeRecognizer[] = [];
  lang = "";
  continuous = false;
  interimResults = false;
  onaudiostart: (() => void) | null = null;
  onresult: ((event: { resultIndex: number; results: Result[] }) => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  log: string[] = [];
  results: Result[] = [];
  constructor() {
    FakeRecognizer.made.push(this);
  }
  start() {
    this.log.push("start");
  }
  stop() {
    this.log.push("stop");
  }
  abort() {
    this.log.push("abort");
  }
  /** One finished phrase. */
  hear(text: string) {
    this.results.push({ isFinal: true, 0: { transcript: text } });
    this.onresult?.({ resultIndex: this.results.length - 1, results: this.results });
  }
  /** Words the browser is still working out. */
  guess(text: string) {
    this.results.push({ isFinal: false, 0: { transcript: text } });
    this.onresult?.({ resultIndex: this.results.length - 1, results: this.results });
  }
  /** The browser sends its list again from the start. */
  again() {
    this.onresult?.({ resultIndex: 0, results: this.results });
  }
}
export const heard = () => FakeRecognizer.made.at(-1)!;
