import { describe, expect, it } from 'vitest';
import { parseGemma4Response } from '../gemma4-formatter';

describe('parseGemma4Response', () => {
  it('parses a clean tool call', () => {
    const r = parseGemma4Response('<tool_call>{"name":"get_ui_tree","arguments":{}}</tool_call>');
    expect(r.toolCalls[0]?.name).toBe('get_ui_tree');
  });

  it('parses a final answer', () => {
    const r = parseGemma4Response('Task complete.');
    expect(r.final).toBe('Task complete.');
  });

  it('extracts thinking channel', () => {
    const r = parseGemma4Response('<|think|>I need to open WhatsApp.<channel|><tool_call>{"name":"app_launch","arguments":{"packageName":"com.whatsapp"}}</tool_call>');
    expect(r.thinking).toBe('I need to open WhatsApp.');
    expect(r.toolCalls[0]?.name).toBe('app_launch');
  });

  it('parses tool call with string arguments', () => {
    const r = parseGemma4Response('<tool_call>{"name":"type_text","arguments":{"id":"msg_input","text":"Hello"}}</tool_call>');
    expect(r.toolCalls[0]?.name).toBe('type_text');
    expect(r.toolCalls[0]?.args.id).toBe('msg_input');
    expect(r.toolCalls[0]?.args.text).toBe('Hello');
  });

  it('parses numeric and boolean arguments', () => {
    const r = parseGemma4Response('<tool_call>{"name":"wait","arguments":{"ms":500}}</tool_call>');
    expect(r.toolCalls[0]?.args.ms).toBe(500);
  });

  it('parses arguments given as a JSON string', () => {
    const r = parseGemma4Response('<tool_call>{"name":"type_text","arguments":"{\\"id\\":\\"a\\"}"}</tool_call>');
    expect(r.toolCalls[0]?.args.id).toBe('a');
  });

  it('tolerates markdown code fences around JSON', () => {
    const r = parseGemma4Response('<tool_call>```json\n{"name":"get_ui_tree","arguments":{}}\n```</tool_call>');
    expect(r.toolCalls[0]?.name).toBe('get_ui_tree');
  });

  it('tolerates trailing garbage after JSON', () => {
    const r = parseGemma4Response('<tool_call>{"name":"get_ui_tree","arguments":{}} extra words</tool_call>');
    expect(r.toolCalls[0]?.name).toBe('get_ui_tree');
  });

  it('treats non-tool-call text as a final answer', () => {
    const r = parseGemma4Response('just some text');
    expect(r.toolCalls).toHaveLength(0);
    expect(r.final).toBe('just some text');
  });

  it('parses multiple tool calls', () => {
    const r = parseGemma4Response('<tool_call>{"name":"get_ui_tree","arguments":{}}</tool_call><tool_call>{"name":"tap_element","arguments":{"id":"btn"}}</tool_call>');
    expect(r.toolCalls).toHaveLength(2);
    expect(r.toolCalls[0]?.name).toBe('get_ui_tree');
    expect(r.toolCalls[1]?.name).toBe('tap_element');
  });
});
