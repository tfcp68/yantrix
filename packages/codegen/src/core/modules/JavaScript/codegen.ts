import { BasicActionDictionary, BasicEventDictionary, BasicStateDictionary, TEventBusOrder } from '@yantrix/automata';
import { StartState } from '@yantrix/mermaid-parser';
import { TNullable } from '@yantrix/utils';
import {
	DefineStatement,
	getDefineStatements,
	getInjectStatements,
	InjectStatement,
} from '@yantrix/yantrix-parser';
import { ByPassAction, DEFAULT_USER_FUNCTIONS_NAMESPACE } from '../../../constants';
import {
	ICodegen,
	TConstants,
	TExpressionRecord,
	TGetCodeOptionsMap,
	TModuleParams,
	TStateDiagramMatrixIncludeNotes,
	TUserFunctionsDict,
} from '../../../types/common';
import { eta } from '../../eta';
import { fillDictionaries, getStatesByPass, resolveEventBusOrder } from '../../shared';
import { ModuleNames } from '../index';
import { JavaScriptCompiler } from './JavaScriptCompiler';
import { TEffectDeclarationIR } from './JavaScriptCompiler/effects';
import { TEventEmitterVM, TEventListenerVM } from './JavaScriptCompiler/events/core';
import { TImports } from './JavaScriptCompiler/imports';

function assertListenerFields(emitters: TEventEmitterVM[], listeners: TEventListenerVM[]): void {
	const requiredFields = new Map<string, Set<string>>();
	for (const { eventIdentifier, payloadEntries } of listeners) {
		const fields = requiredFields.get(eventIdentifier) ?? new Set<string>();
		for (const { source, defaultExpressionValueRight } of payloadEntries) {
			if (source.kind === 'defaultProperty' && source.fallbackExpression === null && defaultExpressionValueRight === null) {
				fields.add(source.identifier);
			}
		}
		if (fields.size) requiredFields.set(eventIdentifier, fields);
	}
	for (const { events } of emitters) {
		for (const { eventIdentifier, metaEntries } of events) {
			const fields = requiredFields.get(eventIdentifier);
			if (!fields) continue;
			const emitted = new Set(metaEntries.map(entry => entry.targetProperty));
			for (const field of fields) {
				if (!emitted.has(field)) {
					throw new Error(`Event "${eventIdentifier}" is emitted without required Event Meta field "${field}"`);
				}
			}
		}
	}
}

export class JavaScriptCodegen implements ICodegen<typeof ModuleNames.JavaScript> {
	stateDictionary: BasicStateDictionary;
	actionDictionary: BasicActionDictionary;
	eventDictionary: BasicEventDictionary;
	diagram: TStateDiagramMatrixIncludeNotes;
	handlersDict: string[];

	defines: DefineStatement[];
	injects: InjectStatement[];

	initialContextKeys: string[];
	changeStateHandlers: string[];
	dictionaries: string[];
	dependencyGraph: Map<string, Set<string>>;
	constants: TConstants | null;
	expressions: TExpressionRecord;
	injectedPath: TNullable<string> = null;
	injectedFunctions: TUserFunctionsDict;
	effectDeclarations: TEffectDeclarationIR[];

	protected importNamespaces: TNullable<TImports> = {};
	protected imports: TImports = {
		'@yantrix/core': [
			'GenericAutomata',
			'FunctionDictionary',
			'EventDictionary as GlobalEventDictionary',
			'AutomataEventAdapter',
			'BasicEventBus',
			'builtInFunctions',
		],
	};

	constructor({ diagram, constants, injectedFunctions }: TModuleParams) {
		this.stateDictionary = new BasicStateDictionary();
		this.actionDictionary = new BasicActionDictionary();
		this.eventDictionary = new BasicEventDictionary();

		this.diagram = diagram;
		this.constants = constants;
		this.injectedFunctions = injectedFunctions;

		this.defines = diagram.states.flatMap(state => state.notes ? getDefineStatements(state.notes) : []);
		this.injects = diagram.states.flatMap(state => state.notes ? getInjectStatements(state.notes) : []);

		this.expressions = JavaScriptCompiler.expressions.functions.setupExpressions({
			constants: this.constants,
		});

		const buildDependencyGraphResult = JavaScriptCompiler.imports.functions.buildDependencyGraph({
			dependencyGraph: new Map(),
			diagram: this.diagram,
			imports: this.imports,
		});
		this.imports = buildDependencyGraphResult.imports;
		this.dependencyGraph = buildDependencyGraphResult.dependencyGraph;

		this.handlersDict = [];
		this.changeStateHandlers = [];
		this.dictionaries = [];
		this.initialContextKeys = [];

		if (injectedFunctions.path) {
			this.importNamespaces = {
				[injectedFunctions.path]: [DEFAULT_USER_FUNCTIONS_NAMESPACE],
			};
			this.injectedPath = injectedFunctions.path;
		}

		fillDictionaries(diagram, this.stateDictionary, this.actionDictionary, this.eventDictionary);
		this.effectDeclarations = JavaScriptCompiler.effects.functions.getEffectDeclarations(diagram);
		if (this.effectDeclarations.length > 0) this.imports['@yantrix/core']!.push('AutomataSlice');

		this.dictionaries = JavaScriptCompiler.dictionaries.functions.setupDictionaries({
			dependencyGraph: this.dependencyGraph,
			actionDictionary: this.actionDictionary,
			stateDictionary: this.stateDictionary,
			eventDictionary: this.eventDictionary,
		});
	}

	protected buildTemplateModel(className: string, eventBusOrder?: TEventBusOrder) {
		const initialStateId = JavaScriptCompiler.state.functions.getInitialState({ diagram: this.diagram });
		const initialStateValue = this.stateDictionary.getStateValues({ keys: [initialStateId] })[0];
		if (initialStateValue == null) throw new Error('Invalid initial state');

		const startCtx = JavaScriptCompiler.context.functions
			.getInitialContextShape({ diagram: this.diagram, stateName: StartState });
		const initialCtxForInitialState = JavaScriptCompiler.context.functions
			.getInitialContextShape({ diagram: this.diagram, stateName: initialStateId });
		const initialContext = Object.assign({}, startCtx, initialCtxForInitialState);

		const predicates = JavaScriptCompiler.forks.serializer.getPredicatesCode({
			diagram: this.diagram,
			stateDictionary: this.stateDictionary,
			actionDictionary: this.actionDictionary,
			expressions: this.expressions,
		});

		const eventAdapter = JavaScriptCompiler.events.serializer.getEventAdapterModel({
			diagram: this.diagram,
			stateDictionary: this.stateDictionary,
			actionDictionary: this.actionDictionary,
			eventDictionary: this.eventDictionary,
			expressions: this.expressions,
		});
		const createEventBus = JavaScriptCompiler.events.serializer.getCreateEventBusModel();
		JavaScriptCompiler.effects.functions.validateEffectProducers(this.effectDeclarations, eventAdapter.emitters);
		assertListenerFields(eventAdapter.emitters, eventAdapter.listeners);

		const actionToStateFromState = JavaScriptCompiler.dictionaries.serializer.getActionToStateFromStateModel({
			diagram: this.diagram,
			stateDictionary: this.stateDictionary,
			actionDictionary: this.actionDictionary,
		});
		const byPassedList = getStatesByPass(this.diagram, this.stateDictionary);
		const actionsMap = JavaScriptCompiler.dictionaries.serializer.getActionsMapModel({
			actionDictionary: this.actionDictionary,
		});
		const statesMap = JavaScriptCompiler.dictionaries.serializer.getStatesMapModel({
			stateDictionary: this.stateDictionary,
		});

		const reducer = JavaScriptCompiler.context.serializer.getReducerModel({
			diagram: this.diagram,
			stateDictionary: this.stateDictionary,
			expressions: this.expressions,
		});
		const defaultContext = JavaScriptCompiler.context.serializer.getDefaultContextModel({
			stateDictionary: this.stateDictionary,
			diagram: this.diagram,
			expressions: this.expressions,
		});

		const userFunctionsCheck = JavaScriptCompiler.functions.functions.getUserFunctionsCheckModel({
			injectedPath: this.injectedPath,
			injects: this.injects,
		});
		const customRegistrations = JavaScriptCompiler.functions.functions.getCustomFunctionRegistrationsVM({
			diagram: this.diagram,
			dependencyGraph: this.dependencyGraph,
			expressions: this.expressions,
			injectFunctions: this.injectedFunctions,
		});
		const userFunctionsNamespace = this.injectedPath && this.importNamespaces?.[this.injectedPath]?.[0]
			? this.importNamespaces[this.injectedPath]![0] ?? {}
			: null;

		return {
			className,
			eventBusOrder: resolveEventBusOrder(eventBusOrder),
			hasTypes: false,
			imports: this.imports,
			importNamespaces: this.importNamespaces,
			diagram: this.diagram,
			stateDictionary: this.stateDictionary,
			actionDictionary: this.actionDictionary,
			eventDictionary: this.eventDictionary,
			expressions: this.expressions,
			defines: this.defines,
			injects: this.injects,
			injectedPath: this.injectedPath,
			functions: {
				userFunctionsCheck,
				customRegistrations,
				userFunctionsNamespace,
			},
			initialStateId,
			initialStateValue,
			initialContext,
			startStateKey: StartState,
			byPassAction: ByPassAction,
			byPassActionValue: this.actionDictionary.getActionValues({ keys: [ByPassAction] })[0] ?? 0,
			context: {
				reducer,
				defaultContext,
			},
			forks: {
				predicates,
			},
			events: {
				eventAdapter,
				createEventBus,
			},
			effects: {
				declarations: this.effectDeclarations,
			},
			dictionaries: {
				actionToStateFromState,
				byPassedList,
				actionsMap,
				statesMap,
			},
		};
	}

	public getCode(options: TGetCodeOptionsMap[typeof ModuleNames.JavaScript]) {
		const it = this.buildTemplateModel(options.className, options.eventBusOrder);
		const rendered = eta.render('js/module.eta', it);
		if (rendered == null) throw new Error('Eta render returned null/undefined for js/module');
		return rendered;
	}
}
