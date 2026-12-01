import { TEventBusOrder } from '@yantrix/automata';
import { TDiagramState, TStateDiagramMatrix } from '@yantrix/mermaid-parser';
import { TNullable } from '@yantrix/utils';
import { ArrayLiteral,	DataObject,	Document,	FunctionCall,	NumberLiteral,	StringLiteral } from '@yantrix/yantrix-parser';

import { ModuleNames, Modules } from '../core/modules/index.js';

export type TStateDiagramMatrixIncludeNotes = {
	states: TStateIncludingNotes[];
} & Omit<TStateDiagramMatrix, 'states'>;

type TDiagramStateOmitNotes = Omit<TDiagramState, 'notes'>;

export type TStateIncludingNotes = {
	notes: Document | null;
} & TDiagramStateOmitNotes;

export type TConstants = Record<string, string | number>;

export interface ICodegenOptions<T = TOutLang> {
	language: T;
	constants: TNullable<TConstants>;
	functionFilePath: TNullable<string>;

}

/**
 * Represents the options for generating code.
 */
export interface IGenerateOptions {
	/**
	 * The name of the class for the generated Automata.
	 */
	className: string;

	/** Order in which the generated `Event Bus` delivers pending `Events`. Defaults to `'fifo'`. */
	eventBusOrder?: TEventBusOrder;

	/**
	 * The output language for the generated code.
	 * You can check the supported languages and features [here](/integrations/100_language_support.html).
	 */
	outLang: TOutLang;

	/**
	 * Included constants to be used in the generated Automata.
	 */
	constants?: string;
	functionFilePath?: string;
	/** Format generated code using Prettier (JS/TS) or ruff (Python). */
	beautify?: boolean;
}

/** File generation options for the pure JS/TS targets. Their default layout uses a sibling runtime. */
export interface IGenerateFilesOptions extends IGenerateOptions {
	layout?: 'split' | 'standalone';
}

export interface ITypedObjectProps {
	typeName: string;
	typeGuardName: string;
	name: string;
	body: string;
}

export interface ITypedObject extends ITypedObjectProps {
	codeBlock: string;
}

export interface IGetCodeJSOptions extends Pick<IGenerateOptions, 'className' | 'eventBusOrder'> {}

export interface IGetCodeTSOptions extends IGetCodeJSOptions {}

export interface IGetCodePythonOptions extends Pick<IGenerateOptions, 'className' | 'eventBusOrder'> {}

export interface IGetCodeJavaOptions extends Pick<IGenerateOptions, 'className' | 'eventBusOrder'> {}

export type TGetCodeOptionsMap = {
	[ModuleNames.JavaScript]: IGetCodeJSOptions;
	[ModuleNames.Python]: IGetCodePythonOptions;
	[ModuleNames.TypeScript]: IGetCodeTSOptions;
	[ModuleNames.Java]: IGetCodeJavaOptions;
	[ModuleNames.PureJavaScript]: IGetCodeJSOptions & Pick<IGenerateFilesOptions, 'layout'>;
	[ModuleNames.PureTypeScript]: IGetCodeTSOptions & Pick<IGenerateFilesOptions, 'layout'>;
};

/**
 * Map of relative filenames to file contents for multi-file codegen output.
 */
export type TCodegenFiles = Record<string, string>;

/**
 * Interface that is implemented by all code generators.
 * @template T - The output language.
 * @property getCode - The function that returns the generated code, following all the conventions established by the output language `T`.
 * @property getFiles - Optional multi-file output. When present, returns a map of relative filenames to content.
 */
export interface ICodegen<T extends TOutLang> {
	/**
	 * The function that returns the generated code, following all the conventions established by the output language `T`
	 * @param options - Options for codegen in the desired output language `T`.
	 * @returns The generated code.
	 */
	getCode: (options: TGetCodeOptionsMap[T]) => string;
	/**
	 * Optional multi-file output. When defined, returns all files for the dialect including the main entry.
	 * Keys are relative filenames (e.g. 'MyAutomata.js', 'MyAutomata.runtime.js').
	 */
	getFiles?: (options: TGetCodeOptionsMap[T]) => TCodegenFiles;
}

export type TOutLang = keyof typeof Modules;

export type TExpressionRecord = {
	function: (arg: FunctionCall) => string;
	string: (arg: StringLiteral) => string;
	array: (arg: ArrayLiteral) => string;
	integer: (arg: NumberLiteral) => string;
	decimal: (arg: NumberLiteral) => string;
	constant: (arg: DataObject) => string;
	payload: (arg: DataObject) => string;
	context: (arg: DataObject) => string;
};
export type TUserFunctionsDict = {
	path: TNullable<string>;
};
export const TAssignTypeDict = {
	PAYLOAD: 'payload',
	PREV_CONTEXT: 'prevContext',
} as const;

export type TAssignTypes = (typeof TAssignTypeDict)[keyof typeof TAssignTypeDict];

export type TModuleParams = {
	diagram: TStateDiagramMatrixIncludeNotes;
	constants: TNullable<TConstants>;
	injectedFunctions: TUserFunctionsDict;
};
