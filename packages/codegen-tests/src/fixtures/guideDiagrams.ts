import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ModuleNames } from '@yantrix/codegen';
import ts from 'typescript';
import { expect } from 'vitest';
import { generateAutomata } from './utils';

const docs = fileURLToPath(new URL('../../../../docs/', import.meta.url));

export async function generateGuideDiagrams(
	directory: string,
	file: string,
	machines: string | string[],
	fixtureDiagram?: string,
) {
	const markdown = fs.readFileSync(path.join(docs, file), 'utf8');
	const names = typeof machines === 'string' ? [machines] : machines;
	const diagrams = fixtureDiagram === undefined
		? Array.from(markdown.matchAll(/^```mermaid\r?\n(stateDiagram-v2[\s\S]*?)^```/gm), match => match[1]!)
		: [fixtureDiagram];
	if (diagrams.length !== names.length) {
		throw new Error(`${file}: expected ${names.length} state diagrams, found ${diagrams.length}`);
	}
	for (const [index, name] of names.entries()) {
		const generated = await generateAutomata({
			input: diagrams[index]!,
			automataName: name,
			lang: ModuleNames.TypeScript,
		});
		fs.writeFileSync(path.join(directory, `${name}.ts`), generated);
	}
	return markdown;
}

export function checkConsumerTypes(entries: string[], label: string, emit = false) {
	const program = ts.createProgram(entries, {
		module: ts.ModuleKind.NodeNext,
		target: ts.ScriptTarget.ES2022,
		types: ['node'],
		strict: true,
		noUncheckedIndexedAccess: true,
		noUnusedLocals: true,
		noUnusedParameters: true,
		exactOptionalPropertyTypes: true,
		noImplicitOverride: true,
		noPropertyAccessFromIndexSignature: true,
		verbatimModuleSyntax: true,
		noEmitOnError: true,
	});
	const diagnostics = ts.formatDiagnostics(ts.getPreEmitDiagnostics(program), {
		getCanonicalFileName: name => name,
		getCurrentDirectory: ts.sys.getCurrentDirectory,
		getNewLine: () => '\n',
	});
	expect(diagnostics, label).toBe('');
	if (emit) program.emit();
}

export async function runGuideConsumer(entry: string, label = entry) {
	checkConsumerTypes([entry], label, true);
	return import(entry.replace(/\.ts$/, '.js'));
}
