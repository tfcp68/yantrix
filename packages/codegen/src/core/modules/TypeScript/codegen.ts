import { TEventBusOrder } from '@yantrix/automata';
import { ICodegen, TGetCodeOptionsMap, TModuleParams } from '../../../types/common';
import { eta } from '../../eta';
import { ModuleNames } from '../index';
import { JavaScriptCodegen } from '../JavaScript';
import { JavaScriptCompiler } from '../JavaScript/JavaScriptCompiler';
import { TEventEmitterVM, TEventListenerVM } from '../JavaScript/JavaScriptCompiler/events/core';

function getEventMetaContracts(emitters: TEventEmitterVM[], listeners: TEventListenerVM[]) {
	const contracts = new Map<string, { shapes: string[][]; reads: Map<string, boolean> }>();
	for (const { events } of emitters) {
		for (const { eventIdentifier, metaEntries } of events) {
			const contract = contracts.get(eventIdentifier) ?? { shapes: [], reads: new Map<string, boolean>() };
			const keys = metaEntries.map(entry => entry.targetProperty).sort();
			const knownShape = contract.shapes.some(shape =>
				shape.length === keys.length && shape.every((key, index) => key === keys[index]),
			);
			if (!knownShape) {
				contract.shapes.push(keys);
			}
			contracts.set(eventIdentifier, contract);
		}
	}
	for (const { eventIdentifier, payloadEntries, expressionFields } of listeners) {
		const contract = contracts.get(eventIdentifier) ?? { shapes: [], reads: new Map<string, boolean>() };
		for (const key of expressionFields) {
			if (!contract.reads.has(key)) contract.reads.set(key, true);
		}
		for (const { source, defaultExpressionValueRight } of payloadEntries) {
			if (source.kind !== 'defaultProperty') continue;
			const optional = source.fallbackExpression !== null || defaultExpressionValueRight !== null;
			if (!optional && contract.shapes.some(keys => !keys.includes(source.identifier))) {
				throw new Error(`Event "${eventIdentifier}" is emitted without required Event Meta field "${source.identifier}"`);
			}
			contract.reads.set(source.identifier, optional && (contract.reads.get(source.identifier) ?? true));
		}
		contracts.set(eventIdentifier, contract);
	}
	return Array.from(contracts, ([name, contract]) => ({ name, ...contract }));
}

export class TypeScriptCodegen extends JavaScriptCodegen implements ICodegen<typeof ModuleNames.TypeScript> {
	constructor(params: TModuleParams) {
		super(params);
		this.imports['@yantrix/core']!.push('TAutomataBaseActionType', 'TAutomataBaseStateType');
		if (this.effectDeclarations.length > 0) {
			this.imports['@yantrix/core']!.push('TEffectMatrixEntry', 'TEffectMatrix');
		}
		this.expressions = JavaScriptCompiler.expressions.functions.setupExpressions({
			constants: this.constants,
			hasTypes: true,
		});
	}

	protected override buildTemplateModel(className: string, eventBusOrder?: TEventBusOrder) {
		const model = super.buildTemplateModel(className, eventBusOrder);
		const { emitters, listeners } = model.events.eventAdapter;
		return { ...model, hasTypes: true, eventMetaContracts: getEventMetaContracts(emitters, listeners) };
	}

	public override getCode(options: TGetCodeOptionsMap[typeof ModuleNames.TypeScript]) {
		const it = this.buildTemplateModel(options.className, options.eventBusOrder);
		const rendered = eta.render('ts/module.eta', it);
		if (rendered == null) throw new Error('Eta render returned null/undefined for ts/module');
		return rendered;
	}
}
