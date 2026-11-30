import {
	EmitStatement,
	getReferenceIdentifier,
	isConstant,
	isDataObject,
	isEffectStatement,
	isEmitStatement,
	isFullEmit,
	isSubscribeStatement,
	KeyItem,
	subscribeHasMeta,
	SubscribeStatement,
} from '@yantrix/yantrix-parser';
import { TStateDiagramMatrixIncludeNotes } from '../types/common.js';

export function getEventFieldName(item: KeyItem): string {
	return isDataObject(item) ? getReferenceIdentifier(item) : '_item';
}

export function getListenerSources(event: SubscribeStatement): KeyItem[] {
	return subscribeHasMeta(event) ? event.metaItems : event.payload;
}

export function getEmitFields(event: EmitStatement) {
	// A full `emit/` maps `Context` fields by position. Additional outputs need their own expression.
	const boundCount = isFullEmit(event) ? event.context.length : event.meta.length;
	const bound = event.meta.slice(0, boundCount).map(getEventFieldName);
	const computed = event.meta.slice(boundCount).flatMap(item =>
		isDataObject(item) && item.assignedExpression
			? [{ targetProperty: getReferenceIdentifier(item), expression: item.assignedExpression }]
			: [],
	);
	return { bound, computed };
}

export function assertListenerFields(diagram: TStateDiagramMatrixIncludeNotes): void {
	const statements = diagram.states.flatMap(state => state.notes?.statements ?? []);
	const requiredFields = new Map<string, Set<string>>();
	for (const statement of statements) {
		if (!isSubscribeStatement(statement)) continue;
		const fields = requiredFields.get(statement.identifier) ?? new Set<string>();
		for (const source of getListenerSources(statement)) {
			if (isDataObject(source) && !isConstant(source.reference) && !source.assignedExpression) {
				fields.add(getReferenceIdentifier(source));
			}
		}
		if (fields.size) requiredFields.set(statement.identifier, fields);
	}
	for (const statement of statements) {
		if (!isEffectStatement(statement) && !isEmitStatement(statement)) continue;
		const required = requiredFields.get(statement.identifier);
		if (!required) continue;
		let fields: string[];
		if (isEffectStatement(statement)) {
			fields = statement.metaKeys;
		} else {
			const { bound, computed } = getEmitFields(statement);
			fields = bound.concat(computed.map(entry => entry.targetProperty));
		}
		for (const field of required) {
			if (!fields.includes(field)) {
				throw new Error(`Event "${statement.identifier}" is emitted without required Event Meta field "${field}"`);
			}
		}
	}
}
