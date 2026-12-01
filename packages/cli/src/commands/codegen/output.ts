import { accessSync, constants, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, parse } from 'node:path';
import { generateAutomataFiles, generateAutomataFromStateDiagram, IGenerateOptions, ModuleNames } from '@yantrix/codegen';
import { TStateDiagramMatrix } from '@yantrix/mermaid-parser';

export async function generateOutputFiles(
	diagram: TStateDiagramMatrix,
	options: IGenerateOptions,
	outfile: string,
): Promise<Record<string, string>> {
	if (options.outLang !== ModuleNames.PureTypeScript) {
		return { [outfile]: await generateAutomataFromStateDiagram(diagram, options) };
	}

	const { dir, name, ext } = parse(outfile);
	if (ext !== '.js' && ext !== '.mjs') {
		throw new Error('Pure TypeScript generates an ES module with a declaration. Use a .js or .mjs outfile.');
	}
	const files = await generateAutomataFiles(diagram, { ...options, layout: 'standalone' });
	const declarationExt = ext === '.mjs' ? '.d.mts' : '.d.ts';
	return {
		[join(dir, name + declarationExt)]: files[`${options.className}.d.ts`]!,
		[outfile]: files[`${options.className}.js`]!,
	};
}

export function writeOutputFiles(files: Record<string, string>) {
	// Check both PureTS destinations before replacing either file.
	for (const file of Object.keys(files)) {
		const directory = dirname(file);
		mkdirSync(directory, { recursive: true });
		const target = statSync(file, { throwIfNoEntry: false });
		if (target?.isDirectory()) throw new Error(`Output path is a directory: ${file}`);
		accessSync(target ? file : directory, constants.W_OK);
	}
	for (const [file, content] of Object.entries(files)) {
		writeFileSync(file, content, 'utf8');
	}
}
