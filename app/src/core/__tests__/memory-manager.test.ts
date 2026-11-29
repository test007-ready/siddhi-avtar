import { describe, expect, it } from 'vitest';
import { MemoryManager } from '../memory-manager';

describe('MemoryManager', () => {
  it('keeps recent context and trims oldest of the middle items', () => {
    const m = new MemoryManager(50);
    m.append('user', 'first task '.repeat(20));
    m.append('assistant', 'filler '.repeat(40));
    m.append('tool', 'noise '.repeat(40));
    m.append('user', 'latest');
    const rendered = m.render();
    // The first task (pinned) must survive even when it exceeds the budget
    expect(rendered).toContain('first task');
    expect(rendered).toContain('latest');
    expect(rendered).not.toContain('filler');
  });

  it('never trims below two items', () => {
    const m = new MemoryManager(10);
    m.append('user', 'a'.repeat(400));
    m.append('assistant', 'b'.repeat(400));
    expect(m.render()).toContain('USER:');
    expect(m.render()).toContain('ASSISTANT:');
  });

  it('renders role-tagged lines for the prompt', () => {
    const m = new MemoryManager();
    m.append('user', 'hello');
    m.append('tool', 'TOOL_RESULT get_ui_tree: {}');
    expect(m.render()).toBe('USER: hello\nTOOL: TOOL_RESULT get_ui_tree: {}');
  });
});