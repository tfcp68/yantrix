import { ReservedInternalFunctionNames } from '@yantrix/functions';
import { eta } from '../../../../eta';

function getDefaultPropertyContext(path: string, identifier: string, expression?: string) {
	const rendered = eta.render('js/shared/expressions/context/defaultPropertyContext', {
		path,
		identifier,
		expression: expression ?? null,
	});
	if (rendered == null) throw new Error('Eta render returned null for defaultPropertyContext');
	return rendered.trim();
}

export type TExpressionOptions = {
	hasTypes?: boolean;
	emitter?: boolean;
	bypassActionId?: number;
};

function getFunctionFromDictionary(name: string, options: TExpressionOptions) {
	if (ReservedInternalFunctionNames.includes(name)) {
		const expr = eta.render('js/shared/expressions/internalExpression', {
			functionName: name,
			automataRef: '_automata',
			emitter: options.emitter,
			bypassActionId: options.bypassActionId,
			actionsDictionaryRef: 'actionsDictionary',
			statesDictionaryRef: 'statesDictionary',
		});
		if (expr == null) throw new Error(`Eta render returned null for internalExpression: ${name}`);
		return `(() => ${expr.trim()})`;
	}
	return `functionDictionary.get('${name}')${options.hasTypes ? '!' : ''}`;
}

export const expressionsSerializer = {
	getDefaultPropertyContext,
	getFunctionFromDictionary,
};
