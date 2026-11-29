import { describe, it, expect } from 'vitest';
import { detectReplyLanguage, STYLE_EXAMPLES } from '../gemma4-formatter';

describe('detectReplyLanguage', () => {
  it('forces Hindi/Devanagari for Devanagari input', () => {
    const lock = detectReplyLanguage('नमस्ते, कैसे हो?');
    expect(lock).toContain('LANGUAGE LOCK');
    expect(lock).toContain('Devanagari');
  });

  it('forces Tamil for Tamil script input', () => {
    const lock = detectReplyLanguage('வணக்கம், எப்படி இருக்கீங்க?');
    expect(lock).toContain('LANGUAGE LOCK');
    expect(lock).toContain('Tamil');
  });

  it('forces Hinglish for Roman Hindi input', () => {
    for (const s of ['namaste kya haal hai', 'kal bhejna file, mujhe abhi chahiye', 'bhai bata ye kya hai']) {
      const lock = detectReplyLanguage(s);
      expect(lock).toContain('LANGUAGE LOCK');
      expect(lock).toContain('Hinglish');
    }
  });

  it('stays silent for plain English', () => {
    expect(detectReplyLanguage('what is the battery level right now')).toBe('');
    expect(detectReplyLanguage('send an email to the team')).toBe('');
  });

  it('handles empty input without crashing', () => {
    expect(detectReplyLanguage('')).toBe('');
    expect(detectReplyLanguage('   ')).toBe('');
  });
});

describe('STYLE_EXAMPLES', () => {
  it('anchors Hinglish and English output styles', () => {
    expect(STYLE_EXAMPLES).toContain('namaste');
    expect(STYLE_EXAMPLES).toContain('STYLE EXAMPLES');
  });
});
