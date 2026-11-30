import {
	EffectStatement,
	EmitStatement,
	getReferenceIdentifier,
	isDataObject,
	isFullEmit,
	isFunctionCall,
	isPayloadReference,
	KeyItem,
	subscribeHasPayload,
	SubscribeStatement,
} from '@yantrix/yantrix-parser';
import { TExpressionRecord } from '../../../../../types/common';
import { getEmitFields, getEventFieldName, getListenerSources } from '../../../../eventFields.js';
import { pathRecord } from '../../../../shared';
import { context } from '../context';
import { TReducerBoundValueVM } from '../context/serializer';
import { getExpressionValue } from '../expressions/core';

export type TEventCodeVM = {
	eventIdentifier: string;
	metaEntries: TReducerBoundValueVM[];
};

export function getEventCodeModel(e: EmitStatement, expressions: TExpressionRecord): TEventCodeVM {
	return {
		eventIdentifier: e.identifier,
		metaEntries: getEventMetaModel({ event: e, expressions }),
	};
}

export function getEffectEventCodeModel(effect: EffectStatement): TEventCodeVM {
	return {
		eventIdentifier: effect.identifier,
		metaEntries: effect.metaKeys.map(identifier => ({
			targetProperty: identifier,
			source: {
				kind: 'defaultProperty',
				path: pathRecord.context,
				identifier,
				fallbackExpression: null,
			},
			defaultExpressionValueRight: null,
		})),
	};
}

export function getListenerExpressionFields(event: SubscribeStatement): string[] {
	const fields = new Set<string>();
	const visit = (item: KeyItem) => {
		if (isFunctionCall(item)) {
			item.args.forEach(visit);
		} else if (isDataObject(item)) {
			if (isPayloadReference(item.reference)) fields.add(getReferenceIdentifier(item));
			if (item.assignedExpression) visit(item.assignedExpression);
		}
	};
	for (const item of getListenerSources(event)) {
		// Direct reads are described by the bound payload entries. A fallback or a computed
		// expression can also use incoming fields, even if the direct read has another name.
		if (!isDataObject(item)) visit(item);
		else if (item.assignedExpression) visit(item.assignedExpression);
	}
	return [...fields];
}

export function getEventMetaModel(props: {
	event: EmitStatement;
	expressions: TExpressionRecord;
}): TReducerBoundValueVM[] {
	const { event, expressions } = props;

	const { bound, computed } = getEmitFields(event);
	const sources = isFullEmit(event)
		? event.context.map(item => ({
			$type: 'DataObject' as const,
			reference: { $type: 'ContextReference' as const, identifier: item.identifier },
			assignedExpression: item.defaultValue,
		})) as unknown as KeyItem[]
		: event.meta;
	const entries = context.serializer.getBoundValuesModel({
		expressions,
		arr: context.serializer.mapReducerItemsModel({ reducer: sources, sourcePath: pathRecord.context, expressions }),
		context: bound.map(identifier => ({ identifier })),
	});
	for (const { targetProperty, expression } of computed) {
		entries.push({
			targetProperty,
			source: { kind: 'expression', expressionValueRight: getExpressionValue({ expressionRecord: expressions, expression }) },
			defaultExpressionValueRight: null,
		});
	}
	return entries;
}

export function getActionPayloadModel(props: {
	event: SubscribeStatement;
	expressions: TExpressionRecord;
}): TReducerBoundValueVM[] {
	const { event, expressions } = props;

	const sources = getListenerSources(event);
	const targets = subscribeHasPayload(event) ? event.payload : sources;
	return context.serializer.getBoundValuesModel({
		expressions,
		arr: context.serializer.mapReducerItemsModel({ reducer: sources, sourcePath: pathRecord.payload, expressions }),
		context: targets.map(item => ({ identifier: getEventFieldName(item) })),
	});
}
