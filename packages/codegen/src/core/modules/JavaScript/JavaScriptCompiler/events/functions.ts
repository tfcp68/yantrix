import {
	EffectStatement,
	emitHasMeta,
	EmitStatement,
	getReferenceIdentifier,
	isDataObject,
	isFullEmit,
	isFunctionCall,
	isPayloadReference,
	KeyItem,
	RawKeyItem,
	subscribeHasMeta,
	subscribeHasPayload,
	SubscribeStatement,
} from '@yantrix/yantrix-parser';
import { TExpressionRecord } from '../../../../../types/common';
import { pathRecord } from '../../../../shared';
import { context } from '../context';
import { TReducerBoundValueVM } from '../context/serializer';
import { getExpressionValue } from '../expressions/core';

export type TEventCodeVM = {
	eventIdentifier: string;
	metaEntries: TReducerBoundValueVM[];
};

function getKeyItemIdentifier(item: KeyItem): string {
	if (isDataObject(item)) {
		return getReferenceIdentifier(item);
	}
	return `_item`;
}

function keyItemsToRawKeyItems(items: KeyItem[]): RawKeyItem[] {
	return items.map(item => ({
		identifier: getKeyItemIdentifier(item),
		defaultValue: undefined,
	})) as unknown as RawKeyItem[];
}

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
	for (const item of subscribeHasMeta(event) ? event.metaItems : event.payload) {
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

	if (isFullEmit(event)) {
		const contextAsKeyItems = event.context.map((rawKeyItem) => {
			return {
				$type: 'DataObject' as const,
				reference: {
					$type: 'ContextReference' as const,
					identifier: rawKeyItem.identifier,
				},
				assignedExpression: rawKeyItem.defaultValue,
			};
		});

		const entries = context.serializer.getBoundValuesModel({
			expressions,
			arr: context.serializer.mapReducerItemsModel({
				reducer: contextAsKeyItems as unknown as KeyItem[],
				sourcePath: pathRecord.context,
				expressions,
			}),
			context: keyItemsToRawKeyItems(event.meta),
		});
		for (const item of event.meta.slice(event.context.length)) {
			if (!isDataObject(item) || !item.assignedExpression) continue;
			entries.push({
				targetProperty: getReferenceIdentifier(item),
				source: {
					kind: 'expression',
					expressionValueRight: getExpressionValue({
						expressionRecord: expressions,
						expression: item.assignedExpression,
					}),
				},
				defaultExpressionValueRight: null,
			});
		}
		return entries;
	} else if (emitHasMeta(event)) {
		return context.serializer.getBoundValuesModel({
			expressions,
			arr: context.serializer.mapReducerItemsModel({
				reducer: event.meta,
				sourcePath: pathRecord.context,
				expressions,
			}),
			context: keyItemsToRawKeyItems(event.meta),
		});
	} else {
		return [];
	}
}

export function getActionPayloadModel(props: {
	event: SubscribeStatement;
	expressions: TExpressionRecord;
}): TReducerBoundValueVM[] {
	const { event, expressions } = props;

	if (subscribeHasMeta(event)) {
		const targetIdentifiers = subscribeHasPayload(event)
			? keyItemsToRawKeyItems(event.payload)
			: keyItemsToRawKeyItems(event.metaItems);

		return context.serializer.getBoundValuesModel({
			expressions,
			arr: context.serializer.mapReducerItemsModel({
				reducer: event.metaItems,
				sourcePath: pathRecord.payload,
				expressions,
			}),
			context: targetIdentifiers,
		});
	} else if (subscribeHasPayload(event)) {
		return context.serializer.getBoundValuesModel({
			expressions,
			arr: context.serializer.mapReducerItemsModel({
				reducer: event.payload,
				sourcePath: pathRecord.payload,
				expressions,
			}),
			context: keyItemsToRawKeyItems(event.payload),
		});
	} else {
		return [];
	}
}
