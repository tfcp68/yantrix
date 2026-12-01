import { BasicActionDictionary, BasicStateDictionary } from '@yantrix/automata';
import { TActionChain, TActionChainParams } from '@yantrix/mermaid-parser';
import {
	getExpressionStatements,
	isFunctionExpression,
	YantrixParser,
} from '@yantrix/yantrix-parser';
import { TExpressionRecord, TStateDiagramMatrixIncludeNotes } from '../../../../../types/common';
import { expressions } from '../expressions';

const parser = new YantrixParser();

type TPredicateBranch =
	| { condition: string | boolean; branches: TPredicateBranch[] }
	| { transitionStateId: number | null };

export type TPredicateActionModel = {
	branches: TPredicateBranch[];
};

export type TPredicatesModel = Record<number, Record<number, TPredicateActionModel>>;

/*
	Predicates object is necessary for resolving the correct state to transition to, when using forks;
	Function, obtained w/ IDs of currentState and dispatchedAction, is later loaded with values
	from context/payload during root reducer operations.
	Resulting value is the new state of the automata, exact state value depends on which conditions resolve to TRUE inside
*/
export function getPredicates(props: {
	diagram: TStateDiagramMatrixIncludeNotes;
	stateDictionary: BasicStateDictionary;
	actionDictionary: BasicActionDictionary;
	expressions: TExpressionRecord;
}): TPredicatesModel {
	const { diagram } = props;

	const entries = Object
		.entries(diagram.actionChains)
		.map(([stateName, stateActions]) => stateToPredicates(stateName, stateActions, props))
		.filter(val => val !== null);

	const automataPredicates = Object.fromEntries(entries);

	return automataPredicates;
}

function stateToPredicates(
	stateName: string,
	stateActions: Record<string, TActionChainParams>,
	props: {
		actionDictionary: BasicActionDictionary;
		stateDictionary: BasicStateDictionary;
		expressions: TExpressionRecord;
	},
): [number, Record<number, TPredicateActionModel>] | null {
	const { stateDictionary } = props;
	const originalStateId = stateDictionary.getDictionary()[stateName];
	if (!originalStateId) {
		throw new Error(`Incorrect state: ${stateName}`);
	}
	const statePredicateEntries = Object
		.entries(stateActions)
		.map(([actionName, actionParams]) => actionToPredicate(actionName, actionParams.chains, props))
		.filter(val => val !== null);

	if (!statePredicateEntries || statePredicateEntries.length === 0) return null;

	const statePredicates = Object.fromEntries(statePredicateEntries);
	return [originalStateId, statePredicates];
}

function actionToPredicate(
	action: string,
	chains: TActionChain[],
	props: {
		actionDictionary: BasicActionDictionary;
		stateDictionary: BasicStateDictionary;
		expressions: TExpressionRecord;
	},
): [number, TPredicateActionModel] | null {
	const { actionDictionary } = props;
	const actionId = actionDictionary.getDictionary()[action];
	if (!actionId) {
		throw new Error(`Incorrect action: ${action}`);
	}
	if (!chains.length) return null;
	const branches = groupBranches(chains, 0, props.stateDictionary.getDictionary(), props.expressions);
	return [actionId, { branches }];
}

// Contiguous paths sharing an edge are alternatives inside the same selected
// branch. Emit that edge once, so unreachable descendants never evaluate.
function groupBranches(
	paths: TActionChain[],
	depth: number,
	states: Record<string, number>,
	expressions: TExpressionRecord,
): TPredicateBranch[] {
	const branches: TPredicateBranch[] = [];
	for (let i = 0; i < paths.length;) {
		const { chain, state } = paths[i]!;
		const segment = chain[depth];
		if (segment === undefined) {
			const destination = state === null ? null : states[state];
			if (destination === undefined) throw new Error(`Incorrect state: ${state}`);
			branches.push({ transitionStateId: destination });
			i++;
		} else {
			let end = i + 1;
			while (end < paths.length && paths[end]!.chain[depth] === segment) end++;
			branches.push({
				condition: resolveChainSegment(segment, { expressionRecord: expressions }),
				branches: groupBranches(paths.slice(i, end), depth + 1, states, expressions),
			});
			i = end;
		}
	}
	return branches;
}

/*
	need to check if parts of the chain can be processed by the parser,
	turned into expressions and used later in the generated predicates.

	if they cant be processed (i.e they are internal ids or unrelated names),
	assume the segment resolves to TRUE and move on
*/
function resolveChainSegment(segment: string, props: {
	expressionRecord: TExpressionRecord;
}) {
	const { expressionRecord } = props;
	try {
		const wrappedSegment = `=${segment}?`;
		const processedDocument = parser.parse(wrappedSegment);
		const exprStatements = getExpressionStatements(processedDocument);
		if (exprStatements.length === 0) {
			throw new Error('Incorrect expression');
		}
		const expression = exprStatements[0]!.expression;
		if (!isFunctionExpression(expression)) {
			throw new Error('Incorrect expression');
		}
		const expressionValue = expressions.functions.getExpressionValue({
			expression,
			expressionRecord,
		});
		return expressionValue;
	} catch {
		return true;
	}
}
