export interface MemoryItem {
  role: 'user' | 'assistant' | 'tool';
  content: string;
}

const estimateTokens = (s: string) => Math.ceil(s.length / 4);

export class MemoryManager {
  private items: MemoryItem[] = [];

  constructor(private maxTokens = 2048) {}

  append(role: MemoryItem['role'], content: string) {
    this.items.push({ role, content });
    this.trim();
  }

  private trim() {
    let total = this.items.reduce((n, i) => n + estimateTokens(i.content), 0);
    while (total > this.maxTokens && this.items.length > 2) {
      // Never evict the user's original task (index 0) — only later context.
      const dropped = this.items.length > 1 ? this.items.splice(1, 1)[0] : this.items.shift();
      if (dropped) total -= estimateTokens(dropped.content);
    }
  }

  render(): string {
    return this.items
      .map((i) => `${i.role.toUpperCase()}: ${i.content}`)
      .join('\n');
  }

  /** Structured access for building native ChatML turns. */
  turns(): MemoryItem[] {
    return [...this.items];
  }
}