import { BasicActionDictionary, BasicEventDictionary, BasicStateDictionary } from '@yantrix/automata';
import { TExpressionRecord, TStateDiagramMatrixIncludeNotes } from '../../../../../types/common';
import { getEventEmittersModel, getEventListenersModel } from './core';

function getEventAdapterModel(props: {
	diagram: TStateDiagramMatrixIncludeNotes;
	stateDictionary: BasicStateDictionary;
	actionDictionary: BasicActionDictionary;
	eventDictionary: BasicEventDictionary;
	expressions: TExpressionRecord;
	emitterExpressions: TExpressionRecord;
}) {
	return {
		emitters: getEventEmittersModel({ diagram: props.diagram, expressions: props.emitterExpressions }),
		listeners: getEventListenersModel(props),
	};
}

export const eventsSerializer = {
	getEventAdapterModel,
};
