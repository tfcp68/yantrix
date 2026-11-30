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

export async function runGuideConsumer(entry: string, label = entry) {
	const program = ts.createProgram([entry], {
		module: ts.ModuleKind.NodeNext,
		target: ts.ScriptTarget.ES2022,
		types: ['node'],
		strict: true,
		noUncheckedIndexedAccess: true,
		noEmitOnError: true,
	});
	const diagnostics = ts.getPreEmitDiagnostics(program);
	expect(diagnostics.map(diagnostic => ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')), label).toEqual([]);
	program.emit();
	return import(entry.replace(/\.ts$/, '.js'));
}
