import { BasicActionDictionary, BasicEventDictionary, BasicStateDictionary, TEventBusOrder } from '@yantrix/automata';
import {
	ContextStatement,
	getEffectStatements,
	getEmitStatements,
	getSubscribeStatements,
	hasByPass,
	hasReducer,
} from '@yantrix/yantrix-parser';

import { ByPassAction } from '../constants.js';
import { TStateDiagramMatrixIncludeNotes } from '../types/common.js';

/** Targets without a source in any of the state's reducer statements keep their incoming value. */
export function getUnassignedContextKeys(statements: ContextStatement[]): string[] {
	const assigned = new Set<string>();
	const unmatched = new Set<string>();
	for (const statement of statements) {
		const boundCount = hasReducer(statement) ? statement.reducer.length : statement.items.length;
		statement.items.forEach(({ identifier }, index) => {
			if (index < boundCount) assigned.add(identifier);
			else unmatched.add(identifier);
		});
	}
	return [...unmatched].filter(key => !assigned.has(key));
}

export function resolveEventBusOrder(order: TEventBusOrder = 'fifo'): TEventBusOrder {
	if (order !== 'fifo' && order !== 'lifo') {
		throw new TypeError('eventBusOrder must be either "fifo" or "lifo"');
	}
	return order;
}

export function fillDictionaries(
	diagram: TStateDiagramMatrixIncludeNotes,
	stateDictionary?: BasicStateDictionary,
	actionDictionary?: BasicActionDictionary,
	eventDictionary?: BasicEventDictionary,
): void {
	// fill state dictionary
	if (stateDictionary) {
		const stateKeys = diagram.states.map(s => s.id);
		stateDictionary.addStates({ keys: stateKeys });
	}

	// fill action dictionary
	if (actionDictionary) {
		const keys = new Set(diagram.states.flatMap(state => state.actionsPath.map(path => path.action[0]!)));
		// A choice with no outgoing edges has no path to a destination state.
		for (const actions of Object.values(diagram.actionChains)) {
			for (const name of Object.keys(actions)) keys.add(name);
		}
		for (const name of keys) {
			if (actionDictionary.getActionValues({ keys: [name] })[0] === null) {
				actionDictionary.addActions({ keys: [name] });
			}
		}
	}

	// fill event dictionary
	if (eventDictionary) {
		for (const state of diagram.states) {
			if (!state.notes) continue;

			const emittedEventsKeys = Array.from(new Set([
				...getEmitStatements(state.notes).map(emit => emit.identifier),
				...getEffectStatements(state.notes).map(effect => effect.identifier),
			]));
			if (emittedEventsKeys.length > 0) {
				const uniqueKeys = emittedEventsKeys.filter(
					e => eventDictionary.getEventValues({ keys: [e] })[0] == null,
				);
				eventDictionary.addEvents({ keys: uniqueKeys });
			}

			const subscribeStatements = getSubscribeStatements(state.notes);
			const subscribedEventsKeys = Array.from(new Set(subscribeStatements.map(sub => sub.identifier)));
			if (subscribedEventsKeys.length > 0) {
				const uniqueKeys = subscribedEventsKeys.filter(
					e => eventDictionary.getEventValues({ keys: [e] })[0] == null,
				);
				eventDictionary.addEvents({ keys: uniqueKeys });
			}
		}
	}
}

/**
 * @description
 * Finds all states with "byPass" note and returns array of their IDs.
 * "byPass" note should have one transition to the next state.
 * If there are more than one transition then error is thrown.
 * If there is no transition then error is thrown.
 * If state is not found in the dictionary then error is thrown.
 * @param {TStateDiagramMatrixIncludeNotes} diagram
 * @param {BasicStateDictionary} stateDictionary
 * @returns {number[]} IDs of the bypassed `States`.
 */
export function getStatesByPass(diagram: TStateDiagramMatrixIncludeNotes, stateDictionary: BasicStateDictionary) {
	const byPassed: number[] = [];

	diagram.states.forEach((state) => {
		if (state.notes && hasByPass(state.notes)) {
			const actionChains = diagram.actionChains[state.id];

			if (!actionChains) throw new Error(`ByPassed state ${state.id} doesn\'t have transition`);
			const byPassAction = actionChains[ByPassAction];

			if (!byPassAction) {
				throw new Error(`ByPass action ${ByPassAction} not found for state ${state.id}`);
			}

			byPassAction.chains.forEach(({ chain }) => {
				if (byPassAction.chains.length > 1 && chain.length === 0) {
					throw new Error(`ByPass action ${ByPassAction} should have more than one transition`);
				}
			});

			const value = stateDictionary.getStateValues({ keys: [state.id] })[0];
			if (!value) throw new Error(`State ${state.id} not found`);

			byPassed.push(value);
		}
	});

	return byPassed;
}

/**
 * Reference type to path mapping for code generation.
 */
export const pathRecord = {
	constant: 'constant',
	context: '_prevContext',
	payload: '_payload',
};
