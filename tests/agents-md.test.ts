/**
 * Node tests for the downloadable AGENTS.md (external-AI guide).
 * Run: npx esbuild tests/agents-md.test.ts --bundle --platform=node
 *        --format=esm --outfile=/tmp/agents-md.test.mjs
 *      node --test /tmp/agents-md.test.mjs
 *
 * The key proof: the example Dommand script embedded in AGENTS.md is
 * extracted and actually parsed/built — an AI following this file produces
 * valid Dommand.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildAgentsMd, MCP_TOOL_NAMES } from '../src/core/agentsMd';
import { parseDommand, DOMMAND_GRAMMAR_REFERENCE } from '../src/core/dommand';

test('AGENTS.md covers grammar, MCP, JSON format, output contract', () => {
  const md = buildAgentsMd();
  assert.ok(md.startsWith('# AGENTS.md'));
  assert.ok(md.includes(DOMMAND_GRAMMAR_REFERENCE.trim().slice(0, 200)));
  for (const needle of [
    'Dommand', '.dommand.txt', 'build_from_dommand', 'export_dommand',
    'validate_dommand', 'auto-layout', 'Output contract',
    'visual-explanation-studio', 'confirm=true',
  ]) {
    assert.ok(md.includes(needle), `AGENTS.md missing: ${needle}`);
  }
  assert.ok(!md.includes('Dro' + 'mmand'), 'name is Dommand');
  for (const tool of MCP_TOOL_NAMES) {
    assert.ok(md.includes(`\`${tool}\``), `AGENTS.md missing MCP tool ${tool}`);
  }
  assert.equal(MCP_TOOL_NAMES.length, 50);
});

test('the embedded example script parses and builds a real project', () => {
  const md = buildAgentsMd();
  const match = md.match(/```dommand\n([\s\S]*?)\n```/);
  assert.ok(match, 'AGENTS.md must embed a ```dommand example');
  const result = parseDommand(match[1]);
  assert.deepEqual(result.errors, []);
  assert.ok(result.project, 'example must build a project');
  assert.ok(result.project.pages.length >= 1);
  const objects = result.project.pages.reduce((n, p) => n + p.objects.length, 0);
  assert.ok(objects >= 3, `example should build several objects, got ${objects}`);
});
