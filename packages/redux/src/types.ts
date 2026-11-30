import {
	CaseReducer,
	Dispatch,
	PayloadAction,
	SliceSelectors,
	UnknownAction,
	ValidateSliceCaseReducers,
} from '@reduxjs/toolkit';
import {
	GenericAutomata,
	IAutomata,
	TAutomataBaseActionType,
	TAutomataBaseEventType,
	TAutomataBaseStateType,
	TAutomataStateContext,
} from '@yantrix/automata';
import { TClassConstructor } from '@yantrix/utils';

export type TActionGenerator = (
	automataStateContext: TAutomataStateContext<number, Record<number, any>>,
) => UnknownAction;

export type TAutomataId = string;

// The registry holds machines with different event contracts, including machines without events.
export type TRegisteredAutomata = GenericAutomata<any, any> | GenericAutomata<never>;

export type TConnectedAutomataOptions = {
	basicAutomata: TRegisteredAutomata;
	reduxDispatch: Dispatch;
	reduxActionGenerator: TActionGenerator;
	dispatch: typeof GenericAutomata.prototype.dispatch;
};

export type TReduxConnectedAutomata =
	Record<TAutomataId, TConnectedAutomataOptions>;

/** Current FSM snapshot passed to the Redux context mapper, including legacy top-level context fields. */
export type TProjectionInput<Context> = TAutomataContext<Context> & Omit<NonNullable<Context>, 'state' | 'context'>;

export type TCreateFSMSliceOptions<
	Automata extends TSliceAutomata,
	StateType,
	ContextType = TProjectionInput<ReturnType<Automata['getContext']>['context']>,
>
	= {
		name?: string;
		Fsm: TClassConstructor<Automata>;
		contextToRedux?: (context: ContextType) => StateType;
		reducerPath?: string;
		selectors?: SliceSelectors<TAutomataContext<StateType>>;
	};

export type TReducersFSMSlice<Actions extends string | number | symbol, State>
	= ValidateSliceCaseReducers<
		State,
		Record<Actions, CaseReducer<State, PayloadAction<Partial<State>>>>
	>;

export type TAutomataContext<ContextType> = {
	state: number | null;
	context: ContextType;
};

export type TAutomata = IAutomata<
	TAutomataBaseStateType,
	TAutomataBaseActionType,
	TAutomataBaseEventType,
	Record<TAutomataBaseStateType, any>,
	Record<TAutomataBaseActionType, any>,
	Record<TAutomataBaseEventType, any>
>;

export type TSliceAutomata = Pick<TAutomata, 'correlationId' | 'dispatch' | 'getContext'>;
