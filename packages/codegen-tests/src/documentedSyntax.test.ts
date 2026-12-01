import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { generateAutomataFromStateDiagram, ModuleNames } from '@yantrix/codegen';
import { builtInFunctions, ReservedInternalFunctionNames } from '@yantrix/core';
import { createStateDiagram, parseStateDiagram, TActionWithParams } from '@yantrix/mermaid-parser';
import { getAllReferencedFunctions, getDefineStatements, getInjectStatements, parseYantrix } from '@yantrix/yantrix-parser';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { visit } from 'unist-util-visit';
import { afterAll, expect, it } from 'vitest';
import { checkConsumerTypes } from './fixtures/guideDiagrams';

const docs = fileURLToPath(new URL('../../../docs/', import.meta.url));

// This example teaches the reducer arity error. Pin the source as well as the diagnostic.
const invalidReducer = {
	file: 'syntax/110_reducers.md',
	source: '#{ property1, property2 } <= $payloadA, $payloadB, $payloadC',
	error: /number of arguments must be equal to or less than the number of context arguments/i,
};

function readExamples(file: string) {
	const markdown = fs.readFileSync(path.join(docs, file), 'utf8');
	const examples: { label: string; file: string; kind: 'diagram' | 'fragment' | 'note'; source: string }[] = [];
	visit(fromMarkdown(markdown), 'code', (node) => {
		const language = node.lang;
		if (language && !['mermaid', 'text', 'yantrix'].includes(language)) return;
		const source = node.value.trim();
		const label = `${file}:${node.position!.start.line}`;
		const stateDiagram = /^\s*stateDiagram-v2\b/m.test(source);
		if (language === 'mermaid' && !stateDiagram) return;
		if (stateDiagram) {
			const kind = /^\s*%% Yantrix fragment: states only\s*$/m.test(source) ? 'fragment' : 'diagram';
			examples.push({ label, file, kind, source });
		} else if (/^(?:direction\s+(?:LR|TB|TD|BT|RL)\b|note\s+(?:left|right)\s+of\b)/i.test(source)) {
			// Headerless Mermaid examples show a direction or one or more complete note blocks.
			const kind = /^note\s/i.test(source) ? 'fragment' : 'diagram';
			examples.push({ label, file, kind, source: `stateDiagram-v2\n${source}` });
		} else if (file.startsWith('syntax/') && /^\w+\s*\(/.test(source)) {
			examples.push({ label, file, kind: 'note', source: `=${source}?` });
		} else if (file.startsWith('syntax/') || language === 'yantrix'
			|| /^(?:#\s*[({]|\+\w|(?:emit|subscribe|effect|define|inject)\/|'''|=)/.test(source)) {
			// In the syntax reference host code and formal grammar have their own fence languages.
			examples.push({ label, file, kind: 'note', source });
		}
	});
	return examples;
}

const snippets = fs.readdirSync(docs, { recursive: true, encoding: 'utf8' })
	.filter(file => file.endsWith('.md'))
	.sort()
	.flatMap(file => readExamples(file.split(path.sep).join('/')));

it('keeps the documented reducer arity error as an explicit negative example', () => {
	const negative = snippets.filter(({ file, source }) =>
		file === invalidReducer.file && source === invalidReducer.source,
	);
	expect(negative).toHaveLength(1);
});

const directory = fs.mkdtempSync(fileURLToPath(new URL('./docs-diagrams-', import.meta.url)));
const generated: string[] = [];

afterAll(() => {
	try {
		if (generated.length) checkConsumerTypes(generated, 'documentation diagrams');
	} finally {
		fs.rmSync(directory, { recursive: true, force: true });
	}
}, 30000);

it.each(snippets)('validates $kind in $label', async ({ label, file, source, kind }) => {
	if (file === invalidReducer.file && source === invalidReducer.source) {
		expect(() => parseYantrix(source)).toThrow(invalidReducer.error);
		return;
	}
	const notes = [];
	if (kind !== 'note') {
		const parsed = await parseStateDiagram(source);
		const diagram = await createStateDiagram(parsed);
		if (kind === 'diagram') {
			const code = await generateAutomataFromStateDiagram(diagram, { className: 'DocsExample', outLang: ModuleNames.TypeScript });
			const entry = path.join(directory, `${label.replace(/[/:]/g, '_')}.ts`);
			fs.writeFileSync(entry, code);
			generated.push(entry);
		} else {
			// A states-only inventory or standalone note cannot describe executable transitions.
			expect(parsed.actions, 'Use a full diagram for a transition example').toHaveLength(0);
		}
		for (const { text } of parsed.notes) notes.push(...text.map(parseYantrix));
		// Inspect the parsed edges directly so even choices without an incoming edge get checked.
		const choices = new Set(parsed.choices.map(({ id }) => id));
		for (const { from, id, params, guard, internal } of parsed.actions as TActionWithParams[]) {
			if (guard) notes.push(parseYantrix(`=${guard}?`));
			if (!internal && choices.has(from)) notes.push(parseYantrix(`=${id}(${params ?? ''})?`));
		}
	} else {
		notes.push(parseYantrix(source));
	}
	const functions = new Set([...Object.keys(builtInFunctions), ...ReservedInternalFunctionNames]);
	for (const note of notes) {
		for (const declaration of [...getDefineStatements(note), ...getInjectStatements(note)]) {
			functions.add(declaration.identifier);
		}
	}
	for (const note of notes) {
		for (const name of getAllReferencedFunctions(note)) {
			expect(functions.has(name), `Unknown Yantrix function: ${name}`).toBe(true);
		}
	}
});
